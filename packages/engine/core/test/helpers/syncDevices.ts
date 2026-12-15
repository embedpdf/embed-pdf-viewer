/**
 * Devices that sync one file through the sync code, each with a small
 * stand-in for an engine document: its annotations by ref, its table of
 * keys, the file it opened, and the writes a plan asks of it. Local edits
 * give the events an engine publishes. A network carries the records
 * between the devices, with or without a server that sets `n` and answers,
 * and checks that every device ends the same.
 */
import { isDeepStrictEqual } from 'node:util';

import { semanticEqual } from '../../src/annotation/appearance';
import type { Annotation } from '../../src/annotation/kinds';
import { deletedWith } from '../../src/annotation/relationships';
import type { DocumentEvent } from '../../src/events/DocumentEvent';
import { annotationKey } from '../../src/identity/annotationKey';
import type { AnnotationRef } from '../../src/identity/AnnotationRef';
import { pageRefsEqual, toPageRef, type PageRef } from '../../src/identity/PageRef';
import { planSyncAnswer } from '../../src/sync/answer';
import { decodeSyncKey, encodeSyncKey, pageOfSyncKey } from '../../src/sync/key';
import { planLocalChange } from '../../src/sync/local';
import {
  commitSyncPlan,
  planSyncApply,
  type SyncPlan,
  type SyncTables,
  type SyncWrite,
} from '../../src/sync/plan';
import { syncLinksOf } from '../../src/sync/recordChecks';
import { recordsOf, syncAnnotationOf, type SyncLocalContext } from '../../src/sync/records';
import { compareSyncRevisions, FILE_REVISION } from '../../src/sync/revision';
import type { SyncAuthorContext } from '../../src/sync/rights';
import {
  emptySyncState,
  type SyncDocumentView,
  type SyncShown,
  type SyncState,
} from '../../src/sync/state';
import type {
  SyncAnnotation,
  SyncAnswerRows,
  SyncApplyResult,
  SyncKey,
  SyncOwner,
  SyncRecord,
  SyncRevision,
} from '../../src/sync/types';
import type { BundleLimits } from '../../src/transfer/bundleLimits';

/** A seeded source of numbers, so a failing run can be run again. */
export class Random {
  private value: number;

  constructor(readonly seed: number) {
    this.value = seed >>> 0;
  }

  /** A number in [0, 1). */
  next(): number {
    // mulberry32
    this.value = (this.value + 0x6d2b79f5) >>> 0;
    let mixed = this.value;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  }

  int(below: number): number {
    return Math.floor(this.next() * below);
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    return items[this.int(items.length)]!;
  }
}

/** Run `body` for `seed`, naming the seed in any failure. */
export function withSeed(seed: number, body: (random: Random) => void): void {
  try {
    body(new Random(seed));
  } catch (error) {
    if (error instanceof Error) error.message = `seed ${seed}: ${error.message}`;
    throw error;
  }
}

export const PAGE_A = toPageRef(3);
export const PAGE_B = toPageRef(7);

/** An annotation as the stand-in document holds it: as a read returns it, linked by refs. */
export interface SimAnnotation {
  subtype: string;
  ref: AnnotationRef;
  page: PageRef;
  nm: string | null;
  reply: { to: AnnotationRef; type: 'reply' | 'group' } | null;
  popup: AnnotationRef | null;
  parent?: AnnotationRef | null;
  open?: boolean;
  [field: string]: unknown;
}

const objectRef = (page: PageRef, objectNumber: number): AnnotationRef => ({
  kind: 'objectNumber',
  page,
  objectNumber,
});
const rectAt = (offset: number) => ({ x: offset, y: offset, width: 20, height: 10 });
const sameRef = (left: AnnotationRef | null | undefined, right: AnnotationRef | null | undefined) =>
  !!left && !!right && annotationKey(left) === annotationKey(right);
const asAnnotation = (annotation: SimAnnotation) => annotation as unknown as Annotation;
const clone = <T>(value: T): T => structuredClone(value);

/** An annotation's attribution when nobody is named in it, as a read returns it. */
const NO_ATTRIBUTION = {
  author: null,
  userId: null,
  createdBy: null,
  modifiedBy: null,
  groupId: null,
  importedBy: null,
};

/**
 * The file every device opens: a note with its popup and a reply, a
 * square and a popup without a name, two annotations that share a name, a
 * named square on another page, and an inline note with no object number.
 */
export function fileAnnotations(): SimAnnotation[] {
  const note = objectRef(PAGE_A, 10);
  const notePopup = objectRef(PAGE_A, 11);
  const base = { reply: null, popup: null, contents: 'from the file', ...NO_ATTRIBUTION };
  return [
    {
      ...base,
      subtype: 'text',
      ref: note,
      page: PAGE_A,
      nm: 'file-note',
      popup: notePopup,
      open: false,
      rect: rectAt(10),
    },
    {
      ...base,
      subtype: 'popup',
      ref: notePopup,
      page: PAGE_A,
      nm: null,
      parent: note,
      open: false,
      rect: rectAt(11),
    },
    {
      ...base,
      subtype: 'square',
      ref: objectRef(PAGE_A, 12),
      page: PAGE_A,
      nm: null,
      rect: rectAt(12),
    },
    {
      ...base,
      subtype: 'text',
      ref: objectRef(PAGE_A, 13),
      page: PAGE_A,
      nm: 'file-reply',
      reply: { to: note, type: 'reply' },
      open: false,
      rect: rectAt(13),
    },
    {
      ...base,
      subtype: 'square',
      ref: objectRef(PAGE_A, 14),
      page: PAGE_A,
      nm: 'shared',
      rect: rectAt(14),
    },
    {
      ...base,
      subtype: 'circle',
      ref: objectRef(PAGE_A, 15),
      page: PAGE_A,
      nm: 'shared',
      rect: rectAt(15),
    },
    {
      ...base,
      subtype: 'square',
      ref: objectRef(PAGE_B, 20),
      page: PAGE_B,
      nm: 'file-square',
      rect: rectAt(20),
    },
    {
      ...base,
      subtype: 'text',
      ref: { kind: 'baseIndex', page: PAGE_B, baseIndex: 0 },
      page: PAGE_B,
      nm: null,
      open: false,
      rect: rectAt(21),
    },
  ];
}

/** The file as opened: its annotations, the key each has, and each as a record carries it. */
export class SimFile {
  readonly annotations: readonly SimAnnotation[];
  /** By ref string, the key string. */
  readonly keys = new Map<string, string>();
  /** By key string. */
  readonly shown = new Map<string, SyncShown>();

