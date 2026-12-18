import {
  ANNOTATION_RESOURCE_ROLES,
  DEFAULT_BUNDLE_LIMITS,
  assertSyncAnswer,
  assertSyncInput,
  assertWithinLimit,
  manifestBytesOf,
  EngineError,
  EngineErrorCode,
  annotationKey,
  changeEvents,
  decodeSyncKey,
  deserializeError,
  type SerializedEngineError,
  encodeSyncKey,
  isValidPageObjectNumber,
  localKeyAssignmentsOf,
  pageAnnotationOf,
  pageOfSyncKey,
  planLocalChange,
  planSyncApply,
  planSyncAnswer,
  recordsOf,
  syncLinksOf,
  type Annotation,
  type AnnotationRef,
  type BundleLimits,
  type ChangeResult,
  type DocumentEvent,
  type PageRef,
  type PdfCoordinates,
  type ResourceId,
  type SyncAnswer,
  type SyncSubmission,
  type SyncApplyResult,
  type SyncAuthorContext,
  type SyncBase,
  type SyncCheckpoint,
  type SyncCheckpointChanges,
  type SyncKey,
  type SyncKeyAssignment,
  type SyncLocalContext,
  type SyncPlan,
  type SyncRecord,
  type SyncState,
} from '@embedpdf/engine-core/runtime';
import { planSyncCheckpoint, readSyncCheckpoint } from '@embedpdf/engine-core/validation';
import type { PdfRuntimeModule } from '@embedpdf/engine-runtime';

import { readPageKeys } from './internal/readPageKeys';
import type { SyncCheckpointWriter } from './internal/SyncCheckpointWriter';
import { captureFileOriginal, captureRemovals, type SyncOriginal } from './internal/syncOriginal';
import { SyncRecordStore } from './internal/SyncRecordStore';
import {
  SyncSessionView,
  UNLIMITED,
  type SyncGone,
  type SyncKeyTable,
} from './internal/SyncSessionView';
import { pendingFull, type SyncSubmissions } from './internal/SyncSubmissions';
import { writeSyncPlan, type SyncWritten } from './internal/writeSyncPlan';
import type { DocumentSession } from '../../document-session/DocumentSession';
import { sha256HexOf, sha256HexOfFile } from '../../runtime/digest';
import { throwIfAborted } from '../../shared/abort';
import { JournaledMap, MapJournal } from '../../shared/journaledMap';
import { AnnotationResourceCollector } from '../annotations/AnnotationExporter';
import { watchAnnotationWrites } from '../annotations/internal/identity/annotationWriteWatch';
import { resolveAnnotIndexRaw } from '../annotations/internal/identity/resolveAnnotIndexRaw';
import {
  applyReorder,
  familyOrder,
  planReorder,
  readPageStack,
} from '../annotations/internal/stackingOrder';
import type { FontRegistrar } from '../fonts/FontRegistrar';
import { visibleBoxReader } from '../pages/PagesReader';
import { SignatureReader } from '../signature';

const trackers = new WeakMap<DocumentSession, SyncTracker>();

/** The sync a session keeps, if it was opened to keep one. */
export function syncTrackerOf(session: DocumentSession): SyncTracker | undefined {
  return trackers.get(session);
}

/** What one local write sent, for its caller to hand on. */
export interface SyncLocalWrite {
  readonly opId: string;
  /** Server ordering reports only the commit. The sender reads the payload from the queue. */
  readonly enqueued?: true;
  readonly base: SyncBase | null;
  readonly records: SyncRecord[];
  readonly resources: Record<ResourceId, ArrayBuffer>;
  /**
   * The writes that brought the document in line with what stands after
   * it, in the file's space: what waited for an annotation the write
   * brought back, shown; what a delete it undid stands for, written.
   */
  readonly settled: SyncWritten[];
}

/** What one apply did. */
export interface SyncApplied {
  readonly result: SyncApplyResult;
  /** Each write it made, in order, in the file's space. */
  readonly written: SyncWritten[];
}

/**
 * The sync of one open document, kept in its worker beside the document,
 * so every write sees the table as the write before it left it:
 *
 * - the key of every annotation: of the file as opened, read a page at a
 *   time at its first need, before anything can change the page
 *   ({@link beforeWrite}); and of each one made since;
 * - a record for each changed key, including deletions and children
 *   waiting for their parents. Only records outside the PDF need buffers.
 *
 * A document opened with sync commits every tracked write and its records
 * together, whether or not a change handler is listening.
 */
export class SyncTracker implements SyncKeyTable {
  /** A structural write needs a saved file before records can be exchanged again. */
  private paused = false;
  private pauseOnCommit = false;
  /** Key strings of the file as opened, of the pages read. */
  private readonly fileKeys = new Set<string>();
  /** The pages whose keys are read, by object number. */
  private readonly readPages = new Set<number>();
  /** Every page's keys are read: none is read again. */
  private everyPageRead = false;
  /** A write job runs: a page not read yet is not read (see {@link beforeWrite}). */
  private writing = false;
  /** What the running job changed in the tables below, to take back if its transaction is dropped. */
  private readonly journal = new MapJournal();
  private store: SyncRecordStore;
  private checkpoints?: SyncCheckpointWriter;
  private storageBound = false;

