import {
  AbortablePromise,
  EngineError,
  EngineErrorCode,
  SYNC_CHANGE_FORMAT,
  SYNC_CHANGE_VERSION,
  changeEvents,
  encodeSyncKey,
  generateUuid,
  pageOfSyncKey,
  wirePack,
  type WirePack,
  type WorkerJobRequest,
  type AnnotationRef,
  type ChangeResult,
  type DocumentEvent,
  type DocumentSync,
  type EventHub,
  type EventOrigin,
  type ResourceId,
  type SyncApplyOptions,
  type SyncApplyResult,
  type SyncChange,
  type SyncChangeHandler,
  type SyncKey,
  type SyncSnapshot,
  type SyncWriteFacts,
  type SyncWrittenItem,
} from '@embedpdf/engine-core/runtime';

import { transferableResources } from './bundleResources';
import type { ScopeGuard } from '../scope';
import type { JobId, WorkerResultPayload } from '../worker/protocol';
import type { JobQueue, JobSpec } from '../worker/WorkerQueue';

/** Where a document's sync stood when a job was asked for. */
export interface SyncAsk {
  /** The job's number: jobs are numbered in the order they are asked for. */
  readonly number: number;
  /** No `onChange` handler and no `apply` yet. */
  readonly notStarted: boolean;
  /** No `onChange` handler listened. */
  readonly sendsNothing: boolean;
}

/**
 * What every handle of one open document shares of its sync: the
 * `onChange` handlers, and the records of each local write until its events
 * are published.
 *
 * The worker keeps the sync itself (keys, revisions, waiting records),
 * beside the document: each write's records are worked out in its own job,
 * so the next write always sees the table this one left, and `keyOf` and
 * `refOf` are reads there. Each write tells the worker where the sync stood
 * when it was asked for ({@link ask}). A document opened without sync
 * has no table or job observers.
 */
export class LocalSyncTable {
  /** Each handler, with the number of the first job asked for after it was added. */
  private readonly handlers = new Map<SyncChangeHandler, number>();
  /** The records of local writes whose events are not all published yet, by `opId`, with the write's number. */
  private readonly unpublished = new Map<string, { facts: SyncWriteFacts; number: number }>();
  /** Whether the sync started: an `onChange` handler was added, or an `apply` asked for. */
  private started = false;
  /** How many jobs were asked for: the number of the next one. */
  private asked = 0;
  private readonly stopListening: () => void;

  constructor(private readonly hub: EventHub) {
    this.stopListening = hub.subscribe((event) => this.published(event));
  }

  /** `handler` gets the records of each write asked for from now on. */
  onChange(handler: SyncChangeHandler): () => void {
    this.started = true;
    if (!this.handlers.has(handler)) this.handlers.set(handler, this.asked);
    return () => {
      this.handlers.delete(handler);
    };
  }

  /** An `apply` is asked for: the sync starts. */
  start(): void {
    this.started = true;
  }

  /** A job is asked for: its number, and where the sync stands. */
  ask(): SyncAsk {
    return {
      number: this.asked++,
      notStarted: !this.started,
      sendsNothing: this.handlers.size === 0,
    };
  }

  /** What the answer of job `number` says of the sync: what a local write sent. */
  notice(payload: WorkerResultPayload, number: number): void {
    if (!('sync' in payload) || !payload.sync) return;
    const facts = payload.sync;
    this.unpublished.set(facts.opId, { facts, number });
  }

  /**
   * Publish writes made for records from elsewhere: the events their items
   * fire, as the sessions' that wrote the records (`origin.kind: 'remote'`),
   * all in one transaction.
   */
  publishRemote(
    transactionId: string,
    written: readonly SyncWrittenItem[],
    origin: SyncApplyOptions['origin'] = {},
  ): void {
    const events = written.flatMap(({ session, item }) =>
      changeEvents({ items: [item] } as unknown as ChangeResult).map((event) => ({
        event,
        session,
      })),
    );
    const at = origin.at ?? new Date().toISOString();
    events.forEach(({ event, session }, index) => {
      const eventOrigin: EventOrigin = {
        kind: 'remote',
        sessionId: origin.sessionId ?? session,
        subject: null,
        at,
        serverSequence: origin.serverSequence ?? null,
        transaction: { id: transactionId, index, count: events.length },
      };
      this.hub.publish({ ...event, origin: eventOrigin } as DocumentEvent);
    });
  }

  /** The document closed: nothing more is sent. */
  close(): void {
    this.stopListening();
    this.handlers.clear();
    this.unpublished.clear();
  }

  /**
   * A local write's records go out once its last event is published: after
   * every listener saw that event, so the change reaches a handler after
   * the state its events built.
   */
  private published(event: DocumentEvent): void {
    if (!('origin' in event)) return;
    const { origin } = event;
    if (origin.kind !== 'local' || !origin.transaction) return;
    const { id, index, count } = origin.transaction;
    if (index !== count - 1) return;
    const write = this.unpublished.get(id);
    if (!write) return;
    this.unpublished.delete(id);
    queueMicrotask(() => this.send(write.facts, write.number));
  }