  constructor(annotations: readonly SimAnnotation[] = fileAnnotations()) {
    this.annotations = annotations;
    for (const annotation of annotations) {
      const sharesName =
        annotation.nm === null ||
        annotations.some(
          (other) =>
            other !== annotation &&
            pageRefsEqual(other.page, annotation.page) &&
            other.nm === annotation.nm,
        );
      const key: SyncKey = sharesName
        ? { kind: 'base', ref: annotation.ref }
        : { kind: 'named', page: annotation.page, name: annotation.nm! };
      this.keys.set(annotationKey(annotation.ref), encodeSyncKey(key));
    }
    const byRef = new Map(
      annotations.map((annotation) => [annotationKey(annotation.ref), annotation]),
    );
    for (const annotation of annotations) {
      const data = syncAnnotationOf(
        asAnnotation(annotation),
        (ref) => decodeSyncKey(this.keys.get(annotationKey(ref)) ?? ''),
        (ref) => {
          const found = byRef.get(annotationKey(ref));
          return found ? asAnnotation(found) : null;
        },
      );
      this.shown.set(this.keys.get(annotationKey(annotation.ref))!, { data, resources: {} });
    }
  }

  keyOf(annotation: SimAnnotation): string {
    return this.keys.get(annotationKey(annotation.ref))!;
  }

  /** The file's state of `key` as a record. */
  recordOf(key: string): SyncRecord | null {
    const shown = this.shown.get(key);
    return shown
      ? { type: 'annotation', key: decodeSyncKey(key)!, rev: FILE_REVISION, ...shown }
      : null;
  }
}

/**
 * A step a device can undo and redo: a delete, with what it took as it
 * was and each annotation a popup it took showed, as the delete left it;
 * or an update, with the fields it wrote as they were and as it wrote them.
 */
type SimStep =
  | {
      readonly kind: 'delete';
      readonly key: string;
      readonly members: SimAnnotation[];
      readonly parents: SimAnnotation[];
    }
  | {
      readonly kind: 'update';
      readonly key: string;
      readonly linkedNote?: { ref: AnnotationRef; before: unknown; after: unknown };
      readonly before: Record<string, unknown>;
      readonly after: Record<string, unknown>;
    };

/** What a device's own edit sends. */
export interface SimChange {
  readonly opId: string;
  readonly records: readonly SyncRecord[];
}

export function deviceTables(): SyncTables {
  return {
    records: new Map(),
    waiting: new Map(),
    waitingByLink: new Map(),
    unconfirmed: new Map(),
    unresolved: new Map(),
    waitingUsage: new Map(),
    waitingReferences: new Map(),
  };
}

/** One device: a document, the sync state beside it, and the edits a person makes in it. */
export class SimDevice {
  readonly annotations = new Map<string, SimAnnotation>();
  /** By ref string, the key the annotation has, or had when it was last in the document. */
  private readonly refKeys = new Map<string, string>();
  /** By key string, the ref of the annotation the document shows under it. */
  private readonly keyRefs = new Map<string, AnnotationRef>();
  /** Annotations that are gone, as they were when last in the document. */
  private readonly lastKnown = new Map<string, SimAnnotation>();
  private readonly undoStack: SimStep[] = [];
  private readonly redoStack: SimStep[] = [];
  /** By key string, the revision of the last record an undo or a redo of this device sent. */
  private readonly ownUndoRevisions = new Map<string, SyncRevision>();
  /** By ref string, the annotations made with a `/NM` this device minted, as the engine mints one. */
  private readonly mintedNames = new Set<string>();
  private readonly tables = deviceTables();
  state: SyncState;
  /** The keys of each change a server hasn't answered. */
  readonly unansweredOps = new Map<string, SyncKey[]>();
  /** What each apply, answer or edit planned, newest last. */
  readonly plans: SyncPlan[] = [];
  private nextObjectNumber = 1000;
  private minted = 0;
  private edits = 0;
  private ticks = 0;

  constructor(
    readonly session: string,
    readonly file: SimFile,
    readonly answered: boolean,
    readonly author?: SyncAuthorContext,
    /** The start of every name this device mints. */
    readonly prefix = `${session}-`,
  ) {
    this.state = emptySyncState(answered ? 'server' : 'client');
    this.context = {
      session,
      keyOf: (ref) => this.keyOfRef(ref),
      engineMintedName: (ref) => this.mintedNames.has(annotationKey(ref)),
      mintName: () => this.mintName(),
      annotationOf: (ref) => {
        const found =
          this.annotations.get(annotationKey(ref)) ?? this.lastKnown.get(annotationKey(ref));
        return found ? asAnnotation(found) : null;
      },
      resourcesOf: () => ({}),
    };
    for (const annotation of file.annotations) {
      const copy = clone(annotation);
      const key = file.keyOf(annotation);
      this.annotations.set(annotationKey(copy.ref), copy);
      this.refKeys.set(annotationKey(copy.ref), key);
      this.keyRefs.set(key, copy.ref);
    }
  }

  // --- the document as the sync code reads it

  readonly view: SyncDocumentView = {
    shownOf: (key) => {
      const annotation = this.annotationAt(key);
      return annotation ? this.shownOfAnnotation(annotation) : null;
    },
    linkedTo: (key) => {
      const ref = this.keyRefs.get(key);
      if (!ref) return [];
      return [...this.annotations.values()]
        .filter(
          (annotation) => sameRef(annotation.reply?.to, ref) || sameRef(annotation.parent, ref),
        )
        .map((annotation) => this.refKeys.get(annotationKey(annotation.ref)))
        .filter((linked): linked is string => linked !== undefined);
    },
    cameWithFile: (key) => this.file.shown.has(key),
    fileOf: (key) => this.file.shown.get(key) ?? null,
  };

  private readonly context: SyncLocalContext;

  annotationAt(key: string): SimAnnotation | null {
    const ref = this.keyRefs.get(key);
    return ref ? (this.annotations.get(annotationKey(ref)) ?? null) : null;
  }

  keyOf(annotation: SimAnnotation): string {
    return this.refKeys.get(annotationKey(annotation.ref))!;
  }

  /** The keys the document shows, sorted. */
  shownKeys(): string[] {
    return [...this.keyRefs.keys()].sort();
  }

  private keyOfRef(ref: AnnotationRef): SyncKey | null {
    const key = this.refKeys.get(annotationKey(ref));
    return key ? decodeSyncKey(key) : null;
  }

  private shownOfAnnotation(annotation: SimAnnotation): SyncShown {
    return {
      data: syncAnnotationOf(
        asAnnotation(annotation),
        (ref) => this.keyOfRef(ref),
        this.context.annotationOf,
      ),
      resources: {},
    };
  }