  get trackingCheckpoints(): boolean {
    return !!this.checkpoints;
  }
  private prepared: SyncCheckpointChanges | null = null;
  /** By ref string, the key an annotation has, or had when it was last in the document. */
  private readonly refKeys = new JournaledMap<string, SyncKey>(this.journal);
  /** By key string, the annotation the document shows under it. */
  private readonly keyRefs = new JournaledMap<string, AnnotationRef>(this.journal);
  /** Removed annotations are read only while collecting this job's final records. */
  private readonly gone = new Map<string, SyncGone>();
  /** Bytes needed for this job or for records the PDF cannot supply. */
  private readonly bytes = new JournaledMap<ResourceId, ArrayBuffer>(this.journal);
  /** By new popup, the note whose open flag it changed during this write. */
  private readonly changedNotes = new Map<string, AnnotationRef>();
  /** The names the engine minted during the write that runs, by page and name. */
  private readonly minted = new Set<string>();
  /** What the last local write sent, until its job takes it. */
  private pending: SyncLocalWrite | null = null;
  /** The state as the running job found it, put back if the job's transaction is dropped. */
  private stateBeforeJob: SyncState | null = null;
  /** No listener was present when this job was requested. */
  private sendsNothing = false;
  private deliveryError?: SerializedEngineError;
  /**
   * SHA-256 of the saved layer the document was opened with, `null` when it
   * was opened with none; `undefined` until it is first needed.
   */
  private layerSha256: string | null | undefined;

  private constructor(
    private readonly runtime: PdfRuntimeModule,
    private readonly session: DocumentSession,
    private readonly fonts: FontRegistrar | undefined,
    /** The session the records of local writes carry. */
    private readonly syncSession: string,
    private readonly order: 'client' | 'server',
  ) {
    this.store = new SyncRecordStore(this.journal, order);
  }

  /**
   * Keep the sync of `session`, which just opened and has not been written.
   * No key is read yet: each page's are read at their first need.
   */
  static keep(
    runtime: PdfRuntimeModule,
    session: DocumentSession,
    fonts: FontRegistrar | undefined,
    syncSession: string,
    order: 'client' | 'server' = 'client',
  ): void {
    const tracker = new SyncTracker(runtime, session, fonts, syncSession, order);
    trackers.set(session, tracker);
    watchAnnotationWrites(session, {
      popupChangedNote: (popup, note) => tracker.changedNotes.set(annotationKey(popup), note),
      minted: (page, nm) => tracker.minted.add(nameOnPage(page, nm)),
      changing: order === 'server' ? (ref, signal) => tracker.beforeChange(ref, signal) : undefined,
      removing: (members, signal) => tracker.noteRemoving(members, signal),
      shownAsAnother: (ref) => tracker.shownAsAnother(ref),
    });
  }

  // --- a document that takes new bytes

  /**
   * The document took new bytes (a signature completed): its sync starts
   * over, as that of a document just opened on them. The keys, the
   * revisions and the waiting records here were of the file before, which
   * a copy opened on the new bytes never sees: with them, the two would
   * name one annotation by two keys, and order its records differently.
   * Each page's keys are read again at their first need, and the saved
   * layer is part of the new bytes.
   */
  startOver(): void {
    // A storage claim only covers the original base, including across repeated signatures.
    this.paused = this.storageBound;
    this.pauseOnCommit = false;
    this.forget();
  }

  /** Let go of everything kept of the file: the keys, the revisions, what waits. */
  private forget(): void {
    this.journal.keep();
    this.checkpoints = undefined;
    this.store = new SyncRecordStore(this.journal, this.order);
    this.stateBeforeJob = null;
    this.pending = null;
    this.fileKeys.clear();
    this.readPages.clear();
    this.everyPageRead = false;
    this.refKeys.clear();
    this.keyRefs.clear();
    this.gone.clear();
    this.bytes.clear();
    this.minted.clear();
    this.layerSha256 = undefined;
  }

  // --- the file the records belong to

  /**
   * The file as opened: the document's version, and the saved layer it was
   * opened with. The keys and revisions here are relative to both, so a
   * copy opened without that layer, or with another, is another file.
   * After a signature completed, it is the signed file, which holds that
   * layer's changes itself.
   */
  base(): SyncBase {
    if (this.paused) {
      throw new EngineError(
        EngineErrorCode.Conflict,
        'sync: save and reopen the changed document before exchanging records',
        { details: { reason: 'needs-new-base' } },
      );
    }
    const version = new SignatureReader(this.runtime, this.session).version();
    const layerSha256 = this.layerOpenedWith();
    return layerSha256 ? { ...version, layerSha256 } : version;
  }

  /**
   * The hash of the saved layer the document was opened with, worked out
   * once, at its first need: a sync job, or a write a handler gets.
   * Edits before the first listener need no hash. A layer file is read
   * from disk, where it stays as opened for as long as the document is open:
   * the document reads it in place.
   */
  private layerOpenedWith(): string | null {
    if (this.layerSha256 !== undefined) return this.layerSha256;
    const layer = this.session.source.layer;
    if (!layer || layer.kind === 'fresh') return (this.layerSha256 = null);
    if (layer.kind === 'artifact-file') {
      return (this.layerSha256 = sha256HexOfFile(this.runtime, layer.path));
    }
    const { fn, mem } = this.runtime;
    const bytes = layer.bytes instanceof Uint8Array ? layer.bytes : new Uint8Array(layer.bytes);
    return (this.layerSha256 = sha256HexOf(fn, mem, bytes));
  }

  // --- the keys of the file as opened

