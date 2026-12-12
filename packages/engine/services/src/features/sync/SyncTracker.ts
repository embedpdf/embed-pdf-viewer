import {
  ANNOTATION_RESOURCE_ROLES,
  DEFAULT_BUNDLE_LIMITS,
  assertWithinLimit,
  EngineError,
  EngineErrorCode,
  FILE_REVISION,
  annotationKey,
  changeEvents,
  decodeSyncKey,
  emptySyncState,
  encodeSyncKey,
  generateUuidV7,
  isValidPageObjectNumber,
  keysOnlyChangeOf,
  pageAnnotationOf,
  pageOfSyncKey,
  planLocalChange,
  planSyncApply,
  recordsOf,
  type Annotation,
  type AnnotationRef,
  type BundleLimits,
  type ChangeResult,
  type DocumentEvent,
  type DocumentEventInit,
  type PageRef,
  type PdfCoordinates,
  type ResourceId,
  type SyncApplyResult,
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
  /**
   * The file the records belong to; `null` when no handler listened as the
   * write was asked for: its records reach no one, so nothing is hashed
   * for them.
   */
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

/**
 * Where the document's sync stood when the running write was asked for
 * (`WriteJobFields.syncNotStarted`, `syncSendsNothing`).
 */
export interface SyncJobAsk {
  /** No `onChange` handler and no `apply` yet: a write that needs no record keeps its keys only. */
  readonly notStarted: boolean;
  /** No `onChange` handler listened: what the write sends reaches no one, and carries no bytes. */
  readonly sendsNothing: boolean;
}

/** A write whose job says nothing of the sync: everything runs. */
const SYNC_STARTED_AND_HEARD: SyncJobAsk = Object.freeze({
  notStarted: false,
  sendsNothing: false,
});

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
 * - the sync state (`SyncState`): revisions, waiting records;
 * - what each local write sends: its records, worked out right after it
 *   ran, in its job;
 * - the bytes waiting records name, read before the annotation they belong
 *   to was removed: a record that shows again needs them.
 *
 * Every write of the document passes through here, also on a document
 * that never syncs. So until something uses the sync ({@link use}), a step
 * here that fails never fails the write: the sync is given up instead
 * ({@link contained}), and the document goes on as one that keeps none.
 */
export class SyncTracker implements SyncKeyTable {
  private state: SyncState = emptySyncState();
  /**
   * Whether the sync was used: a `doc.sync` call reached the document, or a
   * write that was asked for once its sync had started.
   */
  private used = false;
  /** A structural write needs a saved file before records can be exchanged again. */
  private paused = false;
  private pauseOnCommit = false;
  /** Why the sync was given up, once it was: every `doc.sync` call is refused with it. */
  private givenUp: EngineError | null = null;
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
  /** By ref string, the key an annotation has, or had when it was last in the document. */
  private readonly refKeys = new JournaledMap<string, SyncKey>(this.journal);
  /** By key string, the annotation the document shows under it. */
  private readonly keyRefs = new JournaledMap<string, AnnotationRef>(this.journal);
  /** By ref string, annotations that are gone, as they were when they went. */
  private readonly gone = new JournaledMap<string, SyncGone>(this.journal);
  /** By id, the bytes of resources a waiting record may need again. */
  private readonly bytes = new JournaledMap<ResourceId, ArrayBuffer>(this.journal);
  /** The names the engine minted during the write that runs, by page and name. */
  private readonly minted = new Set<string>();
  /** What the last local write sent, until its job takes it. */
  private pending: SyncLocalWrite | null = null;
  /** The state as the running job found it, put back if the job's transaction is dropped. */
  private stateBeforeJob: SyncState | null = null;
  /** Where the sync stood when the running write was asked for. */
  private ask: SyncJobAsk = SYNC_STARTED_AND_HEARD;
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
  ) {}

  /**
   * Keep the sync of `session`, which just opened and has not been written.
   * No key is read yet: each page's are read at their first need.
   */
  static keep(
    runtime: PdfRuntimeModule,
    session: DocumentSession,
    fonts: FontRegistrar | undefined,
    syncSession: string,
  ): void {
    const tracker = new SyncTracker(runtime, session, fonts, syncSession);
    trackers.set(session, tracker);
    watchAnnotationWrites(session, {
      minted: (page, nm) => tracker.contained(() => tracker.minted.add(nameOnPage(page, nm))),
      removing: (members) => tracker.contained(() => tracker.noteRemoving(members)),
      // With no sync to ask, no annotation was made again by one.
      shownAsAnother: (ref) => tracker.contained(() => tracker.shownAsAnother(ref)) ?? false,
    });
  }

  // --- a document that never syncs

  /**
   * A `doc.sync` call reached the document: from now on a step that fails
   * fails its job. Refused when the sync was given up before.
   */
  use(): void {
    if (this.givenUp) throw this.givenUp;
    this.used = true;
  }

  /**
   * Run a step every write of the document takes, and answer what it
   * answers. While nothing has used the sync, a step that fails gives the
   * sync up and answers `undefined`: the write goes on as on a document that
   * keeps no sync. Once the sync is used the failure is the write's own: a
   * write whose records can't be kept must not stand. A cancelled job stays
   * cancelled either way. After the sync was given up, no step runs.
   */
  private contained<T>(step: () => T, signal?: AbortSignal): T | undefined {
    if (this.givenUp) return undefined;
    try {
      return step();
    } catch (error) {
      if (this.used || signal?.aborted) throw error;
      this.giveUp(error);
      return undefined;
    }
  }

  /**
   * Give the sync up, for as long as the document is open: the table is
   * let go, since a write may now run without it and leave it wrong.
   */
  private giveUp(cause: unknown): void {
    const why = cause instanceof Error ? cause.message : String(cause);
    this.givenUp = new EngineError(
      EngineErrorCode.Unknown,
      `sync: this document's sync can't be used, a step failed before its first use: ${why}`,
      { cause, details: { reason: 'sync-unavailable' } },
    );
    this.writing = false;
    this.forget();
  }

  // --- a document that takes new bytes

  /**
   * The document took new bytes (a signature completed): its sync starts
   * over, as that of a document just opened on them. The keys, the
   * revisions and the waiting records here were of the file before, which
   * a copy opened on the new bytes never sees: with them, the two would
   * name one annotation by two keys, and order its records differently.
   * Each page's keys are read again at their first need, and the saved
   * layer is part of the new bytes. Whether the sync was used stays.
   */
  startOver(): void {
    if (this.givenUp) return;
    this.paused = false;
    this.pauseOnCommit = false;
    this.forget();
  }

  /** Let go of everything kept of the file: the keys, the revisions, what waits. */
  private forget(): void {
    this.journal.keep();
    this.state = emptySyncState();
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
   * once, at its first need: a sync job, or a write a handler gets. A
   * document that never syncs never hashes its layer. A layer file is read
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
   * A write job is about to run: read the keys of the pages it can change
   * (`pagesOf`) not read yet, or of every page (`'every'`), while each is
   * still as the file was opened. Until {@link writeEnded}, no other page
   * is read: the write may change it first, so a lookup on a page not read
   * yet fails instead. `ask` is where the sync stood when the write was
   * asked for.
   *
   * After the sync was given up, a write whose records a handler waits for
   * is refused: its records can't be made. Any other write runs.
   */
  beforeWrite(
    pagesOf: () => readonly PageRef[] | 'every',
    ask: SyncJobAsk,
    signal: AbortSignal,
  ): void {
    if (!ask.notStarted) this.used = true;
    if (this.givenUp) {
      if (!ask.notStarted && !ask.sendsNothing) throw this.givenUp;
      return;
    }
    this.contained(() => {
      this.readKeysOf(pagesOf(), signal);
      this.writing = true;
    }, signal);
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
    return this.keyOfRef(ref);
  }

  /** The annotation the document shows under `key`; `null` when it shows none. */
  refOf(key: SyncKey, signal: AbortSignal): AnnotationRef | null {
    throwIfAborted(signal);
    const ref = this.refOfKey(encodeSyncKey(key));
    return ref && this.holds(ref) ? ref : null;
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
   * `ask` is where the sync stood when the write was asked for.
   */
  beginJob(ask: SyncJobAsk): void {
    if (this.givenUp) return;
    this.stateBeforeJob = this.state;
    this.ask = ask;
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
    if (this.givenUp) return;
    if (this.pauseOnCommit && kept) {
      // Preserve ref/key lookups for local edits and undo. Never replay a
      // waiting annotation or its bytes into a different page or a redaction.
      this.paused = true;
      this.state = emptySyncState();
      this.bytes.clear();
      this.gone.clear();
    }
    this.pauseOnCommit = false;
    const before = this.stateBeforeJob;
    this.stateBeforeJob = null;
    this.ask = SYNC_STARTED_AND_HEARD;
    this.pending = null;
    if (kept || !before) {
      this.journal.keep();
      return;
    }
    this.journal.takeBack();
    this.state = before;
  }

  // --- local writes

  /** A write is about to run: what the last one minted is forgotten. */
  beginWrite(): void {
    this.minted.clear();
    this.pending = null;
  }

  /**
   * A local write ran, in its job's transaction: its records, the state
   * after it, and the writes that bring the document in line with what
   * stands, made now. `items` are the write's change items, in any space:
   * only their refs are read; each annotation is read again from the
   * document.
   *
   * Before the sync starts, a write that needs no record keeps its keys and
   * revisions only ({@link noteKeysOnly}).
   */
  noteChange(opId: string, items: readonly unknown[], signal: AbortSignal): void {
    this.contained(() => this.noteLocalChange(opId, items, signal), signal);
  }

  private noteLocalChange(opId: string, items: readonly unknown[], signal: AbortSignal): void {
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
    const localOnly = this.paused || this.pauseOnCommit;
    if (localOnly && !events.some((event) => event.type.startsWith('annotations.'))) return;
    // While bytes of removed annotations are kept, the records' path runs:
    // it lets go of those no waiting record names.
    if (!localOnly && this.ask.notStarted && this.bytes.size === 0 && this.noteKeysOnly(events))
      return;
    const view = this.view(signal);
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
      keyOf: (ref) => this.keyOfRef(ref),
      engineMintedName: (ref) => {
        const nm = current(ref)?.nm;
        return !!nm && this.minted.has(nameOnPage(ref.page.objectNumber, nm));
      },
      mintName: () => generateUuidV7(),
      annotationOf: current,
      resourcesOf: (annotation) => (localOnly ? {} : view.resourcesOf(annotation)),
    };
    const change = recordsOf(read, this.state, context);
    this.assign(change.keys);
    if (localOnly) return;
    const plan = planLocalChange({
      state: this.state,
      change,
      opId,
      answered: false,
      document: view,
    });
    const settled = this.carryOut(plan, view, signal);
    if (change.records.length === 0 && settled.length === 0) return;
    this.pending = {
      opId,
      base: this.ask.sendsNothing ? null : this.base(),
      records: [...change.records],
      // No one gets them: no bytes to read.
      resources: this.ask.sendsNothing ? {} : this.bytesOf(change.records, view),
      settled,
    };
  }

  /**
   * Keep what `events` leave from their keys alone, when they need no
   * record (`keysOnlyChangeOf`): the key of each annotation made, a revision
   * for each one written. Nothing is read from the document: each
   * annotation is as its last event in the write has it. Nothing is sent.
   * Whether they did.
   */
  private noteKeysOnly(events: readonly DocumentEventInit[]): boolean {
    const last = new Map<string, Annotation>();
    for (const event of events) {
      if (event.type === 'annotations.created' || event.type === 'annotations.updated') {
        last.set(annotationKey(event.annotation.ref), event.annotation);
      }
    }
    const asLeft = events.map((event) =>
      event.type === 'annotations.created' || event.type === 'annotations.updated'
        ? { ...event, annotation: last.get(annotationKey(event.annotation.ref))! }
        : event,
    ) as unknown as DocumentEvent[];
    const change = keysOnlyChangeOf(asLeft, this.state, {
      session: this.syncSession,
      keyOf: (ref) => this.keyOfRef(ref),
      engineMintedName: (ref) => {
        const nm = last.get(annotationKey(ref))?.nm;
        return !!nm && this.minted.has(nameOnPage(ref.page.objectNumber, nm));
      },
      mintName: () => generateUuidV7(),
    });
    if (!change) return false;
    this.assign(change.keys);
    this.state = change.state;
    return true;
  }

  /** What the last local write sent, once: `null` when it sent nothing. */
  takeLocalWrite(): SyncLocalWrite | null {
    const pending = this.pending;
    this.pending = null;
    return pending;
  }

  // --- records from elsewhere

  /** Apply records written elsewhere, trusted, in the job's transaction. */
  apply(
    records: readonly SyncRecord[],
    resources: Readonly<Record<ResourceId, ArrayBuffer>>,
    limits: BundleLimits | undefined,
    signal: AbortSignal,
  ): SyncApplied {
    this.pending = null;
    for (const [id, bytes] of Object.entries(resources)) this.bytes.set(id as ResourceId, bytes);
    const view = this.view(signal);
    const plan = planSyncApply({
      state: this.state,
      records,
      document: view,
      ...(limits ? { limits } : {}),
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
    const view = this.view(signal);
    const records: SyncRecord[] = [];
    for (const [text, entry] of this.state.keys) {
      if (entry.rev.n === FILE_REVISION.n) continue;
      const key = decodeSyncKey(text)!;
      const waiting = this.state.waiting.get(text);
      if (waiting) {
        records.push(waiting);
        continue;
      }
      if (entry.deleted) {
        records.push({
          type: 'annotation',
          key,
          rev: entry.rev,
          data: null,
          ...(entry.owner ? { owner: entry.owner } : {}),
          resources: {},
        });
        continue;
      }
      const shown = view.shownOf(text);
      if (shown) records.push({ type: 'annotation', key, rev: entry.rev, ...shown });
    }
    return { records, resources: this.bytesOf(records, view) };
  }

  // --- what both do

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
    let written: SyncWritten[] = [];
    if (plan.writes.length > 0) {
      written = writeSyncPlan({
        runtime: this.runtime,
        session: this.session,
        fonts: this.fonts,
        table: this,
        view,
        writes: plan.writes,
        state: plan.state,
        bytesOf: (id) => this.bytes.get(id) ?? view.resources.byId[id] ?? null,
        assign: (assignments) => this.assign(assignments),
        fallbackSession: this.syncSession,
        signal,
      });
    }
    this.state = plan.state;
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
        this.refKeys.set(refText, key);
        this.keyRefs.set(keyText, ref);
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

  /** A delete is about to remove `members`: keep each as it is, with the bytes beside it. */
  private noteRemoving(members: readonly Annotation<PdfCoordinates>[]): void {
    if (this.paused) return;
    const boxOf = visibleBoxReader(this.runtime, this.session);
    let collector: AnnotationResourceCollector | null = null;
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
    view: SyncSessionView,
  ): Record<ResourceId, ArrayBuffer> {
    const found: Record<ResourceId, ArrayBuffer> = {};
    for (const record of records) {
      for (const id of Object.values(record.resources)) {
        if (!id || id in found) continue;
        const bytes = view.resources.byId[id] ?? this.bytes.get(id);
        if (!bytes) {
          throw new EngineError(
            EngineErrorCode.Unknown,
            `sync: the bytes of resource ${id} are not known`,
          );
        }
        // The worker transfers the outgoing buffer. Retained bytes belong
        // to the document until the last waiting record releases them.
        found[id] = this.bytes.get(id) === bytes ? bytes.slice(0) : bytes;
      }
    }
    return found;
  }

  /** Keep the bytes of what waits, read now if the document still has them, and forget the rest. */
  private keepWaitingBytes(view: SyncSessionView, limits: BundleLimits): void {
    const named = new Set<ResourceId>();
    const name = (record: SyncRecord) => {
      for (const id of Object.values(record.resources)) if (id) named.add(id);
    };
    for (const record of this.state.waiting.values()) name(record);
    for (const held of this.state.unconfirmed.values()) for (const { record } of held) name(record);
    for (const record of this.state.keptAside.values()) name(record);
    assertWithinLimit('annotation', limits, 'resources', named.size);
    let total = this.state.waitingBytes;
    for (const id of named) {
      const bytes = this.bytes.get(id) ?? view.resources.byId[id];
      if (!bytes)
        throw new EngineError(EngineErrorCode.Unknown, `sync: missing waiting resource ${id}`);
      assertWithinLimit('annotation', limits, 'resourceBytes', bytes.byteLength);
      total += bytes.byteLength;
      assertWithinLimit('annotation', limits, 'bundleBytes', total);
      this.bytes.set(id, bytes);
    }
    for (const id of [...this.bytes.keys()]) if (!named.has(id)) this.bytes.delete(id);
  }
}

function nameOnPage(page: number, nm: string): string {
  return `${page}\u0000${nm}`;
}