  private mintName(): string {
    this.minted += 1;
    return `${this.prefix}${this.minted}`;
  }

  /** Whether another annotation on `page` has the `/NM` `nm`: the engine refuses it to a local write. */
  private nameTaken(page: PageRef, nm: string, except?: SimAnnotation): boolean {
    return [...this.annotations.values()].some(
      (annotation) =>
        annotation !== except && annotation.nm === nm && pageRefsEqual(annotation.page, page),
    );
  }

  private newRef(page: PageRef): AnnotationRef {
    this.nextObjectNumber += 1;
    return objectRef(page, this.nextObjectNumber);
  }

  // --- records from elsewhere

  /** Apply records another device sent, checked as `author`'s writes when one is given. */
  receive(
    records: readonly SyncRecord[],
    author?: SyncAuthorContext,
    limits?: BundleLimits,
  ): SyncApplyResult {
    const plan = planSyncApply({
      state: this.state,
      records,
      document: this.view,
      ...(author ? { author } : {}),
      ...(limits ? { limits } : {}),
    });
    this.carryOut(plan);
    return plan.result;
  }

  /** Take a server's answer to one of this device's changes. */
  answer(opId: string, answer: SyncAnswerRows): SyncApplyResult {
    const keys = this.unansweredOps.get(opId);
    if (!keys)
      throw new Error(`${this.session}: an answer to ${opId}, which isn't waiting for one`);
    this.unansweredOps.delete(opId);
    const plan = planSyncAnswer({
      state: this.state,
      submissionId: opId,
      keys,
      answer,
      document: this.view,
    });
    this.carryOut(plan);
    return plan.result;
  }

  private carryOut(plan: SyncPlan): void {
    for (const write of plan.writes) {
      if (write.type === 'remove') this.removeFor(write);
      else this.writeRecord(write.record, write.type);
    }
    this.state = commitSyncPlan(this.tables, plan);
    this.plans.push(plan);
    this.checkDocument();
  }

  /** A plan's `remove`: the annotation and what the engine deletes with it, which must be its members. */
  private removeFor(write: Extract<SyncWrite, { type: 'remove' }>): void {
    const key = encodeSyncKey(write.key);
    const ref = this.keyRefs.get(key);
    if (!ref)
      throw new Error(`${this.session}: a remove of ${key}, which the document doesn't show`);
    const closure = deletedWith([...this.annotations.values()].map(asAnnotation), ref).map(
      (annotation) => this.annotations.get(annotationKey(annotation.ref))!,
    );
    const expected = closure.map((annotation) => this.keyOf(annotation)).sort();
    const members = write.members.map(encodeSyncKey);
    if (members[0] !== key || [...members].sort().join('|') !== expected.join('|')) {
      throw new Error(
        `${this.session}: remove of ${key} names ${members.join(', ')}; the engine deletes ${expected.join(', ')}`,
      );
    }
    for (const annotation of closure) this.take(annotation);
  }

  /** A plan's `create`, `update` or `revert`: the record's state under its key. */
  private writeRecord(record: SyncRecord, type: 'create' | 'update' | 'revert'): void {
    const key = encodeSyncKey(record.key);
    const data = record.data!;
    const shownRef = this.keyRefs.get(key);
    if (type === 'create' && shownRef)
      throw new Error(`${this.session}: a create of ${key}, which is shown`);
    if (type === 'update' && !shownRef)
      throw new Error(`${this.session}: an update of ${key}, which isn't shown`);
    const existing = shownRef ? this.annotations.get(annotationKey(shownRef))! : null;
    const ref = shownRef ?? this.newRef(pageOfSyncKey(record.key));
    const linkOf = (to: SyncKey): AnnotationRef => {
      const target = this.keyRefs.get(encodeSyncKey(to));
      if (!target)
        throw new Error(`${this.session}: ${key} links to ${encodeSyncKey(to)}, which isn't shown`);
      return target;
    };
    const {
      reply,
      parent: _parent,
      ...fields
    } = data as SyncAnnotation & { parent?: SyncKey | null };
    const annotation: SimAnnotation = {
      ...(clone(fields) as unknown as Pick<SimAnnotation, 'subtype' | 'page' | 'nm'>),
      ref,
      reply: reply ? { to: linkOf(reply.to), type: reply.type } : null,
      popup: existing?.popup ?? null,
    };
    if (existing?.subtype === 'popup' && existing.parent) this.leaveSlot(existing);
    if (data.subtype === 'popup') {
      const parentRef = linkOf(data.parent!);
      const parent = this.annotations.get(annotationKey(parentRef))!;
      if (parent.popup && !sameRef(parent.popup, ref)) {
        throw new Error(
          `${this.session}: ${key} would be a second popup of ${encodeSyncKey(data.parent!)}`,
        );
      }
      annotation.parent = parentRef;
      parent.popup = ref;
      if (parent.subtype === 'text') annotation.open = parent.open;
    }
    if (annotation.subtype === 'text' && annotation.popup) {
      const popup = this.annotations.get(annotationKey(annotation.popup));
      if (popup) popup.open = annotation.open;
    }
    this.annotations.set(annotationKey(ref), annotation);
    this.keyRefs.set(key, ref);
    this.refKeys.set(annotationKey(ref), key);
  }

  /** Take one annotation out of the document. */
  private take(annotation: SimAnnotation): void {
    this.lastKnown.set(annotationKey(annotation.ref), clone(annotation));
    this.annotations.delete(annotationKey(annotation.ref));
    const key = this.refKeys.get(annotationKey(annotation.ref));
    if (key && sameRef(this.keyRefs.get(key), annotation.ref)) this.keyRefs.delete(key);
    if (annotation.subtype === 'popup') this.leaveSlot(annotation);
  }

  /** A popup no longer shows its parent: the parent's popup slot is free. */
  private leaveSlot(popup: SimAnnotation): void {
    const parent = popup.parent ? this.annotations.get(annotationKey(popup.parent)) : undefined;
    if (parent && sameRef(parent.popup, popup.ref)) parent.popup = null;
  }