  /**
   * Read keys while each affected page still has its original annotations.
   * A lookup on an unread page during the write must fail the transaction.
   */
  beforeWrite(pages: readonly PageRef[] | 'every', signal: AbortSignal): void {
    // A layer includes its base hash in captures once it knows it. Read it
    // before the first server write so undo and refusal compare the same bytes.
    if (this.order === 'server' && !this.paused && this.layerSha256 === undefined) this.base();
    this.readKeysOf(pages, signal);
    this.writing = true;
  }

  /** The write job ended, done or failed. */
  writeEnded(): void {
    this.writing = false;
  }

  /**
   * Read the keys of `pages` not read yet, or of every page (`'every'`),
   * each page whole, from the document as it is now. A page read stays
   * read, also when the job that read it is dropped. `signal` is checked
   * between pages.
   */
  private readKeysOf(pages: readonly PageRef[] | 'every', signal: AbortSignal): void {
    if (this.everyPageRead) return;
    if (pages === 'every') {
      const { fn } = this.runtime;
      const docPtr = this.session.requireDocPtr();
      const count = fn.FPDF_GetPageCount(docPtr);
      for (let pageIndex = 0; pageIndex < count; pageIndex++) {
        throwIfAborted(signal);
        const page = fn.EPDFDoc_GetPageObjectNumberByIndex(docPtr, pageIndex);
        // A page that is no object of its own has no ref the engine writes
        // through, so its annotations have no key.
        if (isValidPageObjectNumber(page)) this.readPageAt(page, pageIndex);
      }
      this.everyPageRead = true;
      return;
    }
    for (const page of pages) {
      throwIfAborted(signal);
      this.readPage(page.objectNumber);
    }
  }

  /** Read one page's keys, if they aren't yet. */
  private readPage(page: number): void {
    if (this.everyPageRead || this.readPages.has(page)) return;
    if (this.writing) {
      // The write may have changed the page: its keys now are not the
      // file's as opened. Its kind must name the page (`pagesWrittenBy`).
      throw new EngineError(
        EngineErrorCode.Unknown,
        `the sync keys of page ${page} were not read before this write`,
        { details: { page } },
      );
    }
    const pageIndex = this.indexOfPage(page);
    // No such page: it has no keys, and gets none while a page is not read
    // (a write that adds a page reads every page first).
    if (pageIndex === undefined) this.readPages.add(page);
    else this.readPageAt(page, pageIndex);
  }

  /**
   * Where `page` is, in the session's page list. While a page is not read,
   * the document has the pages it opened with, at their places: a write
   * that adds, removes or moves a page reads every page first.
   */
  private indexOfPage(page: number): number | undefined {
    try {
      return this.session.recordByObjectNumber(page).pageIndex;
    } catch (error) {
      if (EngineError.is(error) && error.code === EngineErrorCode.NotFound) return undefined;
      throw error;
    }
  }

  /** Read the keys of `page`, at `pageIndex`, if they aren't yet: all of them, or none. */
  private readPageAt(page: number, pageIndex: number): void {
    if (this.readPages.has(page)) return;
    const keys = readPageKeys(this.runtime, this.session, pageIndex, page);
    // Not the running job's change: a dropped job leaves the page read.
    this.journal.unnoted(() => {
      for (const { ref, key } of keys) {
        if (!key) continue;
        const text = encodeSyncKey(key);
        this.fileKeys.add(text);
        this.refKeys.set(annotationKey(ref), key);
        this.keyRefs.set(text, ref);
      }
    });
    this.readPages.add(page);
  }

  /** Read the keys of the page `key` names, if they aren't yet. */
  private readPageOfKey(key: string): void {
    if (this.everyPageRead) return;
    const decoded = decodeSyncKey(key);
    if (decoded) this.readPage(pageOfSyncKey(decoded).objectNumber);
  }

  // --- lookups

  /** The key of the annotation `ref` names, or named while it was in the document. */
  keyOf(ref: AnnotationRef, signal: AbortSignal): SyncKey | null {
    throwIfAborted(signal);
    return structuredClone(this.keyOfRef(ref));
  }

  /** The annotation the document shows under `key`; `null` when it shows none. */
  refOf(key: SyncKey, signal: AbortSignal): AnnotationRef | null {
    throwIfAborted(signal);
    const ref = this.refOfKey(encodeSyncKey(key));
    return ref && this.holds(ref) ? structuredClone(ref) : null;
  }

  /**
   * Whether the document holds `ref` now. The table still names an
   * annotation that left without a delete of its own: with its page, or
   * drawn into the page by a flatten.
   */
  private holds(ref: AnnotationRef): boolean {
    try {
      resolveAnnotIndexRaw(this.runtime, this.session, ref);
      return true;
    } catch (error) {
      if (EngineError.is(error) && error.code === EngineErrorCode.NotFound) return false;
      throw error;
    }
  }

  // --- the table, as the view reads it

  keyOfRef(ref: AnnotationRef): SyncKey | null {
    this.readPage(ref.page.objectNumber);
    return this.refKeys.get(annotationKey(ref)) ?? null;
  }

  refOfKey(key: string): AnnotationRef | null {
    this.readPageOfKey(key);
    return this.keyRefs.get(key) ?? null;
  }

  cameWithFile(key: string): boolean {
    this.readPageOfKey(key);
    return this.fileKeys.has(key);
  }

  originalOf(key: string): SyncOriginal | undefined {
    return this.store.originals?.get(key);
  }

  lastKnownOf(ref: AnnotationRef): SyncGone | null {
    return this.gone.get(annotationKey(ref)) ?? null;
  }

