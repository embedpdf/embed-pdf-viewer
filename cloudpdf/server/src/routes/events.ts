import { checkCapability, type DocCapability } from '@embedpdf/engine-core/runtime';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';

import { VERSION_HEADER } from '../app/api-version';
import type { DrainCoordinator } from '../app/drain';
import {
  mayCreateObjects,
  requireLayerCapability,
  requireLayerDocAccessOnly,
} from '../app/jwt-plugin';
import type { RevocationCheck } from '../auth/JwtVerifier';
import { AuditLogRepo } from '../db/repos/audit_log.repo';
import type { Database as Schema } from '../db/schema';
import type { RealtimeBus } from '../realtime/RealtimeBus';
import type { DocumentService } from '../services/DocumentService';
import { toJsonlEvent } from '../services/EventLogService';
import { unreadableBy } from '../services/eventReadability';
import { visibleRow, type StreamRow } from '../services/eventVisibility';
import type { LayerService } from '../services/LayerService';

/** Per-drain page size; rings coalesce, so a burst streams in pages. */
const DRAIN_LIMIT = 200;
/** Backfill cap: a client further behind than this gets `full-refresh`. */
const MAX_BACKFILL = 1000;
/** Keeps proxies from idling the stream out; also paces exp re-checks. */
const HEARTBEAT_MS = 25_000;
/** setTimeout caps at 2^31-1 ms (~24.8 days) and fires immediately beyond
 *  it — a 90-day token must re-arm in slices, never one long timer. */
const MAX_TIMER_MS = 6 * 60 * 60 * 1000;
/** Cut the stream this long before token expiry so the client can refresh
 *  and reconnect before its JWT goes stale. */
const EXP_GRACE_MS = 5_000;

export interface EventsRoutesOptions {
  db: Kysely<Schema>;
  documentService: DocumentService;
  /** Keeps the connection's editing session alive (`session` events). */
  layerService: LayerService;
  realtimeBus: RealtimeBus;
  /** The jti denylist (present when `enableRevocation` is on). Heartbeats
   *  revalidate against it — the belt-and-braces for a replica whose
   *  revocation-push subscription is down. */
  revocation?: RevocationCheck;
  /** Shutdown registry: every live stream registers a closer so
   *  `shutdown()` can end it instead of hanging on the open socket. */
  drain: DrainCoordinator;
}

/**
 * GET /v1/docs/:docId/layers/:layerName/events — the remote half of the
 * document event stream, as Server-Sent Events.
 *
 * The contract mirrors the bus design: this handler never pushes data it
 * was handed — every byte it streams is read from the audit log past the
 * connection's own cursor. Doorbell rings (local or cross-replica) and
 * reconnects both reduce to the same operation: drain `id > cursor`.
 *
 *   - `Last-Event-ID` resumes exactly; absent means "from now" (the client
 *     just fetched a manifest whose `auditHead` it passes here, so the
 *     handshake is gapless).
 *   - A client more than MAX_BACKFILL rows behind gets `full-refresh` and
 *     a cursor at head — refetch state, then stream forward.
 *   - A row the client's version can't read (a kind of change that arrived
 *     after it) goes out as `full-refresh` too, under the row's id, and the
 *     stream carries on with the rows after it.
 *   - `auth-expiring` is sent shortly before JWT expiry; the client
 *     refreshes its token and reconnects with its cursor.
 *   - `auth-revoked` closes the stream the moment the connection's `jti`
 *     is revoked (pushed via the bus's revocation channel, any replica),
 *     with a heartbeat revalidation sweep as the fallback for a broken
 *     push subscription. The client treats it as terminal — a revoked
 *     credential must not keep watching a document either.
 *   - `session` (no `id`: it is not a row of the log) tells an editing
 *     client, whose session `/access` or a write made, every object number
 *     its session holds and when it expires: on connect, and whenever the
 *     expiry moves or what it holds changes. The heartbeat keeps the
 *     session alive while the stream is open, and hands numbers to a
 *     session that may create and holds none (a publish dropped them).
 */
