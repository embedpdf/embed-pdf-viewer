import {
  type BaseVersionInfo,
  AbortablePromise,
  DEFAULT_PDF_SAVE_MODE,
  EngineError,
  EngineErrorCode,
  EventHub,
  SessionEventPublisher,
  attachmentVerbs,
  outlineVerbs,
  annotationVerbs,
  formVerbs,
  pageVerbs,
  wirePack,
  type DocumentAnnotationsService,
  type DocumentFormsService,
  type DocumentAttachmentsService,
  type DocumentActionsService,
  type DocumentEventStream,
  type DocumentSync,
  type OpenOptions,
  type DocumentOutlineService,
  type ObjectNumberPool,
  type ObjectNumberRange,
  LOCAL_ENGINE_BRAND,
  type LocalDocumentHandle as LocalDocumentHandleContract,
  type DocumentPagesService,
  type DocumentRedactionService,
  CONTINUOUS_RENDER_POLICY,
  type DocumentRenderService,
  type DocumentSecurityProbeInfo,
  type EngineRenderPolicy,
  type MetadataService,
  type DownloadOptions,
  type PdfSaveMode,
  type PageRef,
  type CallFacts,
  type Change,
  type ChangeResult,
  type WorkingSetPage,
  type WriteOptions,
} from '@embedpdf/engine-core/runtime';

import type { LocalImageEncoder } from '../render/BrowserImageEncoder';
import type { ScopeGuard } from '../scope';
import { LocalDocumentActionsService } from './LocalDocumentActionsService';
import { LocalDocumentAnnotationsService } from './LocalDocumentAnnotationsService';
import { LocalDocumentAttachmentsService } from './LocalDocumentAttachmentsService';
import { LocalDocumentChanges } from './LocalDocumentChanges';
import { LocalDocumentFontsService, noticingFontChanges } from './LocalDocumentFontsService';
import { LocalDocumentFormsService } from './LocalDocumentFormsService';
import { readLocalOutline } from './LocalDocumentOutlineService';
import { LocalDocumentPagesService } from './LocalDocumentPagesService';
import { LocalDocumentRedactionService } from './LocalDocumentRedactionService';
import { LocalDocumentSearchService } from './LocalDocumentSearchService';
import { LocalDocumentSecurityService } from './LocalDocumentSecurityService';
import { LocalDocumentSignaturesService } from './LocalDocumentSignaturesService';
import { localDocumentSync, LocalSyncTable, noticingSyncChanges } from './LocalDocumentSync';
import { LocalMetadataService } from './LocalMetadataService';
import { LocalObjectNumberPool } from './LocalObjectNumberPool';
import { LocalPageHandle } from './LocalPageHandle';
import { LocalPieceInfoService } from './LocalPieceInfoService';
import type { JobId, WorkerResultPayload } from '../worker/protocol';
import type { JobQueue, WorkerQueue } from '../worker/WorkerQueue';

/**
 * What every handle of one open document shares. `with()` makes handles that
 * differ only in the facts their calls carry, over this one state.
 */
interface OpenDocument {
  readonly id: string;
  readonly queue: WorkerQueue;
  readonly imageEncoder: LocalImageEncoder;
  readonly guard: ScopeGuard;
  readonly renderPolicy: EngineRenderPolicy;
  readonly publisher: SessionEventPublisher;
  readonly events: DocumentEventStream;
  readonly security: LocalDocumentSecurityService;
  readonly objectNumbers: LocalObjectNumberPool;
  readonly render: DocumentRenderService;
  readonly sync: LocalSyncTable | undefined;
  readonly isClosed: () => boolean;
  closing?: Promise<void>;
  close(): void;
  /** The handles `with()` made, by their facts, so asking twice gives the same one. */
  readonly withFacts: Map<string, LocalDocumentHandle>;
}