  /**
   * Whether another object shows under the key `ref` had: sync made the
   * annotation again, from a later record, while `ref` was gone.
   */
  shownAsAnother(ref: AnnotationRef): boolean {
    const key = this.keyOfRef(ref);
    if (!key) return false;
    const shown = this.refOfKey(encodeSyncKey(key));
    return !!shown && annotationKey(shown) !== annotationKey(ref);
  }

  /** Materialize a validated server checkpoint on the untouched opening PDF in the host's transaction. */
  restore(checkpoint: SyncCheckpoint, userId: string, signal: AbortSignal): boolean {
    const queue = this.requireSubmissions();
    const { fn, mem } = this.runtime;
    const saved = readSyncCheckpoint(checkpoint, {
      base: this.base(),
      userId,
      hasPage: ({ objectNumber }) => {
        if (this.indexOfPage(objectNumber) === undefined) return false;
        this.readPage(objectNumber);
        return true;
      },
      cameWithFile: (key) => this.cameWithFile(key),
      resourceIdOf: (bytes) => `sha256-${sha256HexOf(fn, mem, bytes)}`,
    });
    this.beforeWrite([], signal);
    for (const [id, bytes] of Object.entries(saved.resources)) {
      this.bytes.set(id as ResourceId, bytes.buffer);
    }
    queue.load(saved.pending);
    const view = this.view(signal);
    const plan = planSyncCheckpoint(saved, view);
    // An edit followed by its undo can already match the opening PDF. No native write
    // will run its capture hook, but a later refusal still needs the file dictionary.
    for (const key of saved.server.unanswered.keys()) {
      if (saved.server.keptAside.has(key) || !this.fileKeys.has(key)) continue;
      const ref = this.keyRefs.get(key);
      if (ref) this.beforeChange(ref, signal, view);
    }
    const written = this.carryOut(plan, view, signal, {
      toValidate: [
        ...saved.effective,
        ...saved.server.keptAside.values(),
        ...saved.pending.flatMap(({ change }) => change.records),
      ],
    });
    return written.length > 0;
  }

  /** Only storage-backed sessions track checkpoint resources. Start between jobs. */
  trackCheckpoints(): void {
    this.requireSubmissions();
    if (this.stateBeforeJob || this.paused)
      throw new Error('sync: expected an idle, active session');
    this.storageBound = true;
    this.checkpoints ??= this.store.trackCheckpoints((records) => {
      const resources: Record<ResourceId, Uint8Array> = {};
      for (const [id, bytes] of Object.entries(this.bytesOf(records, undefined, 'retain'))) {
        resources[id as ResourceId] = new Uint8Array(bytes);
      }
      return resources;
    });
  }

  /** Initial storage generation, taken before admitting further edits. */
  checkpoint(userId: string, generation: string): SyncCheckpoint {
    if (!this.checkpoints || this.stateBeforeJob)
      throw new Error('sync: expected an idle checkpoint writer');
    return this.checkpoints.full({ base: this.base(), userId }, generation);
  }

  /** Read before native commit. Discard the detached batch if the transaction aborts. */
  checkpointChanges(): SyncCheckpointChanges | null {
    return this.pauseOnCommit ? null : this.prepared;
  }

  // --- the job a write runs in

  /**
   * A write job opens its transaction: what the job changes in the table
   * from now on is noted, entry by entry, for a dropped one to take back.
   */
  beginJob(sendsNothing: boolean, deliveryError?: SerializedEngineError): void {
    this.deliveryError = deliveryError;
    this.stateBeforeJob = this.store.state;
    this.sendsNothing = sendsNothing;
    this.journal.begin();
    this.beginWrite();
  }

  get hasPending(): boolean {
    return !!this.store.submissions?.size;
  }

  /** A change of base would discard the server's outstanding answers. */
  assertNoPending(): void {
    if (this.hasPending)
      throw new EngineError(
        EngineErrorCode.Conflict,
        'sync: settle pending edits before changing the file',
        {
          details: { reason: 'pending-submissions' },
        },
      );
  }

  /** Mark a structural write while it can still roll back. */
  requireNewBase(): void {
    this.assertNoPending();
    this.pauseOnCommit = true;
    this.pending = null;
  }

  /** The job's transaction ended: kept, or dropped, which puts the table back as the job found it. */
  endJob(kept: boolean): void {
    if (this.pauseOnCommit && kept) {
      // Preserve ref/key lookups for local edits and undo. Never replay a
      // waiting annotation or its bytes into a different page or a redaction.
      this.paused = true;
      this.checkpoints = undefined;
      this.store = new SyncRecordStore(this.journal, this.order);
      this.bytes.clear();
    }
    this.gone.clear();
    this.pauseOnCommit = false;
    if (kept && this.prepared) this.checkpoints?.committed(this.prepared);
    this.prepared = null;
    const before = this.stateBeforeJob;
    this.stateBeforeJob = null;
    this.sendsNothing = false;
    this.deliveryError = undefined;
    this.pending = null;
    if (kept || !before) {
      this.journal.keep();
      return;
    }
    this.journal.takeBack();
    this.store.state = before;
  }

  // --- local writes

  /** A write is about to run. Forget what the last write created. */
  beginWrite(): void {
    this.minted.clear();
    this.changedNotes.clear();
    this.pending = null;
  }

