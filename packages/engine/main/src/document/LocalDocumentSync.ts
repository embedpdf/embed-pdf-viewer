import {
  AbortablePromise,
  assertSyncInput,
  assertSyncAnswer,
  serializeError,
  type SyncAnswer,
  type SyncRecovery,
  type SyncSubmission,
  type SyncPendingHandler,
  EngineError,
  EngineErrorCode,
  SYNC_CHANGE_FORMAT,
  SYNC_CHANGE_VERSION,
  SYNC_OUTGOING_CAPABILITIES,
  SYNC_INCOMING_CAPABILITIES,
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
  type SyncAuthorContext,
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

/** Who listens as a job is asked for. */
export interface SyncAsk {
  /** The `onChange` handlers listening then: what the job writes is theirs, also after they stop. */
  readonly listeners: readonly SyncChangeHandler[];
  /** No `onChange` handler listened. */
  readonly sendsNothing: boolean;
}

/** A local write the worker answered: its records, and whose they are. */
interface AnsweredWrite {
  readonly facts: SyncWriteFacts;
  readonly listeners: readonly SyncChangeHandler[];
}

/**
 * What every handle of one open document shares of its sync: the
 * change or pending handlers, and each local write the worker answered until
 * its records are sent.
 *
 * The worker keeps the sync itself (keys, revisions, waiting records),
 * beside the document: each write's records are worked out in its own job,
 * so the next write always sees the table this one left, and `keyOf` and
 * `refOf` are reads there. Each write tells the worker whether a listener
 * was present when it was requested. Only documents opened with sync
 * install this table and its observers.
 */
export class LocalSyncTable {
  /**
   * The handlers listening now. A new list replaces it when one joins or
   * stops, so a job keeps the handlers that listened as it was asked for.
   */
  private listeners: readonly SyncChangeHandler[] = [];
  /** One entry for each `onChange` call still listening. */
  private listenings: readonly { readonly handler: SyncChangeHandler }[] = [];
  /** The local writes answered and not sent yet, by `opId`, in the order they were answered. */
  private readonly unsent = new Map<string, AnsweredWrite>();
  private readonly stopListening: () => void;

  private readonly senders = new Set<() => void>();
  private hasPending = false;

  constructor(
    private readonly hub: EventHub,
    readonly order: 'client' | 'server' = 'client',
    readonly recovery: SyncRecovery | null = null,
  ) {
    this.stopListening = hub.subscribe((event) => this.published(event));
  }

  /**
   * `handler` gets the records of each write asked for from now until it stops. The stop
   * function ends this call's listening alone: the same function may be listening again by
   * then, from another call, and keeps listening.
   */
  onChange(handler: SyncChangeHandler): () => void {
    const listening = { handler };
    this.listen([...this.listenings, listening]);
    return () => this.listen(this.listenings.filter((other) => other !== listening));
  }

  /** A function that listens more than once is called once for a write. */
  private listen(listenings: readonly { readonly handler: SyncChangeHandler }[]): void {
    this.listenings = listenings;
    this.listeners = [...new Set(listenings.map(({ handler }) => handler))];
  }

  /** Register before checking for existing work so a commit cannot fall between. */
  onPending(handler: SyncPendingHandler): () => void {
    const notify = () => {
      try {
        const result = handler();
        if (result && typeof result.then === 'function') result.then(undefined, report);
      } catch (error) {
        report(error);
      }
    };
    this.senders.add(notify);
    if (this.hasPending)
      queueMicrotask(() => {
        if (this.hasPending && this.senders.has(notify)) notify();
      });
    return () => {
      this.senders.delete(notify);
    };
  }

  /** A restored queue has no local write event. Unlock may already have listeners. */
  resumePending(): void {
    this.hasPending = true;
    this.wakeSenders();
  }

  private wakeSenders(): void {
    for (const notify of [...this.senders]) {
      if (this.senders.has(notify)) notify();
    }
  }

  /** A job is asked for: who listens now. */
  ask(): SyncAsk {
    return { listeners: this.listeners, sendsNothing: this.listeners.length === 0 };
  }

  /** What a job's answer says of the sync: what a local write sent, for those of its `ask`. */
  notice(payload: WorkerResultPayload, ask: SyncAsk, abandoned = false): void {
    if (payload.tag === 'sync.answer') {
      this.hasPending = payload.hasPending;
      // Only a committed response reaches this observer. It has no local write to publish.
      if (payload.written.length) this.publishRemote(generateUuid(), payload.written);
      return;
    }
    if (!('sync' in payload) || !payload.sync) return;
    const facts = payload.sync;
    const write: AnsweredWrite = { facts, listeners: ask.listeners };
    // A worker that committed before cancellation still owes the server a
    // submission. The cancelled caller will never publish its local events.
    if (abandoned) {
      if (facts.enqueued) this.send(write);
      return;
    }
    this.unsent.set(facts.opId, write);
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

  /**
   * The document is closing. `pending()` refuses from now on, so no hint of
   * pending work is sent. The writes asked for before still send their records.
   */
  closing(): void {
    this.senders.clear();
  }

  /**
   * The close was answered, after every write asked for before it. The
   * records of one not sent yet go out now, in the order the writes were
   * answered. Nothing more is sent.
   */
  close(): void {
    this.stopListening();
    this.senders.clear();
    for (const write of this.unsent.values()) this.deliver(write);
    this.unsent.clear();
    this.listen([]);
  }

  /**
   * A local write's records go out once its last event is published: after
   * every listener saw that event, so the change reaches a handler after
   * the state its events built, and before the caller's promise resolves.
   */
  private published(event: DocumentEvent): void {
    if (!('origin' in event)) return;
    const { origin } = event;
    if (origin.kind !== 'local' || !origin.transaction) return;
    const { id, index, count } = origin.transaction;
    if (index !== count - 1) return;
    if (!this.unsent.has(id)) return;
    queueMicrotask(() => {
      const write = this.unsent.get(id);
      // Gone: the close sent it first.
      if (!write) return;
      this.unsent.delete(id);
      this.send(write);
    });
  }

  /** What a published write sent: what it brought back is shown, and its records go out. */
  private send(write: AnsweredWrite): void {
    const { facts } = write;
    // What waited for an annotation the write brought back is shown now,
    // as the sessions' that wrote it.
    if (facts.settled.length > 0) this.publishRemote(generateUuid(), facts.settled);
    if (facts.enqueued) {
      this.hasPending = true;
      this.wakeSenders();
      return;
    }
    this.deliver(write);
  }

  /**
   * Hand a write's records to each handler that listened as it was asked
   * for: one that stopped since still gets them.
   */
  private deliver({ facts, listeners }: AnsweredWrite): void {
    // No base: no handler listened as the write was asked for.
    const { base } = facts;
    if (facts.enqueued || facts.records.length === 0 || !base) return;
    const change: SyncChange = {
      format: SYNC_CHANGE_FORMAT,
      version: SYNC_CHANGE_VERSION,
      base,
      opId: facts.opId,
      records: facts.records,
      resources: bytesOf(facts.resources),
    };
    for (const handler of listeners) {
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
class LocalDocumentSync {
  readonly order: DocumentSync['order'];

  constructor(
    private readonly docId: string,
    private readonly queue: JobQueue,
    private readonly view: { isClosed(): boolean },
    private readonly guard: ScopeGuard,
    private readonly table: LocalSyncTable | undefined,
  ) {
    this.order = table?.order ?? null;
  }

  get recovery() {
    return this.table?.recovery ?? null;
  }

  private requireTable(expected?: LocalSyncTable['order']): LocalSyncTable {
    if (this.view.isClosed())
      throw new EngineError(EngineErrorCode.DocNotOpen, `document not open: ${this.docId}`);
    if (!this.table) {
      throw new EngineError(
        EngineErrorCode.Conflict,
        "open with sync: 'client' or 'server' to exchange annotations",
        {
          details: { reason: 'sync-disabled' },
        },
      );
    }
    if (expected && this.table.order !== expected) {
      throw new EngineError(
        EngineErrorCode.Conflict,
        `sync: this operation requires ${expected} ordering`,
        {
          details: { reason: 'wrong-sync-order', expected, actual: this.table.order },
        },
      );
    }
    return this.table;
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
    let table: LocalSyncTable;
    let author: SyncAuthorContext | undefined;
    try {
      table = this.requireTable();
      // Receiving another person's edits is an import even when the app
      // asks the worker to check the writer's own rights too.
      assertIncoming(this.guard);
      if ('author' in options) {
        if (table.order === 'server')
          throw new EngineError(
            EngineErrorCode.InvalidArg,
            'sync: server rows must be authoritative',
          );
        // An unsuccessful lookup must never turn a checked apply into a trusted restore.
        if (!options.author)
          throw new EngineError(EngineErrorCode.InvalidArg, 'missing sync author');
        author = this.guard.syncAuthorContext(options.author);
      }
      if (author || table.order === 'server') {
        assertSyncInput(change);
        change = { ...change, base: { ...change.base }, records: structuredClone(change.records) };
      } else {
        assertSyncInput(change, 'envelope');
        assertEveryResource(change);
      }
    } catch (err) {
      return AbortablePromise.rejectReason(err);
    }
    const opId = 'opId' in change ? change.opId : generateUuid();
    const docId = this.docId;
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
              ...(author ? { author } : {}),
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
    try {
      this.requireTable();
      assertOutgoing(this.guard);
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

  onChange(handler: SyncChangeHandler): () => void {
    const table = this.requireTable('client');
    assertOutgoing(this.guard);
    return table.onChange(handler);
  }

  onPending(handler: SyncPendingHandler): () => void {
    const table = this.requireTable('server');
    assertOutgoing(this.guard);
    return table.onPending(handler);
  }

  pending(): AbortablePromise<readonly SyncSubmission[]> {
    return AbortablePromise.run(async (signal) => {
      this.requireTable('server');
      assertOutgoing(this.guard);
      const payload = await this.run(signal, {
        buildPack: (jobId) =>
          wirePack({ kind: 'sync.pending', effect: 'snapshot', jobId, docId: this.docId }),
      });
      if (payload.tag !== 'sync.pending') {
        throw new EngineError(EngineErrorCode.WireFormat, `unexpected payload tag: ${payload.tag}`);
      }
      return payload.submissions;
    });
  }

  answer(answer: SyncAnswer): AbortablePromise<'settled' | 'ignored'> {
    return AbortablePromise.run(async (signal) => {
      this.requireTable('server');
      assertIncoming(this.guard);
      assertSyncAnswer(answer);
      // Own both the rows and the bytes before another job or the caller can change them.
      const resources = transferableResources(answer.resources);
      const copy: SyncAnswer = {
        ...answer,
        base: { ...answer.base },
        records: structuredClone(answer.records),
        none: structuredClone(answer.none),
        resources: bytesOf(resources),
      };
      const payload = await this.run(signal, {
        buildPack: (jobId) =>
          wirePack(
            {
              kind: 'sync.answer',
              effect: 'write',
              jobId,
              opId: generateUuid(),
              docId: this.docId,
              answer: copy,
            },
            Object.values(resources),
          ),
      });
      if (payload.tag !== 'sync.answer') {
        throw new EngineError(EngineErrorCode.WireFormat, `unexpected payload tag: ${payload.tag}`);
      }
      return payload.status;
    });
  }
}

export function localDocumentSync(
  docId: string,
  queue: JobQueue,
  view: { isClosed(): boolean },
  guard: ScopeGuard,
  table: LocalSyncTable | undefined,
): DocumentSync {
  return new LocalDocumentSync(docId, queue, view, guard, table);
}

function assertOutgoing(guard: ScopeGuard): void {
  for (const capability of SYNC_OUTGOING_CAPABILITIES) guard.assertCapability(capability);
}

function assertIncoming(guard: ScopeGuard): void {
  for (const capability of SYNC_INCOMING_CAPABILITIES) guard.assertCapability(capability);
}

/**
 * Record listener presence when the write is queued. Observe the response
 * before the caller publishes the write's events, returning the original
 * promise so the observer adds no extra turn.
 */
export function noticingSyncChanges(
  queue: JobQueue,
  table: LocalSyncTable,
  guard?: ScopeGuard,
): JobQueue {
  return {
    acquire: (spec, take) => queue.acquire(spec, take), // no write: nothing to send
    enqueue: <R extends WorkerResultPayload>(spec: JobSpec): AbortablePromise<R> => {
      // The write is asked for at this call: a handler added after it doesn't get it.
      const ask = table.ask();
      const submission = queue.enqueue<R>({
        ...spec,
        ...(table.order === 'server' && {
          onAbandoned: (payload: WorkerResultPayload) => table.notice(payload, ask, true),
        }),
        buildPack: (jobId: JobId) => {
          const built = spec.buildPack(jobId);
          const prepare = (pack: WirePack<WorkerJobRequest>) =>
            withSyncAsk(pack, ask, table.order === 'server' ? guard : undefined);
          return built instanceof Promise ? built.then(prepare) : prepare(built);
        },
      });
      // Heard here, before the caller that is handed the promise below. A
      // job that was refused says nothing of the sync.
      submission.then(
        (payload) => table.notice(payload, ask),
        () => undefined,
      );
      return submission;
    },
  };
}

// A listener added while a write is queued receives only later writes.
function withSyncAsk(
  pack: WirePack<WorkerJobRequest>,
  ask: SyncAsk,
  serverGuard?: ScopeGuard,
): WirePack<WorkerJobRequest> {
  const request = pack.payload;
  if (!ask.sendsNothing || !('opId' in request)) return pack;
  if (serverGuard && request.kind !== 'sync.answer' && request.kind !== 'sync.apply') {
    try {
      assertOutgoing(serverGuard);
      assertIncoming(serverGuard);
    } catch (error) {
      // The worker can still allow a form edit, a skipped undo or a cached retry.
      return {
        ...pack,
        payload: { ...request, syncSendsNothing: true, syncDeliveryError: serializeError(error) },
      };
    }
  }
  return { ...pack, payload: { ...request, syncSendsNothing: true } };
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
