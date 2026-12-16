import { EngineError, EngineErrorCode } from '@embedpdf/engine-core/runtime';
import { sql, type Kysely } from 'kysely';

import type { RevocationCheck } from './JwtVerifier';
import type { Database as Schema } from '../db/schema';
import type { RealtimeBus } from '../realtime/RealtimeBus';

export interface RevokedJtisGuardOptions {
  db: Kysely<Schema>;
  /** Max entries cached in memory. Defaults to 10_000. */
  lruSize?: number;
  /**
   * Cache the *negative* answer (jti is not revoked) for this many
   * ms. Defaults to 60s. Tradeoff: longer values cut DB load further
   * but delay the propagation of new revocations to other replicas.
   */
  negativeTtlMs?: number;
  /**
   * Cross-replica revocation push. When supplied, `revoke()` publishes
   * after the DB write, and this guard subscribes so a revocation issued
   * on any replica fills the local LRU immediately — collapsing the
   * negative-cache propagation window from `negativeTtlMs` to
   * notification latency. The DB stays the source of truth; the push is a
   * cache-fill optimization, exactly like the mutation doorbell.
   */
  realtime?: RealtimeBus;
}

interface CacheEntry {
  /** `true` = revoked, `false` = known-not-revoked. */
  revoked: boolean;
  expiresAt: number;
}

function revocationKey(tenantId: string, jti: string): string {
  if (!tenantId) throw new EngineError(EngineErrorCode.InvalidArg, 'tenantId is required');
  return JSON.stringify([tenantId, jti]);
}

/**
 * In-memory LRU front for the `revoked_jtis` table.
 *
 * The database is authoritative. A missed push delays enforcement by
 * at most the remaining negative cache lifetime on that replica.
 */
export class RevokedJtisGuard implements RevocationCheck {
  private readonly db: Kysely<Schema>;
  private readonly lruSize: number;
  private readonly negativeTtlMs: number;
  // Map preserves insertion order; we use it as an LRU by deleting +
  // re-inserting on hit, and shifting the oldest entry off when over
  // capacity.
  private readonly cache = new Map<string, CacheEntry>();

  private readonly realtime?: RealtimeBus;

  constructor(opts: RevokedJtisGuardOptions) {
    this.db = opts.db;
    this.lruSize = opts.lruSize ?? 10_000;
    this.negativeTtlMs = opts.negativeTtlMs ?? 60_000;
    this.realtime = opts.realtime;
    // Remote revocations land in the LRU as positive entries, so the
    // request path on this replica rejects the jti without a DB read.
    this.realtime?.subscribeRevocation(({ tenantId, jti, expiresAt }) => {
      this.cacheRevocation(revocationKey(tenantId, jti), expiresAt);
    });
  }

  async isRevoked(jti: string, tenantId: string): Promise<boolean> {
    const key = revocationKey(tenantId, jti);
    const now = Date.now();
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > now) {
      // LRU touch.
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit.revoked;
    }

    // Migration 055 reserves the empty tenant for system blocks with no
    // recorded owner. These stay effective but tenant writes cannot alter them.
    const row = await this.db
      .selectFrom('revoked_jtis')
      .select('expires_at')
      .where('tenant_id', 'in', [tenantId, ''])
      .where('jti', '=', jti)
      .orderBy('expires_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    if (row) {
      this.cacheRevocation(key, row.expires_at);
      return true;
    }
    // A revocation may have arrived while the database read was in flight.
    const current = this.cache.get(key);
    if (current?.revoked && current.expiresAt > Date.now()) return true;
    this.put(key, { revoked: false, expiresAt: now + this.negativeTtlMs });
    return false;
  }

  /**
   * Revoke a tenant's token through its expiry (epoch ms). Returns the
   * effective expiry, which can only move forward on repeated calls.
   */
  async revoke(input: {
    jti: string;
    tenantId: string;
    reason?: string;
    expiresAt: number;
  }): Promise<number> {
    const now = Date.now();
    const { tenantId, jti } = input;
    const key = revocationKey(tenantId, jti);
    if (!Number.isSafeInteger(input.expiresAt) || input.expiresAt <= now) {
      throw new EngineError(EngineErrorCode.InvalidArg, 'expiresAt must be in the future');
    }
    const row = await this.db
      .insertInto('revoked_jtis')
      .values({
        jti,
        tenant_id: tenantId,
        reason: input.reason ?? null,
        revoked_at: now,
        expires_at: input.expiresAt,
      })
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'jti']).doUpdateSet({
          revoked_at: now,
          reason: input.reason ?? null,
          expires_at: sql<number>`CASE WHEN excluded.expires_at > revoked_jtis.expires_at
            THEN excluded.expires_at ELSE revoked_jtis.expires_at END`,
        }),
      )
      .returning('expires_at')
      .executeTakeFirstOrThrow();
    const expiresAt = row.expires_at;
    this.cacheRevocation(key, expiresAt);
    // After the DB write, never before: a subscriber reacting to the push
    // (an SSE close, a sibling replica's cache fill) must find the row.
    if (this.realtime) {
      await this.realtime.publishRevocation({ tenantId, jti, expiresAt }).catch(() => undefined);
    }
    return expiresAt;
  }

  /** Delete rows whose retention deadline has passed. */
  async gcExpired(now: number = Date.now()): Promise<number> {
    const res = await this.db.deleteFrom('revoked_jtis').where('expires_at', '<', now).execute();
    return Number(res[0]?.numDeletedRows ?? 0);
  }

  /** Drop the in-memory cache; useful for tests. */
  clearCache(): void {
    this.cache.clear();
  }

  private cacheRevocation(key: string, expiresAt: number): void {
    // Database replies and cross-replica notifications can arrive out of order.
    const current = this.cache.get(key);
    this.put(key, {
      revoked: true,
      expiresAt: Math.max(Date.now() + 1_000, expiresAt, current?.revoked ? current.expiresAt : 0),
    });
  }

  private put(key: string, entry: CacheEntry): void {
    this.cache.delete(key);
    if (this.cache.size >= this.lruSize) {
      // Evict oldest insertion.
      const oldest = this.cache.keys().next().value as string | undefined;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, entry);
  }
}