  /**
   * A local write ran in its job's transaction. Collect its records
   * before publishing the result or committing the document.
   */
  noteChange(
    opId: string,
    items: readonly { type: string }[],
    signal: AbortSignal,
    space: 'file' | 'page',
  ): void {
    const events = changeEvents({ items } as unknown as ChangeResult);
    if (events.length === 0) return;
    // Skipped items emit no events. Structural writes describe a new layout
    // and may have no individual affected pages.
    if (
      events.some(
        (event) =>
          event.type === 'pages.deleted' ||
          event.type === 'pages.inserted' ||
          event.type === 'pages.restored' ||
          event.type === 'pages.rotated' ||
          event.type === 'pages.reordered',
      )
    )
      this.requireNewBase();
    if (!events.some((event) => event.type.startsWith('annotations.'))) return;
    if (this.order === 'server' && this.pauseOnCommit) {
      throw new EngineError(
        EngineErrorCode.Conflict,
        'sync: separate annotation edits from page changes',
        {
          details: { reason: 'mixed-base-change' },
        },
      );
    }
    const keys = {
      keyOf: (ref: AnnotationRef) => this.keyOfRef(ref),
      engineMintedName: (ref: AnnotationRef, name: string) =>
        this.minted.has(nameOnPage(ref.page.objectNumber, name)),
      mintName: () => this.session.mintAnnotationName(),
    };
    if (this.paused || this.pauseOnCommit) {
      // A paused write needs no annotation data from the PDF. Listing the
      // page can fail on unrelated actions even for a single create.
      this.assign(localKeyAssignmentsOf(events, keys));
      return;
    }
    const view = this.view(signal);
    // A simple write already has the final values. A popup, import or
    // mixed batch can also change an earlier item's linked objects.
    const simpleCreates = items.every((item) => item.type === 'annotations.create');
    const only = events.length === 1 ? events[0] : undefined;
    const simpleUpdate = only?.type === 'annotations.updated' && only.meta.changedRefs.length === 1;
    if (simpleCreates || simpleUpdate) {
      view.useWriteResults(events, space, this.store);
    }
    const current = (ref: AnnotationRef): Annotation | null => view.readOrLastKnown(ref);
    // Each annotation as the document holds it after the whole write, in page space.
    const read = events.map((event) => {
      switch (event.type) {
        case 'annotations.created':
        case 'annotations.updated':
          return { ...event, annotation: current(event.annotation.ref) ?? event.annotation };
        case 'annotations.restored':
          return {
            ...event,
            annotations: event.annotations.map(
              (annotation) => current(annotation.ref) ?? annotation,
            ),
          };
        default:
          return event;
      }
    }) as unknown as DocumentEvent[];
    const context: SyncLocalContext = {
      session: this.syncSession,
      ...keys,
      annotationOf: current,
      noteChangedByPopup: (popup) => this.changedNotes.get(annotationKey(popup)),
      resourcesOf: (annotation) => view.resourcesOf(annotation),
    };
    const change = recordsOf(read, this.store.state, context);
    this.assign(change.keys);
    const queue = this.store.submissions;
    let submissionId: string | undefined;
    if (queue && change.records.length) {
      // Only the worker knows whether a batch or undo actually produced a submission.
      if (this.deliveryError) throw deserializeError(this.deliveryError);
      const resources: Record<ResourceId, Uint8Array> = {};
      for (const [id, bytes] of Object.entries(this.bytesOf(change.records, view, 'retain'))) {
        const key = id as ResourceId;
        if (!this.bytes.has(key)) this.bytes.set(key, bytes);
        resources[key] = new Uint8Array(this.bytes.get(key)!);
      }
      submissionId = queue.add(opId, this.base(), change.records, resources);
    }
    const plan = planLocalChange({
      state: this.store.state,
      change,
      submissionId,
      document: view,
    });
    const settled = this.carryOut(plan, view, signal, {
      newSubmission: !!submissionId,
    });
    if (queue) {
      if (submissionId || settled.length) {
        this.pending = {
          opId,
          ...(submissionId ? { enqueued: true as const } : {}),
          base: null,
          records: [],
          resources: {},
          settled,
        };
      }
      return;
    }
    if ((this.sendsNothing || change.records.length === 0) && settled.length === 0) return;
    this.pending = {
      opId,
      base: this.sendsNothing ? null : this.base(),
      // Updated records can reference keys already held by the lookup tables.
      records: this.sendsNothing ? [] : structuredClone([...change.records]),
      resources: this.sendsNothing ? {} : this.bytesOf(change.records, view),
      settled,
    };
  }

  /** What the last local write sent, once: `null` when it sent nothing. */
  takeLocalWrite(): SyncLocalWrite | null {
    const pending = this.pending;
    this.pending = null;
    return pending;
  }

  // --- records from elsewhere

  private requireSubmissions(): SyncSubmissions {
    const queue = this.store.submissions;
    if (!queue)
      throw new EngineError(EngineErrorCode.InvalidArg, 'sync: this document uses client ordering');
    return queue;
  }

  pendingSubmissions(signal: AbortSignal): SyncSubmission[] {
    throwIfAborted(signal);
    return this.requireSubmissions().pending();
  }

  checkBase(expected: SyncBase): void {
    const actual = this.base();
    if (
      actual.sha256 !== expected.sha256 ||
      actual.sizeBytes !== expected.sizeBytes ||
      actual.layerSha256 !== expected.layerSha256
    ) {
      throw new EngineError(
        EngineErrorCode.Conflict,
        'sync: the records belong to another version of the file',
        { details: { reason: 'other-version', expected, actual } },
      );
    }
  }