  /** What an engine keeps true: links reach shown annotations, one popup each, a note's open shared. */
  private checkDocument(): void {
    let waiting = this.state.waiting.size;
    for (const held of this.state.unconfirmed.values()) waiting += held.length;
    if (waiting !== this.state.waitingCount)
      throw new Error(`${this.session}: wrong waiting count`);
    for (const [link, keys] of this.state.waitingByLink) {
      for (const key of keys) {
        const waiting = this.state.waiting.get(key);
        if (!waiting?.data || !syncLinksOf(waiting.data).includes(link)) {
          throw new Error(`${this.session}: stale waiting link from ${key} to ${link}`);
        }
      }
    }
    for (const [key, record] of this.state.waiting) {
      if (record !== this.state.records.get(key) || !record.data || this.annotationAt(key)) {
        throw new Error(`${this.session}: inconsistent waiting record for ${key}`);
      }
      for (const link of syncLinksOf(record.data)) {
        if (!this.state.waitingByLink.get(link)?.has(key)) {
          throw new Error(`${this.session}: missing waiting link from ${key} to ${link}`);
        }
      }
    }
    for (const [key, record] of this.state.records) {
      if (this.state.waiting.has(key)) continue;
      const shown = this.view.shownOf(key);
      if (!record.data ? shown !== null : !shown || !semanticEqual(record.data, shown.data)) {
        throw new Error(`${this.session}: stored record differs from the document for ${key}`);
      }
    }
    for (const annotation of this.annotations.values()) {
      const key = this.refKeys.get(annotationKey(annotation.ref));
      if (!key || !sameRef(this.keyRefs.get(key), annotation.ref)) {
        throw new Error(
          `${this.session}: an annotation without its key: ${annotationKey(annotation.ref)}`,
        );
      }
      for (const link of [annotation.reply?.to, annotation.parent]) {
        if (link && !this.annotations.has(annotationKey(link))) {
          throw new Error(
            `${this.session}: ${key} links to ${annotationKey(link)}, which isn't there`,
          );
        }
      }
      if (annotation.subtype === 'popup' && annotation.parent) {
        const parent = this.annotations.get(annotationKey(annotation.parent));
        if (parent && !sameRef(parent.popup, annotation.ref)) {
          throw new Error(`${this.session}: ${key} is not its parent's popup`);
        }
        if (parent?.subtype === 'text' && parent.open !== annotation.open) {
          throw new Error(`${this.session}: ${key} and its note disagree on open`);
        }
      }
    }
  }

  // --- local edits; each returns what it sends, or null when it can't be made

  private commit(events: DocumentEvent[]): SimChange {
    this.edits += 1;
    const opId = `${this.session}-op${this.edits}`;
    const change = recordsOf(events, this.state, this.context);
    for (const { ref, key } of change.keys) {
      const refString = annotationKey(ref);
      const previous = this.refKeys.get(refString);
      if (previous && sameRef(this.keyRefs.get(previous), ref)) this.keyRefs.delete(previous);
      if (!key) continue;
      this.refKeys.set(refString, encodeSyncKey(key));
      if (this.annotations.has(refString)) this.keyRefs.set(encodeSyncKey(key), ref);
    }
    const plan = planLocalChange({
      state: this.state,
      change,
      submissionId: opId,
      document: this.view,
    });
    if (this.answered && change.records.length > 0) {
      this.unansweredOps.set(
        opId,
        change.records.map((record) => record.key),
      );
    }
    this.carryOut(plan);
    return { opId, records: change.records };
  }

  private attribution(): Record<string, unknown> {
    const identity = this.author?.author.identity;
    if (!identity) return NO_ATTRIBUTION;
    return {
      author: identity.displayName ?? null,
      userId: identity.userId ?? null,
      createdBy: identity.userId ?? null,
      modifiedBy: identity.userId ?? null,
      groupId: identity.groupId ?? null,
      importedBy: null,
    };
  }

  /** The user id this device writes as; `undefined` for none. */
  private get userId(): string | undefined {
    return this.author?.author.identity.userId;
  }

  /** A date later than the last this device wrote. */
  private now(): string {
    this.ticks += 1;
    return new Date(Date.UTC(2026, 11, 6) + this.ticks * 1000).toISOString();
  }

  private event(type: string, page: PageRef, fields: Record<string, unknown>): DocumentEvent {
    return {
      type,
      page,
      origin: { kind: 'local', sessionId: this.session, subject: null, at: '2026-12-06T00:00:00Z' },
      ...fields,
    } as unknown as DocumentEvent;
  }

  /**
   * A new annotation; `replyTo` makes it a reply, `popupOf` a popup. Its
   * `/NM` is `nm` when given, else one the engine mints unless `named` is
   * false. Not made under a `/NM` another annotation on its page has.
   */
  create(spec: {
    subtype?: string;
    page?: PageRef;
    named?: boolean;
    nm?: string;
    replyTo?: string;
    popupOf?: string;
  }): SimChange | null {
    const replyTo = spec.replyTo ? this.annotationAt(spec.replyTo) : null;
    const parent = spec.popupOf ? this.annotationAt(spec.popupOf) : null;
    if ((spec.replyTo && !replyTo) || (spec.popupOf && (!parent || parent.popup))) return null;
    const page = replyTo?.page ?? parent?.page ?? spec.page ?? PAGE_A;
    if (spec.nm !== undefined && this.nameTaken(page, spec.nm)) return null;
    const subtype = parent ? 'popup' : replyTo ? 'text' : (spec.subtype ?? 'square');
    const ref = this.newRef(page);
    const minted = spec.nm === undefined && spec.named !== false;
    if (minted) this.mintedNames.add(annotationKey(ref));
    const annotation: SimAnnotation = {
      subtype,
      ref,
      page,
      nm: spec.nm ?? (minted ? this.mintName() : null),
      reply: replyTo ? { to: replyTo.ref, type: 'reply' } : null,
      popup: null,
      rect: rectAt(ref.kind === 'objectNumber' ? ref.objectNumber : 0),
      contents: `${this.session} made it`,
      ...(subtype === 'text' || subtype === 'popup' ? { open: false } : {}),
      ...this.attribution(),
      modifiedAt: this.now(),
    };
    if (parent) {
      annotation.parent = parent.ref;
      parent.popup = ref;
      if (parent.subtype === 'text') annotation.open = parent.open;
    }
    this.annotations.set(annotationKey(ref), annotation);
    this.redoStack.length = 0;
    return this.commit([
      this.event('annotations.created', page, {
        annotation: asAnnotation(clone(annotation)),
        meta: { changedRefs: [ref] },
      }),
    ]);
  }

