import {
  ANNOTATION_RESOURCE_ROLES,
  DEFAULT_BUNDLE_LIMITS,
  assertWithinLimit,
  EngineError,
  EngineErrorCode,
  annotationKey,
  changeEvents,
  decodeSyncKey,
  encodeSyncKey,
  isValidPageObjectNumber,
  localKeyAssignmentsOf,
  pageAnnotationOf,
  pageOfSyncKey,
  planLocalChange,
  planSyncApply,
  planSyncAnswer,
  type SyncAnswer,
  recordsOf,
  type Annotation,
  type AnnotationRef,
  type BundleLimits,
  type ChangeResult,
  type DocumentEvent,
  type PageRef,
  type PdfCoordinates,
  type ResourceId,
  type SyncApplyResult,
  type SyncAuthorContext,
  type SyncBase,
  type SyncKey,
  type SyncKeyAssignment,
  type SyncLocalContext,
  type SyncPlan,
  type SyncRecord,
  type SyncState,
} from '@embedpdf/engine-core/runtime';
import type { PdfRuntimeModule } from '@embedpdf/engine-runtime';

import { readPageKeys } from './internal/readPageKeys';
import { captureOriginal, captureRemovals, type SyncOriginal } from './internal/syncOriginal';
import { SyncRecordStore } from './internal/SyncRecordStore';
import {
  SyncSessionView,
  UNLIMITED,
  type SyncGone,
  type SyncKeyTable,
} from './internal/SyncSessionView';
import { writeSyncPlan, type SyncWritten } from './internal/writeSyncPlan';
import type { DocumentSession } from '../../document-session/DocumentSession';
import { sha256HexOf, sha256HexOfFile } from '../../runtime/digest';
import { throwIfAborted } from '../../shared/abort';
import { JournaledMap, MapJournal } from '../../shared/journaledMap';
import { AnnotationResourceCollector } from '../annotations/AnnotationExporter';
import { watchAnnotationWrites } from '../annotations/internal/identity/annotationWriteWatch';
import { resolveAnnotIndexRaw } from '../annotations/internal/identity/resolveAnnotIndexRaw';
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
  /** The base is hashed only if a listener will receive the records. */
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
    private readonly order: 'peer' | 'server',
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
    order: 'peer' | 'server' = 'peer',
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
    this.paused = false;
    this.pauseOnCommit = false;
    this.forget();
  }

  /** Let go of everything kept of the file: the keys, the revisions, what waits. */
  private forget(): void {
    this.journal.keep();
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

  // --- the job a write runs in

  /**
   * A write job opens its transaction: what the job changes in the table
   * from now on is noted, entry by entry, for a dropped one to take back.
   */
  beginJob(sendsNothing: boolean): void {
    this.stateBeforeJob = this.store.state;
    this.sendsNothing = sendsNothing;
    this.journal.begin();
    this.beginWrite();
  }

  /** Mark a structural write while it can still roll back. */
  requireNewBase(): void {
    this.pauseOnCommit = true;
    this.pending = null;
  }

  /** The job's transaction ended: kept, or dropped, which puts the table back as the job found it. */
  endJob(kept: boolean): void {
    if (this.pauseOnCommit && kept) {
      // Preserve ref/key lookups for local edits and undo. Never replay a
      // waiting annotation or its bytes into a different page or a redaction.
      this.paused = true;
      this.store = new SyncRecordStore(this.journal, this.order);
      this.bytes.clear();
    }
    this.gone.clear();
    this.pauseOnCommit = false;
    const before = this.stateBeforeJob;
    this.stateBeforeJob = null;
    this.sendsNothing = false;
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
    const plan = planLocalChange({
      state: this.store.state,
      change,
      opId,
      document: view,
    });
    const settled = this.carryOut(plan, view, signal);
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

  /** Reconcile an answer against the keys of the submission in this job's transaction. */
  answer(
    opId: string,
    keys: readonly SyncKey[],
    answer: SyncAnswer,
    signal: AbortSignal,
  ): SyncWritten[] {
    throwIfAborted(signal);
    const view = this.view(signal);
    const plan = planSyncAnswer({ state: this.store.state, document: view, opId, keys, answer });
    if (answer.resources) this.receiveResources(answer.resources, true, signal);
    return this.carryOut(plan, view, signal);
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
    this.receiveResources(resources, !!author, signal);
    const view = this.view(signal);
    const plan = planSyncApply({
      state: this.store.state,
      records,
      document: view,
      ...(limits ? { limits } : {}),
      ...(author ? { author } : {}),
    });
    const written = this.carryOut(plan, view, signal, limits);
    return { result: plan.result, written };
  }

  /**
   * Everything that differs from the file as opened: a record for each key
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

  private view(signal: AbortSignal): SyncSessionView {
    return new SyncSessionView(this.runtime, this.session, this.fonts, this, signal);
  }

  /** Make a plan's writes, then keep its state and the bytes its waiting records name. */
  private carryOut(
    plan: SyncPlan,
    view: SyncSessionView,
    signal: AbortSignal,
    limits = DEFAULT_BUNDLE_LIMITS,
  ): SyncWritten[] {
    const toValidate = plan.result.waiting;
    let written: SyncWritten[] = [];
    if (plan.writes.length > 0 || toValidate.length > 0) {
      written = writeSyncPlan({
        runtime: this.runtime,
        session: this.session,
        fonts: this.fonts,
        table: this,
        view,
        writes: plan.writes,
        server: plan.pending.server,
        toValidate,
        sessionOf: (key) => {
          const record = plan.accepted.has(key) ? plan.accepted.get(key) : this.store.get(key);
          return record?.rev.session || this.syncSession;
        },
        bytesOf: (id) => this.bytes.get(id) ?? view.resources.byId[id] ?? null,
        assign: (assignments) => this.assign(assignments),
        signal,
      });
    }
    this.store.commit(plan);
    this.keepWaitingBytes(view, limits);
    return written;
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
        for (const [id, bytes] of Object.entries(this.bytesOf([previous]))) {
          this.bytes.set(id as ResourceId, bytes);
        }
      }
      return;
    }
    if (!this.fileKeys.has(text)) return;
    const view = prior ?? this.view(signal);
    const original = captureOriginal(this.runtime, this.session, ref, view, text);
    originals.set(text, original);
    for (const id of Object.values(original.shown.resources)) {
      if (id) this.bytes.set(id, view.resources.byId[id]!);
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
      this.bytes.set(id as ResourceId, bytes);
    }
  }

  /** The bytes `records` name, each once, from the document or from what was kept. */
  private bytesOf(
    records: readonly SyncRecord[],
    view?: SyncSessionView,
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
        found[id] = this.bytes.get(id) === bytes ? bytes.slice(0) : bytes;
      }
    }
    return found;
  }

  /** The PDF holds visible resources. Retain bytes only for records held outside it. */
  private keepWaitingBytes(view: SyncSessionView, limits: BundleLimits): void {
    const named = new Set(this.store.waitingResources());
    const name = (record: SyncRecord) => {
      for (const id of Object.values(record.resources)) if (id) named.add(id);
    };
    const state = this.store.state;
    let retained = 0;
    if (state.server) {
      for (const record of state.server.keptAside.values()) name(record);
      for (const [key, original] of this.store.originals!) {
        const needed = state.server.unanswered.has(key);
        if (!needed && state.waiting.get(key)?.rev.n !== 0) {
          this.store.originals!.delete(key);
          continue;
        }
        retained += original.dictionary.byteLength;
        if (original.removed) {
          if (this.keyRefs.has(key))
            this.store.originals!.set(key, { ...original, removed: undefined });
          else retained += original.removed.capture.byteLength;
        }
        for (const id of Object.values(original.shown.resources)) if (id) named.add(id);
      }
    }
    assertWithinLimit('annotation', limits, 'resources', named.size);
    let total = state.waitingBytes;
    for (const id of named) {
      const bytes = this.bytes.get(id) ?? view.resources.byId[id];
      if (!bytes)
        throw new EngineError(EngineErrorCode.Unknown, `sync: missing retained resource ${id}`);
      assertWithinLimit('annotation', limits, 'resourceBytes', bytes.byteLength);
      total += bytes.byteLength;
      assertWithinLimit('annotation', limits, 'bundleBytes', total);
      this.bytes.set(id, bytes);
    }
    if (retained && total + retained > limits.bundleBytes) {
      throw new EngineError(EngineErrorCode.Conflict, 'sync: no room for an original annotation', {
        details: {
          reason: 'pending-full',
          limit: 'bundleBytes',
          max: limits.bundleBytes,
          used: total + retained,
        },
      });
    }
    for (const id of [...this.bytes.keys()]) if (!named.has(id)) this.bytes.delete(id);
  }
}

function nameOnPage(page: number, nm: string): string {
  return `${page}\u0000${nm}`;
}