  /** Send what write `number` sent to each handler added before it was asked for. */
  private send(facts: SyncWriteFacts, number: number): void {
    // What waited for an annotation the write brought back is shown now,
    // as the sessions' that wrote it.
    if (facts.settled.length > 0) this.publishRemote(generateUuid(), facts.settled);
    // No base: no handler listened as the write was asked for.
    const { base } = facts;
    if (facts.records.length === 0 || !base) return;
    const change: SyncChange = {
      format: SYNC_CHANGE_FORMAT,
      version: SYNC_CHANGE_VERSION,
      base,
      opId: facts.opId,
      records: facts.records,
      resources: bytesOf(facts.resources),
    };
    for (const [handler, since] of [...this.handlers]) {
      // A write asked for before the handler was added is not its to get.
      if (number < since) continue;
      // The write stands: a handler that fails is reported, as a throwing
      // event listener is, and the others still get the change.
      try {
        const answer = handler(change);
        if (answer && typeof answer.then === 'function') answer.then(undefined, report);
      } catch (error) {
        report(error);
      }
    }
  }
}

/**
 * `doc.sync` for one handle: its calls go through that handle's queue, with
 * its facts, over the table every handle of the document shares.
 */
export class LocalDocumentSync implements DocumentSync {
  constructor(
    private readonly docId: string,
    private readonly queue: JobQueue,
    private readonly view: { isClosed(): boolean },
    private readonly guard: ScopeGuard,
    private readonly table: LocalSyncTable | undefined,
  ) {}

  private requireTable(): LocalSyncTable {
    if (!this.table) {
      throw new EngineError(
        EngineErrorCode.Conflict,
        'open with sync: true to exchange annotations',
        {
          details: { reason: 'sync-disabled' },
        },
      );
    }
    return this.table;
  }

  onChange(handler: SyncChangeHandler): () => void {
    const table = this.requireTable();
    // Like an annotation export, a change can carry files and drawings.
    this.guard.assertCapability('doc.annotate.read');
    this.guard.assertCapability('doc.download');
    return table.onChange(handler);
  }

  keyOf(ref: AnnotationRef): AbortablePromise<SyncKey | null> {
    const docId = this.docId;
    return this.lookup(
      (jobId) =>
        wirePack({ kind: 'sync.keyOf', effect: 'read', jobId, docId, page: ref.page, ref }),
      (payload) => (payload.tag === 'sync.keyOf' ? { found: payload.key } : null),
    );
  }

  refOf(key: SyncKey): AbortablePromise<AnnotationRef | null> {
    const docId = this.docId;
    return this.lookup(
      (jobId) =>
        wirePack({
          kind: 'sync.refOf',
          effect: 'read',
          jobId,
          docId,
          page: pageOfSyncKey(key),
          key,
        }),
      (payload) => (payload.tag === 'sync.refOf' ? { found: payload.ref } : null),
    );
  }

  apply(
    change: SyncChange | SyncSnapshot,
    options: SyncApplyOptions = {},
  ): AbortablePromise<SyncApplyResult> {
    if (this.view.isClosed()) {
      return AbortablePromise.rejectReason(
        new EngineError(EngineErrorCode.DocNotOpen, `document not open: ${this.docId}`),
      );
    }
    let table: LocalSyncTable;
    try {
      table = this.requireTable();
      // Trusted records keep attribution that isn't the session's, as a restoring import does.
      this.guard.assertCapability('doc.annotate.modify');
      this.guard.assertCapability('doc.annotate.import');
      assertEveryResource(change);
    } catch (err) {
      return AbortablePromise.rejectReason(err);
    }
    const opId = 'opId' in change ? change.opId : generateUuid();
    const docId = this.docId;
    table.start();
    return AbortablePromise.run<SyncApplyResult>(async (signal) => {
      const resources = transferableResources(change.resources);
      const payload = await this.run(signal, {
        buildPack: (jobId: JobId) =>
          wirePack(
            {
              kind: 'sync.apply',
              effect: 'write',
              jobId,
              opId,
              docId,
              base: change.base,
              records: [...change.records],
              resources,
            },
            Object.values(resources),
          ),
      });
      if (payload.tag !== 'sync.apply') {
        throw new EngineError(EngineErrorCode.WireFormat, `unexpected payload tag: ${payload.tag}`);
      }
      table.publishRemote(opId, payload.written, options.origin);
      return payload.result;
    });
  }