  /**
   * A change to an annotation's own fields: its text, its box. As the
   * engine's update, it says when, and who when the writer has a user id.
   */
  update(key: string, patch: Record<string, unknown>): SimChange | null {
    const annotation = this.annotationAt(key);
    if (!annotation) return null;
    const userId = this.userId;
    const fields = { ...patch, modifiedAt: this.now(), ...(userId ? { modifiedBy: userId } : {}) };
    const before = Object.fromEntries(
      Object.keys(fields).map((field) => [field, clone(annotation[field])]),
    );
    const note =
      annotation.subtype === 'popup' && annotation.parent && userId && 'open' in fields
        ? this.annotations.get(annotationKey(annotation.parent))
        : null;
    const linkedNote =
      note?.subtype === 'text'
        ? { ref: note.ref, before: note.modifiedBy, after: userId }
        : undefined;
    if (linkedNote && note) note.modifiedBy = userId;
    this.undoStack.push({
      kind: 'update',
      key,
      before,
      after: clone(fields),
      ...(linkedNote ? { linkedNote } : {}),
    });
    this.redoStack.length = 0;
    return this.write(annotation, fields);
  }

  /** Open or close a note or a popup: a note and its popup share the flag, and the update names both. */
  setOpen(key: string, open: boolean): SimChange | null {
    const annotation = this.annotationAt(key);
    if (!annotation || (annotation.subtype !== 'text' && annotation.subtype !== 'popup'))
      return null;
    return this.update(key, { open });
  }

  /**
   * Write `fields` to `annotation`, a field `undefined` taken away, and
   * the open flag to the note or popup that shares it, and send the update.
   */
  private write(annotation: SimAnnotation, fields: Record<string, unknown>): SimChange {
    for (const [field, value] of Object.entries(fields)) {
      if (value === undefined) delete annotation[field];
      else annotation[field] = clone(value);
    }
    const changedRefs = [annotation.ref];
    const partner =
      annotation.subtype === 'text' && annotation.popup
        ? this.annotations.get(annotationKey(annotation.popup))
        : annotation.subtype === 'popup' && annotation.parent
          ? this.annotations.get(annotationKey(annotation.parent))
          : undefined;
    if (
      'open' in fields &&
      partner &&
      (annotation.subtype === 'text' || partner.subtype === 'text')
    ) {
      partner.open = annotation.open;
      changedRefs.push(partner.ref);
    }
    return this.commit([
      this.event('annotations.updated', annotation.page, {
        annotation: asAnnotation(clone(annotation)),
        meta: { changedRefs },
      }),
    ]);
  }

  /** Delete an annotation, and with it what the engine deletes with it. */
  delete(key: string): SimChange | null {
    this.redoStack.length = 0;
    return this.deleteFor(key, this.undoStack);
  }

  /** Delete the annotation under `key`, with what goes with it, as one step on `steps`. */
  private deleteFor(key: string, steps: SimStep[]): SimChange | null {
    const annotation = this.annotationAt(key);
    if (!annotation) return null;
    const closure = deletedWith(
      [...this.annotations.values()].map(asAnnotation),
      annotation.ref,
    ).map((member) => this.annotations.get(annotationKey(member.ref))!);
    const ordered = [annotation, ...closure.filter((member) => member !== annotation)];
    const members = ordered.map(clone);
    for (const member of ordered) this.take(member);
    const taken = new Set(ordered.map((member) => annotationKey(member.ref)));
    const parents = ordered.flatMap((member) => {
      const parent =
        member.subtype === 'popup' && member.parent && !taken.has(annotationKey(member.parent))
          ? this.annotations.get(annotationKey(member.parent))
          : undefined;
      return parent ? [clone(parent)] : [];
    });
    steps.push({ kind: 'delete', key, members, parents });
    const refs = ordered.map((member) => member.ref);
    return this.commit([
      this.event('annotations.deleted', annotation.page, {
        deleted: refs,
        meta: { changedRefs: refs },
      }),
    ]);
  }

  /**
   * Undo this device's last delete or update, as the engine does: exactly
   * what was there comes back, who last changed it and the date included.
   * It says nothing of who made the undo.
   */
  undo(): SimChange | null {
    const step = this.undoStack.pop();
    if (!step) return null;
    const change = step.kind === 'delete' ? this.restore(step) : this.revert(step, step.before);
    if (change) this.redoStack.push(step);
    return this.ownUndo(change);
  }

  /** Redo the step this device undid last: exactly what the step wrote comes back. */
  redo(): SimChange | null {
    const step = this.redoStack.pop();
    if (!step) return null;
    if (step.kind === 'delete') return this.ownUndo(this.deleteFor(step.key, this.undoStack));
    const change = this.revert(step, step.after);
    if (change) this.undoStack.push(step);
    return this.ownUndo(change);
  }

  /** An update's fields back to `fields`, as they were. */
  private revert(step: Extract<SimStep, { kind: 'update' }>, fields: Record<string, unknown>) {
    const annotation = this.annotationAt(step.key);
    if (annotation && step.linkedNote && sameRef(annotation.parent, step.linkedNote.ref)) {
      const note = this.annotations.get(annotationKey(step.linkedNote.ref));
      if (note)
        note.modifiedBy = fields === step.before ? step.linkedNote.before : step.linkedNote.after;
    }
    return annotation ? this.write(annotation, fields) : null;
  }

  /** Remember the records an undo or a redo of this device sent. */
  private ownUndo(change: SimChange | null): SimChange | null {
    for (const record of change?.records ?? []) {
      this.ownUndoRevisions.set(encodeSyncKey(record.key), record.rev);
    }
    return change;
  }

  /**
   * The keys whose standing record here is one this device's own undo or
   * redo sent. The other devices checked that record as its author's
   * write, which says the author changed it; the undo put back who had.
   */
  ownUndoKeys(): Set<string> {
    const keys = new Set<string>();
    for (const [key, rev] of this.ownUndoRevisions) {
      const entry = this.state.records.get(key);
      if (entry && compareSyncRevisions(entry.rev, rev) === 0) keys.add(key);
    }
    return keys;
  }