  /** A broadcast never settles a submission. Only an answer for this exact base and id can. */
  answer(
    answer: SyncAnswer,
    signal: AbortSignal,
  ): {
    status: 'settled' | 'ignored';
    written: SyncWritten[];
  } {
    throwIfAborted(signal);
    const queue = this.requireSubmissions();
    const change = queue.get(answer?.submissionId);
    assertSyncAnswer(answer, DEFAULT_BUNDLE_LIMITS, change?.resources);
    this.checkBase(answer.base);
    if (!change) return { status: 'ignored', written: [] };
    const view = this.view(signal, change.records.length === 1);
    const plan = planSyncAnswer({
      state: this.store.state,
      document: view,
      submissionId: answer.submissionId,
      keys: change.records.map((row) => row.key),
      answer,
    });
    this.receiveResources(answer.resources, true, signal);
    queue.remove(answer.submissionId);
    // A row held behind another edit must be writable when that later edit settles.
    const written = this.carryOut(plan, view, signal, { toValidate: answer.records });
    return { status: 'settled', written };
  }

  /** Check authors against the same document the transaction writes. */
  apply(
    records: readonly SyncRecord[],
    resources: Readonly<Record<ResourceId, ArrayBuffer>>,
    limits: BundleLimits | undefined,
    signal: AbortSignal,
    author?: SyncAuthorContext,
  ): SyncApplied {
    this.pending = null;
    if (this.store.submissions) {
      if (author)
        throw new EngineError(
          EngineErrorCode.InvalidArg,
          'sync: server rows must be authoritative',
        );
      // Broadcasts are self-contained even when this device holds a matching pending resource.
      const buffers: Record<ResourceId, Uint8Array> = {};
      for (const [id, bytes] of Object.entries(resources))
        buffers[id as ResourceId] = new Uint8Array(bytes);
      assertSyncInput({ base: this.base(), records, resources: buffers });
    }
    this.receiveResources(resources, !!author || !!this.store.submissions, signal);
    // A single update needs only its target. Deletes also look for linked annotations.
    const view = this.view(signal, records.length === 1 && records[0]!.data !== null);
    const plan = planSyncApply({
      state: this.store.state,
      records,
      document: view,
      ...(limits ? { limits } : {}),
      ...(author ? { author } : {}),
    });
    const written = this.carryOut(plan, view, signal, { limits });
    return { result: plan.result, written };
  }

  /**
   * Server snapshots contain only confirmed rows, including those held behind local edits.
   * In client order there is a record for each key
   * written since it opened, shown, waiting or deleted, and the bytes they
   * name. What stands at the file's own revision is left out: the file says
   * it already, and such a record never replaces anything.
   */
  snapshot(signal: AbortSignal): {
    records: SyncRecord[];
    resources: Record<ResourceId, ArrayBuffer>;
  } {
    const records: SyncRecord[] = [];
    for (const record of this.store.records()) {
      throwIfAborted(signal);
      records.push(record);
    }
    return { records: structuredClone(records), resources: this.bytesOf(records) };
  }

  // --- what both do

  private receiveResources(
    resources: Readonly<Record<ResourceId, ArrayBuffer | Uint8Array>>,
    check: boolean,
    signal: AbortSignal,
  ): void {
    // A duplicate or superseded change cannot replace bytes already held.
    for (const id of Object.keys(resources) as ResourceId[]) {
      const source = resources[id]!;
      const bytes = source instanceof Uint8Array ? new Uint8Array(source).buffer : source;
      if (check) {
        throwIfAborted(signal);
        const { fn, mem } = this.runtime;
        if (id !== `sha256-${sha256HexOf(fn, mem, new Uint8Array(bytes))}`) {
          throw new EngineError(EngineErrorCode.InvalidArg, 'sync resource does not match its id', {
            details: { field: 'resources', id },
          });
        }
      }
      if (!this.bytes.has(id)) this.bytes.set(id, bytes);
    }
  }

  private view(signal: AbortSignal, singleRead = false): SyncSessionView {
    return new SyncSessionView(
      this.runtime,
      this.session,
      this.fonts,
      this,
      signal,
      this.bytes,
      singleRead,
    );
  }

  /** Make a plan's writes, then keep its state and the bytes its waiting records name. */
  private carryOut(
    plan: SyncPlan,
    view: SyncSessionView,
    signal: AbortSignal,
    options: {
      limits?: BundleLimits;
      toValidate?: readonly SyncRecord[];
      newSubmission?: boolean;
    } = {},
  ): SyncWritten[] {
    const { waiting, keptAside } = plan.result;
    const toValidate =
      options.toValidate ?? (keptAside.length ? [...waiting, ...keptAside] : waiting);
    let written: SyncWritten[] = [];
    if (plan.writes.length > 0 || toValidate.length > 0) {
      const recreated = new Map<string, AnnotationRef>();
      written = writeSyncPlan({
        runtime: this.runtime,
        session: this.session,
        fonts: this.fonts,
        table: this,
        view,
        writes: plan.writes,
        toValidate,
        sessionOf: (key) => {
          const record = plan.accepted.has(key) ? plan.accepted.get(key) : this.store.get(key);
          return record?.rev.session || this.syncSession;
        },
        bytesOf: (id) => this.bytes.get(id) ?? view.resources.byId[id] ?? null,
        assign: (assignments) => this.assign(assignments),
        placeCreated: (key, ref) => {
          if (!this.checkpoints || this.fileKeys.has(key)) return;
          const state = this.store.state;
          const waiting = state.waiting.get(key);
          if (
            state.server!.unanswered.has(key) ||
            (waiting?.data && syncLinksOf(waiting.data).some((link) => recreated.has(link)))
          )
            recreated.set(key, ref);
        },
        signal,
      });
      if (recreated.size) this.placeRecreated(recreated, plan);
    }
    this.store.commit(plan);
    this.retainResources(view, options.limits ?? DEFAULT_BUNDLE_LIMITS, options.newSubmission);
    if (this.checkpoints) this.prepared = this.checkpoints.changes(this.stateBeforeJob!);
    return written;
  }