/** Both downloads go through the same grant and the worker's signature checks. */
function downloadBuffer(
  queue: JobQueue,
  docId: string,
  isClosed: () => boolean,
  guard: ScopeGuard,
  mode: PdfSaveMode,
  recoveryCopy = false,
): AbortablePromise<Uint8Array> {
  if (isClosed()) {
    return AbortablePromise.rejectReason(
      new EngineError(EngineErrorCode.DocNotOpen, `document not open: ${docId}`),
    );
  }
  const check = () => guard.assertCapability('doc.download');
  try {
    check();
  } catch (err) {
    return AbortablePromise.rejectReason(err);
  }
  const submission = queue.enqueue<WorkerResultPayload>({
    checkRecoveryCopy: recoveryCopy ? check : undefined,
    buildPack: (jobId: JobId) =>
      wirePack({
        kind: 'document.saveBuffer',
        effect: 'snapshot',
        jobId,
        docId,
        mode,
      }),
  });
  return AbortablePromise.run<Uint8Array>(async (signal) => {
    const onAbort = () => submission.abort(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    const payload = await submission;
    if (payload.tag !== 'document.saveBuffer') {
      throw new EngineError(EngineErrorCode.WireFormat, `unexpected payload tag: ${payload.tag}`);
    }
    return new Uint8Array(payload.bytes);
  });
}

export class LocalDocumentHandle implements LocalDocumentHandleContract {
  readonly [LOCAL_ENGINE_BRAND] = true;
  readonly metadata: MetadataService;
  readonly pieceInfo: LocalPieceInfoService;
  readonly annotations: DocumentAnnotationsService;
  readonly attachments: DocumentAttachmentsService;
  readonly actions: DocumentActionsService;
  readonly outline: DocumentOutlineService;
  readonly forms: DocumentFormsService;
  readonly fonts: LocalDocumentFontsService;
  readonly search: LocalDocumentSearchService;
  readonly pages: DocumentPagesService;
  readonly redaction: DocumentRedactionService;
  readonly security: LocalDocumentSecurityService;
  readonly signatures: LocalDocumentSignaturesService;
  readonly sync: DocumentSync;
  /**
   * The engine's configured render policy, advertised through the same
   * `policy()` every engine exposes (engine parity: plugin code never
   * branches on engine kind). Local defaults to `continuous` — rendering
   * is in-process and exact — but an embedder can configure a lattice at
   * `localEngine({ renderPolicy })`, the same way permissions are
   * overridden, and the local engine then budgets/enforces exactly like
   * the cloud deployment would (see renderPolicyGuard.ts).
   */
  readonly render: DocumentRenderService;
  readonly events: DocumentEventStream;
  readonly objectNumbers: ObjectNumberPool;
  readonly id: string;
  /** The queue with this handle's facts: every call made through it carries them. */
  private readonly queue: JobQueue;
  private readonly changes: LocalDocumentChanges;

  /** A newly opened document's handle, its calls carrying no facts. */
  static open(
    id: string,
    queue: WorkerQueue,
    imageEncoder: LocalImageEncoder,
    initialSecurity: DocumentSecurityProbeInfo,
    guard: ScopeGuard,
    sessionId: string,
    renderPolicy: EngineRenderPolicy = CONTINUOUS_RENDER_POLICY,
    /** The numbers the open handed out; absent for a locked open, which gets them on unlock. */
    objectNumbers?: ObjectNumberRange,
    /** Told when the engine's fonts change: this document's joins while it is open. */
    engineFontListeners?: Set<() => void>,
    trackSync?: OpenOptions['sync'],
    hasPending = false,
  ): LocalDocumentHandle {
    let closed = false;
    const isClosed = () => closed;
    const hub = new EventHub();
    const pool = new LocalObjectNumberPool(id, queue, hub, objectNumbers);
    // A single instance, so every event is `kind: 'local'` — the same
    // interface as cloud with the collaborative fields at rest.
    const publisher = new SessionEventPublisher(hub, sessionId);
    // The engine's fonts are in every open document's list.
    const engineFontsChanged = () => publisher.publishFact({ type: 'fonts.changed' });
    engineFontListeners?.add(engineFontsChanged);
    const recovery = queue.checkpointWriter(id)?.recoveryFor({
      allowed: () => !closed && guard.can('doc.download'),
      download: () => downloadBuffer(queue, id, isClosed, guard, 'incremental', true),
    });
    const sync = trackSync ? new LocalSyncTable(hub, trackSync, recovery ?? null) : undefined;
    if (hasPending) sync?.resumePending();
    const doc: OpenDocument = {
      id,
      queue,
      imageEncoder,
      guard,
      renderPolicy,
      publisher,
      events: hub,
      security: new LocalDocumentSecurityService(
        initialSecurity,
        id,
        queue,
        { isClosed },
        guard,
        (pending) => {
          pool.topUp();
          if (pending) sync?.resumePending();
        },
      ),
      objectNumbers: pool,
      render: { getPolicy: () => AbortablePromise.resolveValue(renderPolicy) },
      sync,
      isClosed,
      close: () => {
        closed = true;
        engineFontListeners?.delete(engineFontsChanged);
        sync?.closing();
      },
      withFacts: new Map(),
    };
    return new LocalDocumentHandle(doc, {});
  }

  private constructor(
    private readonly doc: OpenDocument,
    private readonly facts: CallFacts,
  ) {
    const { id, guard, publisher } = doc;
    const jobs = noticingFontChanges(doc.queue.withFacts(facts), publisher);
    const queue = doc.sync ? noticingSyncChanges(jobs, doc.sync, guard) : jobs;
    const view = { isClosed: doc.isClosed };
    this.id = id;
    this.queue = queue;
    this.render = doc.render;
    this.events = doc.events;
    this.objectNumbers = doc.objectNumbers;
    this.security = doc.security;
    this.metadata = new LocalMetadataService(id, queue, view, guard, publisher);
    // Catalog-level /PieceInfo (no pon); page-level lives on each page handle.
    this.pieceInfo = new LocalPieceInfoService(id, queue, view, guard);
    this.annotations = annotationVerbs(
      new LocalDocumentAnnotationsService(id, queue, view, guard, publisher),
      (change, options) => this.apply(change, options),
    );
    this.attachments = attachmentVerbs(
      new LocalDocumentAttachmentsService(id, queue, view, guard),
      (change, options) => this.apply(change, options),
    );
    this.actions = new LocalDocumentActionsService(id, queue, view, guard);
    this.outline = outlineVerbs(
      () => readLocalOutline(id, queue, view, guard),
      (change, options) => this.apply(change, options),
    );
    this.forms = formVerbs(
      new LocalDocumentFormsService(id, queue, view, guard, publisher),
      (change, options) => this.apply(change, options),
    );
    this.fonts = new LocalDocumentFontsService(id, queue, view, guard);
    this.search = new LocalDocumentSearchService(id, queue, view, guard);
    this.pages = pageVerbs(
      new LocalDocumentPagesService(id, queue, view, guard, publisher),
      (change, options) => this.apply(change, options),
    );
    this.redaction = new LocalDocumentRedactionService(id, queue, view, guard, publisher);
    this.signatures = new LocalDocumentSignaturesService(id, queue, view, guard, publisher);
    this.changes = new LocalDocumentChanges(id, queue, view, guard, publisher);
    this.sync = localDocumentSync(id, queue, view, guard, doc.sync);
  }

  private get closed(): boolean {
    return this.doc.isClosed();
  }

  private get guard(): ScopeGuard {
    return this.doc.guard;
  }

  /**
   * The same document, every call made through it carrying `facts` on top of
   * this handle's own (see `DocumentHandle.with`).
   */
  with(facts: CallFacts): LocalDocumentHandle {
    const merged: CallFacts = { ...this.facts, ...facts };
    const key = `${merged.priority ?? 'auto'}\u0000${merged.view ?? ''}`;
    let handle = this.doc.withFacts.get(key);
    if (!handle) {
      handle = new LocalDocumentHandle(this.doc, merged);
      this.doc.withFacts.set(key, handle);
    }
    return handle;
  }

  /** One change as one transaction, or the undo of one (see `DocumentHandle.apply`). */
  apply(change: Change, options?: WriteOptions): AbortablePromise<ChangeResult> {
    return this.changes.apply(change, options);
  }

  /** What `view` shows of the document (see `DocumentHandle.setWorkingSet`). */
  setWorkingSet(view: string, pages: readonly WorkingSetPage[]): void {
    if (this.closed) return;
    this.doc.queue.setWorkingSet(this.id, view, pages);
  }

  /**
   * The saved version this session is on: SHA-256 and length of the
   * loaded bytes (for a layer session, of its base).
   */
  version(): AbortablePromise<BaseVersionInfo> {
    if (this.closed) {
      return AbortablePromise.rejectReason(
        new EngineError(EngineErrorCode.DocNotOpen, `document not open: ${this.id}`),
      );
    }
    try {
      this.guard.assertCapability('doc.open');
    } catch (err) {
      return AbortablePromise.rejectReason(err);
    }
    const docId = this.id;
    const submission = this.queue.enqueue<WorkerResultPayload>({
      buildPack: (jobId: JobId) =>
        wirePack({ kind: 'document.version', effect: 'read', jobId, docId }),
    });
    return AbortablePromise.run<BaseVersionInfo>(async (signal) => {
      const onAbort = () => submission.abort(signal.reason);
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
      const payload = await submission;
      if (payload.tag !== 'document.version') {
        throw new EngineError(EngineErrorCode.WireFormat, `unexpected payload tag: ${payload.tag}`);
      }
      return payload.version;
    });
  }

  /**
   * Returns a `PageHandle` keyed on the page's address. We don't validate
   * the page exists synchronously: the worker resolves the address on every
   * call. This matches the cloud engine, which cannot validate without a
   * round-trip either. Display order is geometry, not liveness: clients read
   * it from `pages.list()` (each `PageLayout.index`), joined by `ref`.
   */
  page(ref: PageRef): LocalPageHandle {
    return new LocalPageHandle(
      ref,
      this.id,
      this.queue,
      { isClosed: this.doc.isClosed },
      this.doc.imageEncoder,
      this.guard,
      this.doc.publisher,
      (pages, measure, options) => this.pages.setScale(pages, measure, options),
      this.doc.renderPolicy,
    );
  }

  download(options: DownloadOptions = {}): AbortablePromise<Uint8Array> {
    return downloadBuffer(
      this.queue,
      this.id,
      this.doc.isClosed,
      this.guard,
      options.mode ?? DEFAULT_PDF_SAVE_MODE,
    );
  }

  /** Export just this document's layer as a re-openable artifact. */
  downloadLayer(): AbortablePromise<Uint8Array> {
    if (this.closed) {
      return AbortablePromise.rejectReason(
        new EngineError(EngineErrorCode.DocNotOpen, `document not open: ${this.id}`),
      );
    }
    try {
      this.guard.assertCapability('doc.download');
    } catch (err) {
      return AbortablePromise.rejectReason(err);
    }
    const docId = this.id;
    const submission = this.queue.enqueue<WorkerResultPayload>({
      buildPack: (jobId: JobId) =>
        wirePack({ kind: 'document.saveLayerBuffer', effect: 'snapshot', jobId, docId }),
    });
    return AbortablePromise.run<Uint8Array>(async (signal) => {
      const onAbort = () => submission.abort(signal.reason);
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
      const payload = await submission;
      if (payload.tag !== 'document.saveLayerBuffer') {
        throw new EngineError(EngineErrorCode.WireFormat, `unexpected payload tag: ${payload.tag}`);
      }
      return new Uint8Array(payload.bytes);
    });
  }

  /** Node runtimes only: the document written to a local file, never through JS (see `DocumentHandle`). */
  downloadToFile(path: string, options?: DownloadOptions): AbortablePromise<void> {
    if (this.closed) {
      return AbortablePromise.rejectReason(
        new EngineError(EngineErrorCode.DocNotOpen, `document not open: ${this.id}`),
      );
    }
    const mode: PdfSaveMode = options?.mode ?? DEFAULT_PDF_SAVE_MODE;
    try {
      this.guard.assertCapability('doc.download');
    } catch (err) {
      return AbortablePromise.rejectReason(err);
    }
    const docId = this.id;
    const submission = this.queue.enqueue<WorkerResultPayload>({
      buildPack: (jobId: JobId) =>
        wirePack({ kind: 'document.saveFile', effect: 'snapshot', jobId, docId, mode, path }),
    });
    return AbortablePromise.run<void>(async (signal) => {
      const onAbort = () => submission.abort(signal.reason);
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
      const payload = await submission;
      if (payload.tag !== 'document.saveFile') {
        throw new EngineError(EngineErrorCode.WireFormat, `unexpected payload tag: ${payload.tag}`);
      }
    });
  }

  close(): AbortablePromise<void> {
    const closing = this.doc.closing;
    if (closing) return AbortablePromise.run(() => closing);
    if (this.closed) {
      return AbortablePromise.resolveValue<void>(undefined);
    }
    const writer = this.doc.queue.checkpointWriter(this.id);
    if (writer?.callingStore)
      return AbortablePromise.rejectReason(
        new EngineError(EngineErrorCode.Conflict, 'sync: storage cannot close its own document'),
      );
    this.doc.close();
    this.doc.queue.forgetWorkingSets(this.id);
    const docId = this.id;
    const submission = this.queue.enqueue<WorkerResultPayload>({
      buildPack: (jobId: JobId) => wirePack({ kind: 'close', effect: 'close', jobId, docId }),
    });
    // The worker answers the writes asked for before the close first: what
    // they sent is handed to the sync's handlers before the close resolves.
    const answered = submission.finally(() => this.doc.sync?.close());
    if (writer) {
      // Cancelling one caller must not cancel the shared close or turn a failed flush into success.
      const done = (this.doc.closing = answered.then(() => undefined));
      return AbortablePromise.run(() => done);
    }
    return AbortablePromise.run<void>(async (signal) => {
      const onAbort = () => submission.abort(signal.reason);
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
      await answered;
    });
  }
}