  /**
   * Put back what a delete took, as it was. A reply's link to an annotation
   * that sync has made again since, under another ref, is made to that ref,
   * by its key. Not made when an annotation of it is back already, or when
   * an annotation a popup of it showed is not as the delete left it (gone,
   * changed, or showing another popup): a popup comes back with its link,
   * or not at all.
   */
  private restore(step: Extract<SimStep, { kind: 'delete' }>): SimChange | null {
    const { members, parents } = step;
    for (const parent of parents) {
      const now = this.annotations.get(annotationKey(parent.ref));
      if (!now || !isDeepStrictEqual(now, parent)) return null;
    }
    const refs = new Set(members.map((member) => annotationKey(member.ref)));
    const relinked = (ref: AnnotationRef): AnnotationRef => {
      if (refs.has(annotationKey(ref)) || this.annotations.has(annotationKey(ref))) return ref;
      const key = this.refKeys.get(annotationKey(ref));
      return (key && this.keyRefs.get(key)) || ref;
    };
    const restored = members.map((member) => {
      const copy = clone(member);
      if (copy.reply) copy.reply = { ...copy.reply, to: relinked(copy.reply.to) };
      return copy;
    });
    for (const member of restored) {
      const key = this.refKeys.get(annotationKey(member.ref))!;
      if (this.annotations.has(annotationKey(member.ref)) || this.keyRefs.has(key)) return null;
    }
    for (const member of restored) {
      this.annotations.set(annotationKey(member.ref), member);
      if (member.subtype === 'popup' && member.parent && !refs.has(annotationKey(member.parent))) {
        const parent = this.annotations.get(annotationKey(member.parent));
        if (parent) {
          parent.popup = member.ref;
          if (parent.subtype === 'text') member.open = parent.open;
        }
      }
    }
    return this.commit([
      this.event('annotations.restored', restored[0]!.page, {
        annotations: restored.map((member) => asAnnotation(clone(member))),
        meta: { changedRefs: restored.map((member) => member.ref) },
      }),
    ]);
  }

  /** Give an annotation a new `/NM`: `nm`, or a minted one. Not one another annotation on its page has. */
  rename(key: string, nm: string = this.mintName()): SimChange | null {
    const annotation = this.annotationAt(key);
    if (!annotation || this.nameTaken(annotation.page, nm, annotation)) return null;
    return this.update(key, { nm });
  }

  /** Take an annotation's `/NM` away. */
  removeName(key: string): SimChange | null {
    const annotation = this.annotationAt(key);
    if (!annotation || annotation.nm === null) return null;
    return this.update(key, { nm: null });
  }

  /** What a device ends with, to compare. */
  snapshot(): DeviceSnapshot {
    const shown: Record<string, SyncAnnotation> = {};
    for (const key of this.shownKeys()) shown[key] = this.view.shownOf(key)!.data;
    const waiting: Record<string, { rev: SyncRevision; data: SyncAnnotation | null }> = {};
    for (const [key, record] of [...this.state.waiting].sort(([left], [right]) =>
      left < right ? -1 : 1,
    )) {
      waiting[key] = { rev: record.rev, data: record.data };
    }
    const deleted: Record<string, SyncOwner | null> = {};
    for (const [key, entry] of this.state.records) {
      if (entry.data === null) deleted[key] = entry.owner ?? null;
    }
    return normalized({ shown, waiting, deleted });
  }
}

export interface DeviceSnapshot {
  readonly shown: Record<string, SyncAnnotation>;
  readonly waiting: Record<string, { rev: SyncRevision; data: SyncAnnotation | null }>;
  /** By deleted key, whose annotation it was, when that is known. */
  readonly deleted: Record<string, SyncOwner | null>;
}

/** Without `undefined` fields and with every object's fields sorted, so two snapshots compare by what they hold. */
function normalized<T>(value: T): T {
  return canonical(JSON.parse(JSON.stringify(value))) as T;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((field) => [field, canonical((value as Record<string, unknown>)[field])]),
  );
}

/**
 * What every device should end with, worked out from the records alone:
 * for each key the latest record, or the file's state; an annotation is
 * shown when what it links to is, a parent's popup is the one that came
 * with the file, else the one whose key sorts first; the rest wait.
 */
export function expectedOf(
  standing: ReadonlyMap<string, SyncRecord>,
  file: SimFile,
): DeviceSnapshot {
  const records = new Map<string, SyncRecord>();
  for (const key of file.shown.keys()) records.set(key, file.recordOf(key)!);
  for (const [key, record] of standing) records.set(key, record);
  const candidates = [...records].filter(([, record]) => record.data !== null);
  const shown = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const [key, record] of candidates) {
      if (shown.has(key) || record.data!.subtype === 'popup') continue;
      if (syncLinksOf(record.data!).every((link) => shown.has(link))) {
        shown.add(key);
        grew = true;
      }
    }
  }
  const popupsByParent = new Map<string, string[]>();
  for (const [key, record] of candidates) {
    if (record.data!.subtype !== 'popup') continue;
    const [parent] = syncLinksOf(record.data!);
    if (parent && shown.has(parent))
      popupsByParent.set(parent, [...(popupsByParent.get(parent) ?? []), key]);
  }
  for (const popups of popupsByParent.values()) {
    const fromFile = popups.filter((key) => file.shown.has(key)).sort();
    shown.add((fromFile.length > 0 ? fromFile : [...popups].sort())[0]!);
  }
  const snapshot: DeviceSnapshot = { shown: {}, waiting: {}, deleted: {} };
  for (const [key, record] of [...candidates].sort(([left], [right]) => (left < right ? -1 : 1))) {
    if (shown.has(key)) snapshot.shown[key] = record.data!;
    else snapshot.waiting[key] = { rev: record.rev, data: record.data };
  }
  for (const [key, record] of records) {
    if (record.data === null) snapshot.deleted[key] = record.owner ?? null;
  }
  return normalized(snapshot);
}

/** The latest of `records` for each key. */
export function latestOf(records: Iterable<SyncRecord>): Map<string, SyncRecord> {
  const latest = new Map<string, SyncRecord>();
  for (const record of records) {
    const key = encodeSyncKey(record.key);
    const current = latest.get(key);
    if (!current || compareSyncRevisions(record.rev, current.rev) > 0) latest.set(key, record);
  }
  return latest;
}

/** A server that keeps one row per key, sets each row's `n`, and answers every change. */
export class SimServer {
  readonly rows = new Map<string, SyncRecord>();

  /** Take a change, or refuse it; the answer is the rows for its keys after. */
  take(
    records: readonly SyncRecord[],
    refuse: boolean,
  ): { answer: SyncAnswerRows; stored: SyncRecord[] } {
    const stored: SyncRecord[] = [];
    if (!refuse) {
      for (const record of records) {
        const key = encodeSyncKey(record.key);
        const n = (this.rows.get(key)?.rev.n ?? 0) + 1;
        const row = { ...record, rev: { n, session: record.rev.session } };
        this.rows.set(key, row);
        stored.push(row);
      }
    }
    const rows: SyncRecord[] = [];
    const none: SyncKey[] = [];
    for (const record of records) {
      const row = this.rows.get(encodeSyncKey(record.key));
      if (row) rows.push(row);
      else none.push(record.key);
    }
    return { answer: { records: rows, none }, stored };
  }
}