  /** After a restart a refused delete can bring back a whole thread without
   * native captures. A child stored early appears when its last link does.
   * Ties keep creation order, with the parent before its replies. */
  private placeRecreated(created: ReadonlyMap<string, AnnotationRef>, plan: SyncPlan): void {
    const positions = this.checkpoints!.positions();
    const pages = new Map<number, { ref: AnnotationRef; at: number }[]>();
    for (const [key, ref] of created) {
      const row = plan.accepted.get(key) ?? this.store.get(key);
      if (!row?.data || !this.keyRefs.has(key)) continue;
      let at = positions.get(key) ?? positions.size;
      for (const link of syncLinksOf(row.data)) at = Math.max(at, positions.get(link) ?? -1);
      positions.set(key, at);
      const page = ref.page.objectNumber;
      let group = pages.get(page);
      if (!group) pages.set(page, (group = []));
      group.push({ ref, at });
    }
    for (const group of pages.values()) {
      group.sort((a, b) => a.at - b.at);
      const page = group[0]!.ref.page;
      let stack = readPageStack(this.runtime, this.session, page);
      let next = 0;
      // The next stored row can itself be an early reply. Find the first
      // successor in the actual page stack, and move adjacent rows together.
      for (const before of familyOrder(stack, 'annotations')) {
        const key = this.keyOfRef(before);
        if (!key) continue;
        const text = encodeSyncKey(key);
        if (created.has(text) || this.fileKeys.has(text)) continue;
        const at = positions.get(text);
        if (at === undefined) continue;
        const start = next;
        while (next < group.length && group[next]!.at < at) next++;
        if (start === next) continue;
        const refs = group.slice(start, next).map(({ ref }) => ref);
        applyReorder(
          this.runtime,
          this.session,
          planReorder(stack, 'annotations', refs, { before }),
        );
        if (next === group.length) break;
        stack = readPageStack(this.runtime, this.session, page);
      }
      // There is no successor for a deletion at the top. A reversed batch
      // can still have created the last two objects in the wrong order.
      if (next < group.length) {
        const refs = group.slice(next).map(({ ref }) => ref);
        const tail = familyOrder(stack, 'annotations').slice(-refs.length);
        if (refs.some((ref, i) => annotationKey(ref) !== annotationKey(tail[i]!))) {
          applyReorder(this.runtime, this.session, planReorder(stack, 'annotations', refs, 'end'));
        }
      }
    }
  }

  private assign(assignments: readonly SyncKeyAssignment[]): void {
    for (const { ref, key } of assignments) {
      const refText = annotationKey(ref);
      if (key) {
        const keyText = encodeSyncKey(key);
        const before = this.refKeys.get(refText);
        if (before && encodeSyncKey(before) !== keyText) this.release(before, ref);
        // The inline transport shares caller inputs and write results.
        this.refKeys.set(refText, structuredClone(key));
        this.keyRefs.set(keyText, structuredClone(ref));
        this.gone.delete(refText);
      } else {
        const before = this.refKeys.get(refText);
        if (before) this.release(before, ref);
      }
    }
  }

  /** `ref` no longer shows under `key`. */
  private release(key: SyncKey, ref: AnnotationRef): void {
    const text = encodeSyncKey(key);
    const shown = this.keyRefs.get(text);
    if (shown && annotationKey(shown) === annotationKey(ref)) this.keyRefs.delete(text);
  }

  /** First write to a file key. Later edits must leave the same original available. */
  private beforeChange(ref: AnnotationRef, signal: AbortSignal, prior?: SyncSessionView): void {
    const originals = this.store.originals;
    if (!originals || this.paused || this.pauseOnCommit) return;
    const key = this.keyOfRef(ref);
    if (!key) return;
    const text = encodeSyncKey(key);
    if (originals.has(text) || this.store.state.server!.unanswered.has(text)) return;
    const previous = this.store.get(text);
    if (previous && previous.rev.n > 0) {
      // The confirmed drawing may be replaced before it can be held aside.
      if (previous.data && Object.keys(previous.resources).length) {
        for (const [id, bytes] of Object.entries(this.bytesOf([previous], undefined, 'retain'))) {
          if (!this.bytes.has(id as ResourceId)) this.bytes.set(id as ResourceId, bytes);
        }
      }
      return;
    }
    if (!this.fileKeys.has(text)) return;
    const view = prior ?? this.view(signal, true);
    const file = captureFileOriginal(this.runtime, this.session, ref, view, text);
    originals.set(text, { ref, file });
    for (const id of Object.values(file.shown.resources)) {
      if (id && !this.bytes.has(id)) this.bytes.set(id, view.resources.byId[id]!);
    }
  }