export async function registerEventsRoutes(
  app: FastifyInstance,
  opts: EventsRoutesOptions,
): Promise<void> {
  const repo = new AuditLogRepo(opts.db);

  app.get('/v1/docs/:docId/layers/:layerName/events', async (req, reply) => {
    const { docId, layerName } = req.params as { docId: string; layerName: string };
    const accessCtx = requireLayerDocAccessOnly(req, docId, layerName);
    const permissionFlags = await opts.documentService.getEffectivePermissionFlags(
      accessCtx,
      docId,
      layerName,
    );
    // Events are a read of the document's mutation history — same gate as
    // opening the document at all.
    const ctx = requireLayerCapability(req, docId, layerName, 'doc.open', permissionFlags);
    const protection = await opts.documentService.getProtection(accessCtx, docId, layerName);
    const mayCreate = mayCreateObjects(ctx, permissionFlags, protection);
    // Each row is filtered to what this connection may read, as the reads
    // are: annotations and the form each take their own read capability.
    const may = (capability: DocCapability) =>
      checkCapability(capability, ctx.jwt.scope, permissionFlags, protection);
    const rights = { annotations: may('doc.annotate.read'), forms: may('doc.forms.read') };
    // The version the client speaks, which the request's hook checked; none
    // sent reads as this server's own.
    const sent = req.headers[VERSION_HEADER.toLowerCase()];
    const clientVersion = typeof sent === 'string' ? sent : null;

    const head = await layerAuditHead(opts.db, ctx.tenantId, docId, layerName);
    const requested = parseLastEventId(req);

    // CORS (and any other Fastify hook) has queued its response headers on
    // the reply. Hijacking bypasses Fastify's normal send path, so preserve
    // those headers explicitly when switching to the raw SSE response.
    const headers = reply.getHeaders();
    reply.hijack();
    const raw = reply.raw;
    for (const [name, value] of Object.entries(headers)) {
      if (value !== undefined) raw.setHeader(name, value);
    }
    raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
      connection: 'keep-alive',
    });
    raw.write(':ok\n\n');

    let closed = false;
    let cursor: number;
    if (requested === null) {
      cursor = head; // no cursor → "from now"
    } else if (head - requested > MAX_BACKFILL) {
      // Too far behind to replay row by row: refetch state, stream forward.
      raw.write(`event: full-refresh\nid: ${head}\ndata: {"reason":"backlog-overflow"}\n\n`);
      cursor = head;
    } else {
      cursor = requested;
    }

    // One in-flight drain per connection; rings during a drain coalesce
    // into one more pass — rows can never interleave or duplicate.
    let draining = false;
    let ringAgain = false;
    const drain = async (): Promise<void> => {
      if (closed) return;
      if (draining) {
        ringAgain = true;
        return;
      }
      draining = true;
      try {
        do {
          ringAgain = false;
          const rows = await repo.findSince({
            tenantId: ctx.tenantId,
            docId,
            layerName,
            afterId: cursor,
            limit: DRAIN_LIMIT,
          });
          for (const row of rows) {
            if (closed) return;
            // A `signature.complete` row changes the whole manifest (base sha,
            // every promoted page pin, the plane pointers); the client drops
            // its cached manifest when it reads that row.
            const visible = visibleRow(toJsonlEvent(row) as StreamRow, rights);
            if (unreadableBy(clientVersion, visible)) {
              // A kind newer than the client: it reads the document again.
              raw.write(
                `event: full-refresh\nid: ${row.id}\ndata: {"reason":"unknown-change"}\n\n`,
              );
            } else {
              raw.write(`id: ${row.id}\nevent: mutation\ndata: ${JSON.stringify(visible)}\n\n`);
            }
            cursor = row.id;
            // A publish dropped every session's numbers: tell this one now.
            if (row.kind === 'signature.complete') void sendSession();
          }
          if (rows.length === DRAIN_LIMIT) ringAgain = true; // page through bursts
        } while (ringAgain && !closed);
      } catch (err) {
        req.log.error({ err }, 'events drain failed');
      } finally {
        draining = false;
      }
    };

    // The editing session, when the request's exists: sent when its expiry
    // moved or what it holds changed since the last `session` event.
    let lastSession: { held: string; expiresAt: number } | null = null;
    let checkingSession = false;
    const sendSession = async (): Promise<void> => {
      if (closed || checkingSession) return;
      checkingSession = true;
      try {
        const status = await opts.layerService.editSessionHeartbeat(ctx, {
          docId,
          layerName,
          mayCreate,
        });
        if (!status || closed) return;
        const held = JSON.stringify(status.held);
        const expiresAt = Date.now() + status.expiresInSeconds * 1000;
        // `expiresInSeconds` is whole: a second's drift is no move.
        if (lastSession?.held === held && expiresAt <= lastSession.expiresAt + 1000) return;
        lastSession = { held, expiresAt };
        raw.write(`event: session\ndata: ${JSON.stringify(status)}\n\n`);
      } catch (err) {
        req.log.warn({ err }, 'edit session heartbeat failed');
      } finally {
        checkingSession = false;
      }
    };

    // Subscribe before the initial drain: a row committed between the two
    // rings the doorbell and coalesces into the drain — no startup gap.
    const unsubscribe = opts.realtimeBus.subscribeMutation(
      { tenantId: ctx.tenantId, docId },
      () => void drain(),
    );

    const myJti = ctx.jwt.jti;
    const closeRevoked = () => {
      if (closed) return;
      raw.write(`event: auth-revoked\ndata: {"reason":"jti-revoked"}\n\n`);
      cleanup();
      raw.end();
    };
    // Push path: a revocation issued on any replica closes this stream in
    // notification latency. Tokens without a jti cannot be individually
    // revoked (consistent with the verifier) — their lifetime is bounded
    // by `exp` like any bearer credential.
    const unsubscribeRevocation = myJti
      ? opts.realtimeBus.subscribeRevocation(({ tenantId, jti }) => {
          if (tenantId === ctx.tenantId && jti === myJti) closeRevoked();
        })
      : () => undefined;

    const heartbeat = setInterval(() => {
      if (closed) return;
      raw.write(':ping\n\n');
      void sendSession();
      // Sweep path: revalidate the jti against the denylist (LRU-backed,
      // cheap). Covers a replica whose push subscription is down — the
      // worst case becomes one heartbeat interval, not token expiry.
      if (myJti && opts.revocation) {
        void opts.revocation
          .isRevoked(myJti, ctx.tenantId)
          .then((revoked) => {
            if (revoked) closeRevoked();
          })
          .catch(() => undefined);
      }
    }, HEARTBEAT_MS);

    // Expiry close, re-armed in slices (see MAX_TIMER_MS).
    let expTimer: ReturnType<typeof setTimeout> | null = null;
    const armExpClose = () => {
      if (closed) return; // e.g. drained synchronously at register time
      const exp = ctx.jwt.exp;
      if (exp === null) return; // non-expiring token: bounded by idle/network
      const msLeft = exp * 1000 - Date.now() - EXP_GRACE_MS;
      if (msLeft <= 0) {
        raw.write(`event: auth-expiring\ndata: {"reason":"jwt-exp"}\n\n`);
        cleanup();
        raw.end();
        return;
      }
      expTimer = setTimeout(armExpClose, Math.min(msLeft, MAX_TIMER_MS));
    };

    let unregisterDrain: () => void = () => undefined;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      unregisterDrain();
      unsubscribe();
      unsubscribeRevocation();
      clearInterval(heartbeat);
      if (expTimer) clearTimeout(expTimer);
    };

    // Server drain: shutdown ends every live stream deliberately — a
    // hijacked SSE response is invisible to app.close(), which would
    // otherwise wait on this socket until the supervisor SIGKILLs. The
    // retry hint makes EventSource reconnect promptly, through the LB,
    // onto a surviving replica. (If the server is already draining,
    // register() runs the closer synchronously.)
    unregisterDrain = opts.drain.register(() => {
      if (closed) return;
      raw.write(':server-drain\nretry: 1000\n\n');
      cleanup();
      raw.end();
    });

    req.raw.on('close', cleanup);
    armExpClose();
    void sendSession();
    void drain();
  });
}

function parseLastEventId(req: FastifyRequest): number | null {
  const raw = req.headers['last-event-id'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string' || value.length === 0) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : null;
}

/** The layer's audit head (`layers.last_audit_id`); 0 for a virtualized
 *  (never-written) layer — nothing in the log belongs to it yet. */
async function layerAuditHead(
  db: Kysely<Schema>,
  tenantId: string,
  docId: string,
  layerName: string,
): Promise<number> {
  const row = await db
    .selectFrom('layers')
    .select('last_audit_id')
    .where('tenant_id', '=', tenantId)
    .where('doc_id', '=', docId)
    .where('name', '=', layerName)
    .executeTakeFirst();
  return row ? Number(row.last_audit_id) : 0;
}