type Message =
  | {
      readonly kind: 'records';
      readonly to: number;
      readonly from: number;
      readonly records: readonly SyncRecord[];
    }
  | {
      readonly kind: 'change';
      readonly from: number;
      readonly opId: string;
      readonly records: readonly SyncRecord[];
    }
  | {
      readonly kind: 'answer';
      readonly to: number;
      readonly opId: string;
      readonly answer: SyncAnswerRows;
    };

export interface SyncNetworkOptions {
  readonly devices: number;
  /** A server that sets `n`, answers, and forwards what it stores. */
  readonly server?: boolean;
  /** Each device's author, its records checked as theirs where they arrive. */
  readonly authors?: ReadonlyArray<SyncAuthorContext | undefined>;
  /** Each device's name prefix. */
  readonly prefixes?: ReadonlyArray<string | undefined>;
  /** The file's annotations, when not {@link fileAnnotations}. */
  readonly file?: readonly SimAnnotation[];
}

/** Devices, the messages between them, and the server when there is one. */
export class SyncNetwork {
  readonly file: SimFile;
  readonly devices: SimDevice[];
  readonly server: SimServer | null;
  pending: Message[] = [];
  /** Every record a device sent. */
  readonly sent: SyncRecord[] = [];
  private readonly authors: ReadonlyArray<SyncAuthorContext | undefined>;

  constructor(options: SyncNetworkOptions) {
    this.file = new SimFile(options.file);
    this.server = options.server ? new SimServer() : null;
    this.authors = options.authors ?? [];
    this.devices = Array.from(
      { length: options.devices },
      (_, index) =>
        new SimDevice(
          `s${index}`,
          this.file,
          this.server !== null,
          this.authors[index],
          options.prefixes?.[index],
        ),
    );
  }

  /** Make an edit on device `index` and send what it wrote. */
  edit(index: number, make: (device: SimDevice) => SimChange | null): SimChange | null {
    const change = make(this.devices[index]!);
    if (!change || change.records.length === 0) return change;
    this.sent.push(...change.records);
    if (this.server) {
      this.pending.push({
        kind: 'change',
        from: index,
        opId: change.opId,
        records: change.records,
      });
    } else {
      this.devices.forEach((_, to) => {
        if (to !== index)
          this.pending.push({ kind: 'records', to, from: index, records: change.records });
      });
    }
    return change;
  }

  /** The messages that can arrive next: a device's changes reach the server in the order it sent them. */
  deliverable(): Message[] {
    const firstChange = new Set<number>();
    return this.pending.filter((message) => {
      if (message.kind !== 'change') return true;
      if (firstChange.has(message.from)) return false;
      firstChange.add(message.from);
      return true;
    });
  }

  /** Deliver one message; `repeat` leaves a copy of records to arrive again. */
  deliver(
    message: Message,
    options: { refuse?: boolean; repeat?: boolean } = {},
  ): SyncApplyResult | null {
    if (!options.repeat || message.kind !== 'records') {
      this.pending.splice(this.pending.indexOf(message), 1);
    }
    switch (message.kind) {
      case 'records':
        // What a server forwards it has checked: its rows are trusted.
        return this.devices[message.to]!.receive(
          message.records,
          this.server ? undefined : this.authors[message.from],
        );
      case 'answer':
        return this.devices[message.to]!.answer(message.opId, message.answer);
      case 'change': {
        const { answer, stored } = this.server!.take(message.records, options.refuse ?? false);
        this.pending.push({ kind: 'answer', to: message.from, opId: message.opId, answer });
        if (stored.length > 0) {
          this.devices.forEach((_, to) => {
            if (to !== message.from)
              this.pending.push({ kind: 'records', to, from: message.from, records: stored });
          });
        }
        return null;
      }
    }
  }

  /** Deliver the messages to device `to` in the order given by `pick`, by default oldest first. */
  deliverTo(to: number, pick: (messages: Message[]) => Message = (messages) => messages[0]!): void {
    for (;;) {
      const messages = this.deliverable().filter(
        (message) => message.kind !== 'change' && message.to === to,
      );
      if (messages.length === 0) return;
      this.deliver(pick(messages));
    }
  }

  /** Deliver to the server everything sent to it, oldest first, refusing the changes `refuse` names. */
  deliverToServer(refuse: (opId: string) => boolean = () => false): void {
    for (;;) {
      const change = this.deliverable().find((message) => message.kind === 'change');
      if (!change || change.kind !== 'change') return;
      this.deliver(change, { refuse: refuse(change.opId) });
    }
  }

  /** Deliver every message in a random order, some of them twice. */
  deliverAll(random: Random, options: { repeat?: number; refuse?: number } = {}): void {
    while (this.pending.length > 0) this.deliverOne(random, options);
  }

  /** Deliver one message chosen at random. */
  deliverOne(random: Random, options: { repeat?: number; refuse?: number } = {}): void {
    const message = random.pick(this.deliverable());
    this.deliver(message, {
      repeat: random.chance(options.repeat ?? 0),
      refuse: random.chance(options.refuse ?? 0),
    });
  }

  /** The records that stand: the server's rows, or the latest of what every device sent. */
  standing(): Map<string, SyncRecord> {
    return this.server ? new Map(this.server.rows) : latestOf(this.sent);
  }

  /** Throws, naming what differs, unless every device ends as the records say. */
  expectConverged(): void {
    if (this.pending.length > 0) throw new Error(`${this.pending.length} messages still pending`);
    const expected = expectedOf(this.standing(), this.file);
    for (const device of this.devices) {
      const actual = device.snapshot();
      const problems = differences(expected, actual);
      if (device.unansweredOps.size > 0)
        problems.push(`unanswered changes: ${[...device.unansweredOps.keys()].join(', ')}`);
      if (device.state.server?.unanswered.size)
        problems.push(
          `unanswered writes: ${[...device.state.server.unanswered.keys()].join(', ')}`,
        );
      if (device.state.server?.keptAside.size)
        problems.push(`kept aside: ${[...device.state.server.keptAside.keys()].join(', ')}`);
      if (problems.length > 0) {
        throw new Error(`${device.session} differs from the records:\n  ${problems.join('\n  ')}`);
      }
    }
  }
}