  /** A delete is about to remove `members`: keep each as it is, with the bytes beside it. */
  private noteRemoving(members: readonly Annotation<PdfCoordinates>[], signal: AbortSignal): void {
    if (this.paused || this.pauseOnCommit) return;
    const boxOf = visibleBoxReader(this.runtime, this.session);
    let collector: AnnotationResourceCollector | null = null;
    if (this.store.originals) {
      const prior = this.view(signal);
      for (const member of members) this.beforeChange(member.ref, signal, prior);
      captureRemovals(this.runtime, this.session, this.store.originals, members, prior);
    }
    for (const member of members) {
      if (member.subtype === 'widget' || member.subtype === 'unsupported') continue;
      let resources: SyncRecord['resources'] = {};
      if (ANNOTATION_RESOURCE_ROLES[member.subtype]) {
        collector ??= new AnnotationResourceCollector(this.runtime, this.session, UNLIMITED);
        resources = collector.of(member);
      }
      this.gone.set(annotationKey(member.ref), {
        annotation: pageAnnotationOf(member, boxOf(member.ref.page), boxOf),
        resources,
      });
    }
    for (const [id, bytes] of Object.entries(collector?.byId ?? {})) {
      if (!this.bytes.has(id as ResourceId)) this.bytes.set(id as ResourceId, bytes);
    }
  }

  /** The bytes `records` name, each once, from the document or from what was kept. */
  private bytesOf(
    records: readonly SyncRecord[],
    view?: SyncSessionView,
    use: 'retain' | 'transfer' = 'transfer',
  ): Record<ResourceId, ArrayBuffer> {
    const found: Record<ResourceId, ArrayBuffer> = {};
    let collector = view?.resources;
    for (const record of records) {
      for (const id of Object.values(record.resources)) {
        if (!id || id in found) continue;
        let bytes = this.bytes.get(id) ?? collector?.byId[id];
        // Resolve only the requested resource by raw ref. The record's
        // hash must still match. No annotation list or page load is needed.
        if (!bytes && record.data) {
          const ref = this.refOfKey(encodeSyncKey(record.key));
          if (ref) {
            collector ??= new AnnotationResourceCollector(this.runtime, this.session, UNLIMITED);
            collector.of({ ref, subtype: record.data.subtype });
            bytes = collector.byId[id];
          }
        }
        if (!bytes) {
          throw new EngineError(
            EngineErrorCode.Unknown,
            `sync: the bytes of resource ${id} are not known`,
          );
        }
        // A transfer must leave any waiting record's buffer intact.
        found[id] = use === 'transfer' && this.bytes.get(id) === bytes ? bytes.slice(0) : bytes;
      }
    }
    return found;
  }

  /** The PDF owns visible bytes. Everything else names its buffers here once by hash. */
  private retainResources(
    view: SyncSessionView,
    limits: BundleLimits,
    newSubmission = false,
  ): void {
    const state = this.store.state;
    const needed = new Set(this.store.waitingResources());
    if (state.server) {
      for (const record of state.server.keptAside.values()) {
        for (const id of Object.values(record.resources)) if (id) needed.add(id);
      }
    }
    // A confirmed row may share a buffer with a pending edit. Keep one copy,
    // and charge the queue once only while that edit still needs it.
    const queue = this.store.submissions;
    const pending = newSubmission ? new Set<ResourceId>() : undefined;
    let pendingBytes = 0;
    if (queue) {
      pendingBytes = queue.retain(pending ?? needed) + this.retainOriginals(needed, pending);
      if (pending) for (const id of pending) needed.add(id);
    }
    for (const id of needed) {
      const bytes = this.bytes.get(id) ?? view.resources.byId[id];
      if (!bytes)
        throw new EngineError(EngineErrorCode.Unknown, `sync: missing retained resource ${id}`);
      assertWithinLimit('annotation', limits, 'resourceBytes', bytes.byteLength);
      if (!this.bytes.has(id)) this.bytes.set(id, bytes);
      if (pending?.has(id)) pendingBytes += bytes.byteLength;
    }
    // Only a new submission needs room. A correction can itself hide a pending child.
    if (pending && pendingBytes > limits.bundleBytes)
      pendingFull('bundleBytes', limits.bundleBytes, pendingBytes);
    for (const id of [...this.bytes.keys()]) if (!needed.has(id)) this.bytes.delete(id);
  }

  private retainOriginals(needed: Set<ResourceId>, pending?: Set<ResourceId>): number {
    const { state, originals } = this.store;
    if (!originals || !state.server) return 0;
    const positions = new Set<ReadonlyMap<string, number>>();
    let retained = 0;
    for (const [key, original] of originals) {
      const unanswered = state.server.unanswered.has(key);
      if (!unanswered && !state.waiting.has(key)) {
        originals.delete(key);
        continue;
      }
      const charge = unanswered ? pending : undefined;
      if (original.file) {
        if (charge) retained += original.file.dictionary.byteLength + original.file.manifestBytes;
        const named = charge ?? needed;
        for (const id of Object.values(original.file.shown.resources)) if (id) named.add(id);
      }
      if (original.removed) {
        if (this.keyRefs.has(key)) {
          if (original.file) originals.set(key, { ref: original.ref, file: original.file });
          else originals.delete(key);
        } else if (charge) {
          retained += original.removed.capture.byteLength;
          positions.add(original.removed.positions);
        }
      }
    }
    for (const order of positions) retained += manifestBytesOf([...order]);
    return retained;
  }
}

function nameOnPage(page: number, nm: string): string {
  return `${page}\u0000${nm}`;
}