  snapshot(): AbortablePromise<SyncSnapshot> {
    if (this.view.isClosed()) {
      return AbortablePromise.rejectReason(
        new EngineError(EngineErrorCode.DocNotOpen, `document not open: ${this.docId}`),
      );
    }
    try {
      this.requireTable();
      this.guard.assertCapability('doc.annotate.read');
      this.guard.assertCapability('doc.download');
    } catch (err) {
      return AbortablePromise.rejectReason(err);
    }
    const docId = this.docId;
    return AbortablePromise.run<SyncSnapshot>(async (signal) => {
      const payload = await this.run(signal, {
        buildPack: (jobId: JobId) =>
          wirePack({ kind: 'sync.snapshot', effect: 'snapshot', jobId, docId }),
      });
      if (payload.tag !== 'sync.snapshot') {
        throw new EngineError(EngineErrorCode.WireFormat, `unexpected payload tag: ${payload.tag}`);
      }
      return {
        base: payload.base,
        records: payload.records,
        resources: bytesOf(payload.resources),
      };
    });
  }

  /**
   * A lookup: a read of one page in the document's line, ranked as other
   * reads of that page are. The worker reads the page's keys the first
   * time one is asked for.
   */
  private lookup<T>(
    buildPack: JobSpec['buildPack'],
    answer: (payload: WorkerResultPayload) => { found: T } | null,
  ): AbortablePromise<T> {
    if (this.view.isClosed()) {
      return AbortablePromise.rejectReason(
        new EngineError(EngineErrorCode.DocNotOpen, `document not open: ${this.docId}`),
      );
    }
    try {
      this.requireTable();
      this.guard.assertCapability('doc.annotate.read');
    } catch (err) {
      return AbortablePromise.rejectReason(err);
    }
    return AbortablePromise.run<T>(async (signal) => {
      const payload = await this.run(signal, { buildPack });
      const answered = answer(payload);
      if (!answered) {
        throw new EngineError(EngineErrorCode.WireFormat, `unexpected payload tag: ${payload.tag}`);
      }
      return answered.found;
    });
  }

  private async run(signal: AbortSignal, spec: JobSpec): Promise<WorkerResultPayload> {
    const submission = this.queue.enqueue<WorkerResultPayload>(spec);
    const onAbort = () => submission.abort(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    return submission;
  }
}

/**
 * `queue`, telling each write where the sync stood when it was asked for,
 * and `table` what each answer says of the sync: the records of a local
 * write. Every job of the document goes through it, whichever service sent
 * it.
 *
 * A job gets the queue's own promise back, so its answer reaches its caller
 * exactly when it would without the sync: a document that never syncs runs
 * every call in the turns it ran in before. The table is the first to hear
 * the answer, in the turn it arrives, so a write's records are known before
 * its caller publishes the write's events.
 */
export function noticingSyncChanges(queue: JobQueue, table: LocalSyncTable): JobQueue {
  return {
    enqueue: <R extends WorkerResultPayload>(spec: JobSpec): AbortablePromise<R> => {
      // The write is asked for at this call: a handler added after it doesn't get it.
      const ask = table.ask();
      const submission = queue.enqueue<R>({
        ...spec,
        buildPack: (jobId: JobId) => {
          const built = spec.buildPack(jobId);
          return built instanceof Promise
            ? built.then((pack) => withSyncAsk(pack, ask))
            : withSyncAsk(built, ask);
        },
      });
      // Heard here, before the caller that is handed the promise below. A
      // job that was refused says nothing of the sync.
      submission.then(
        (payload) => table.notice(payload, ask.number),
        () => undefined,
      );
      return submission;
    },
  };
}

/** A write's request, saying where the sync stood when it was asked for; any other request as it is. */
function withSyncAsk(pack: WirePack<WorkerJobRequest>, ask: SyncAsk): WirePack<WorkerJobRequest> {
  const request = pack.payload;
  if (!('opId' in request) || !(ask.notStarted || ask.sendsNothing)) return pack;
  return {
    ...pack,
    payload: {
      ...request,
      ...(ask.notStarted ? { syncNotStarted: true } : {}),
      ...(ask.sendsNothing ? { syncSendsNothing: true } : {}),
    },
  };
}

/** Every resource a record names is in the change: refused before anything runs. */
function assertEveryResource(change: SyncChange | SyncSnapshot): void {
  for (const record of change.records) {
    for (const id of Object.values(record.resources)) {
      if (id && !(id in change.resources)) {
        throw new EngineError(
          EngineErrorCode.InvalidArg,
          `sync: the record of ${encodeSyncKey(record.key)} names resource ${id}, which the change doesn't carry`,
          { details: { field: 'resources', id } },
        );
      }
    }
  }
}

function bytesOf(
  resources: Readonly<Record<ResourceId, ArrayBuffer>>,
): Record<ResourceId, Uint8Array> {
  return Object.fromEntries(
    Object.entries(resources).map(([id, bytes]) => [id, new Uint8Array(bytes)]),
  ) as Record<ResourceId, Uint8Array>;
}

function report(error: unknown): void {
  queueMicrotask(() => {
    throw error;
  });
}