/** What differs between two snapshots, one line per key. */
export function differences(expected: DeviceSnapshot, actual: DeviceSnapshot): string[] {
  const problems: string[] = [];
  const keys = new Set([
    ...Object.keys(expected.shown),
    ...Object.keys(actual.shown),
    ...Object.keys(expected.waiting),
    ...Object.keys(actual.waiting),
    ...Object.keys(expected.deleted),
    ...Object.keys(actual.deleted),
  ]);
  for (const key of [...keys].sort()) {
    const want = JSON.stringify(expected.shown[key] ?? null);
    const have = JSON.stringify(actual.shown[key] ?? null);
    if (want !== have) problems.push(`shown ${key}: expected ${want}, got ${have}`);
    const wantWaiting = JSON.stringify(expected.waiting[key] ?? null);
    const haveWaiting = JSON.stringify(actual.waiting[key] ?? null);
    if (wantWaiting !== haveWaiting)
      problems.push(`waiting ${key}: expected ${wantWaiting}, got ${haveWaiting}`);
    const wantDeleted =
      key in expected.deleted ? JSON.stringify(expected.deleted[key]) : 'not deleted';
    const haveDeleted = key in actual.deleted ? JSON.stringify(actual.deleted[key]) : 'not deleted';
    if (wantDeleted !== haveDeleted)
      problems.push(`deleted ${key}: expected ${wantDeleted}, got ${haveDeleted}`);
  }
  return problems;
}

/**
 * What differs between every two of `devices`, checked as their authors'
 * writes. One difference is allowed: an annotation whose standing record
 * on a device is that device's own undo or redo may differ there in
 * `modifiedBy` alone, as the undo put back who had changed it while the
 * others say the record's author did. Every other device agrees on it, and
 * once anyone writes it again, every device does.
 */
export function disagreements(devices: readonly SimDevice[]): string[] {
  const problems: string[] = [];
  devices.forEach((left, index) => {
    for (const right of devices.slice(index + 1)) {
      const undone = new Set([...left.ownUndoKeys(), ...right.ownUndoKeys()]);
      const pair = differences(
        withoutModifiedBy(left.snapshot(), undone),
        withoutModifiedBy(right.snapshot(), undone),
      );
      problems.push(...pair.map((problem) => `${left.session} and ${right.session}: ${problem}`));
    }
  });
  return problems;
}

/** `snapshot` with `modifiedBy` left out of the annotations under `keys`, shown or waiting. */
function withoutModifiedBy(snapshot: DeviceSnapshot, keys: ReadonlySet<string>): DeviceSnapshot {
  const strip = (data: SyncAnnotation): SyncAnnotation => {
    const { modifiedBy: _modifiedBy, ...rest } = data as SyncAnnotation & { modifiedBy?: unknown };
    return rest as SyncAnnotation;
  };
  return {
    shown: Object.fromEntries(
      Object.entries(snapshot.shown).map(([key, data]) => [
        key,
        keys.has(key) ? strip(data) : data,
      ]),
    ),
    waiting: Object.fromEntries(
      Object.entries(snapshot.waiting).map(([key, entry]) => [
        key,
        keys.has(key) && entry.data ? { ...entry, data: strip(entry.data) } : entry,
      ]),
    ),
    deleted: snapshot.deleted,
  };
}

/**
 * Names an app may give besides the names of keys the device has, so two
 * annotations may share one: free ones, and the names of keys from the
 * file. None is a name a device mints, as no caller can guess the engine's.
 */
export const RANDOM_NAMES = ['pool-a', 'pool-b', 'file-note', 'file-reply'];

/** The names of the named keys `device` has. */
function heldNamesOf(device: SimDevice): string[] {
  return [...device.state.records.keys(), ...device.shownKeys()].flatMap((key) => {
    const decoded = decodeSyncKey(key);
    return decoded?.kind === 'named' ? [decoded.name] : [];
  });
}

/**
 * A name an app gives, to a new annotation or as a new `/NM`: one from
 * {@link RANDOM_NAMES}, or the name of a key the device has. Two devices can
 * give one name at the same moment.
 */
export function randomName(device: SimDevice, random: Random): string {
  const held = heldNamesOf(device);
  return held.length > 0 && random.chance(0.5) ? random.pick(held) : random.pick(RANDOM_NAMES);
}

/** One random edit on `device`; `null` when the edit it chose can't be made there. */
export function randomEdit(device: SimDevice, random: Random): SimChange | null {
  const shown = device.shownKeys();
  const ofKind = (test: (annotation: SimAnnotation) => boolean) =>
    shown.filter((key) => test(device.annotationAt(key)!));
  const target = (test: (annotation: SimAnnotation) => boolean = () => true) => {
    const keys = ofKind(test);
    return keys.length > 0 ? random.pick(keys) : null;
  };
  const notPopup = (annotation: SimAnnotation) => annotation.subtype !== 'popup';
  const choice = random.int(100);
  if (choice < 14) {
    const page = random.pick([PAGE_A, PAGE_B]);
    return device.create({
      subtype: random.pick(['square', 'circle', 'text', 'stamp']),
      page,
      named: random.chance(0.6),
      ...(random.chance(0.2) ? { nm: randomName(device, random) } : {}),
    });
  }
  if (choice < 26) {
    const parent = target(notPopup);
    return parent ? device.create({ replyTo: parent, named: random.chance(0.6) }) : null;
  }
  if (choice < 34) {
    const parent = target((annotation) => notPopup(annotation) && !annotation.popup);
    return parent ? device.create({ popupOf: parent, named: random.chance(0.4) }) : null;
  }
  if (choice < 50) {
    const key = target();
    return key
      ? device.update(key, { contents: `${device.session} wrote ${random.int(1000)}` })
      : null;
  }
  if (choice < 58) {
    const key = target();
    return key ? device.update(key, { rect: rectAt(random.int(500)) }) : null;
  }
  if (choice < 66) {
    const key = target(
      (annotation) => annotation.subtype === 'text' || annotation.subtype === 'popup',
    );
    return key ? device.setOpen(key, random.chance(0.5)) : null;
  }
  if (choice < 80) {
    const key = target();
    return key ? device.delete(key) : null;
  }
  if (choice < 84) return device.undo();
  if (choice < 88) return device.redo();
  if (choice < 94) {
    const key = target((annotation) => annotation.nm !== null);
    return key ? device.removeName(key) : null;
  }
  const key = target();
  if (!key) return null;
  return random.chance(0.4) ? device.rename(key, randomName(device, random)) : device.rename(key);
}

/** A run of random edits on random devices, with messages delivered in between, then all of them. */
export function randomRun(
  network: SyncNetwork,
  random: Random,
  options: { edits: number; repeat?: number; refuse?: number },
): void {
  for (let step = 0; step < options.edits; step += 1) {
    const index = random.int(network.devices.length);
    network.edit(index, (device) => randomEdit(device, random));
    const deliveries = random.int(4);
    for (let delivery = 0; delivery < deliveries && network.pending.length > 0; delivery += 1) {
      network.deliverOne(random, options);
    }
  }
  network.deliverAll(random, options);
}
