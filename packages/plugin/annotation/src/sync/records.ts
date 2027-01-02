/**
 * The records: every annotation the engine confirmed, held in a mirror. It is
 * loaded whole once, kept current by folding confirmed events from every
 * origin, and re-reads a page only when an event describes it too coarsely (a
 * redaction, an inserted page). Form fields' widgets aren't annotation
 * records: they come with the form, and so do their events.
 *
 * Two rules change the records, side by side here:
 *
 *   foldRecords   what the engine confirmed: `records.get()`
 *   predictOp     what this session asked for and the engine hasn't answered
 *                 yet: `records.view()` replays every such op on top
 *
 * What happens when a change is confirmed (render preferences, record
 * events) is in sync/confirmed.ts.
 */
import {
  reload,
  type DocumentEvent,
  type Mirror,
  type PageRef,
  type PredictedOp,
} from '@embedpdf/core';
import { annotationAfter, annotationOfNew } from '@embedpdf/core-annotation';
import {
  annotationKey,
  annotationPatchBetween,
  deletedWith,
  planAnnotationCopies,
  reorderedList,
  reorderPart,
  type Annotation,
  type AnnotationDraft,
  type AnnotationPatch,
  type AnnotationRef,
  type ChangeOp,
  type ListPosition,
} from '@embedpdf/engine-core/runtime';

import type { AnnotationContext } from '../services/context';
import type { AnnotationEvents } from '../services/events';

/** One confirmed annotation. */
export interface AnnotationRecord {
  readonly dto: Annotation;
  /**
   * Revision of the engine-baked appearance. It advances when the engine
   * reports new raster content (a re-bake, a reload), and
   * only then: the page's rasters are fetched again exactly when it changes.
   */
  readonly pictureVersion: number;
  /**
   * On a copy this session asked for that the engine hasn't written: the
   * annotation it copies. A copy with no live drawing (a stamp) shows that
   * one's picture until the engine has its own (read/render.ts).
   */
  readonly copyOf?: AnnotationRef;
}

/** Every confirmed annotation of the document, by annotation key. */
export interface AnnotationRecords {
  readonly byKey: Readonly<Record<string, AnnotationRecord>>;
  /** Document order: pages as loaded with each page's `/Annots` order, then records confirmed later. */
  readonly order: readonly string[];
}

export const NO_RECORDS: AnnotationRecords = { byKey: {}, order: [] };

/* ── pure updates of the records ─────────────────────────────────────────── */

/**
 * Add or replace these records, advancing their appearance version when
 * `bump` is set. A record keeps its key for life (an annotation's ref is its
 * name for life), so a replaced record keeps its place.
 */
function put(
  records: AnnotationRecords,
  dtos: readonly Annotation[],
  bump: boolean,
): AnnotationRecords {
  if (!dtos.length) return records;
  const byKey = { ...records.byKey };
  const added: string[] = [];
  for (const dto of dtos) {
    const key = annotationKey(dto.ref);
    const previous = byKey[key];
    if (!previous) added.push(key);
    byKey[key] = { dto, pictureVersion: (previous?.pictureVersion ?? 0) + (bump ? 1 : 0) };
  }
  return { byKey, order: added.length ? [...records.order, ...added] : records.order };
}

function drop(records: AnnotationRecords, keys: readonly string[]): AnnotationRecords {
  const present = keys.filter((key) => key in records.byKey);
  if (!present.length) return records;
  const gone = new Set(present);
  const byKey = { ...records.byKey };
  for (const key of present) delete byKey[key];
  return { byKey, order: records.order.filter((key) => !gone.has(key)) };
}

const keysOnPages = (records: AnnotationRecords, pages: readonly PageRef[]): string[] => {
  const wanted = new Set(pages.map((page) => page.objectNumber));
  return records.order.filter((key) => wanted.has(records.byKey[key]!.dto.page.objectNumber));
};

/**
 * The other pages whose annotations go to `pages`: a target or an action
 * that names one, or one that couldn't be read (the page it goes to wasn't
 * there). A link is read against the pages there are, so when pages go, come
 * or come back, these read differently.
 */
function pagesGoingTo(records: AnnotationRecords, pages: readonly PageRef[]): PageRef[] {
  const named = new Set(pages.map((page) => page.objectNumber));
  const found = new Map<number, PageRef>();
  for (const key of records.order) {
    const { dto } = records.byKey[key]!;
    const { target, actions } = dto as { target?: unknown; actions?: unknown };
    if (named.has(dto.page.objectNumber) || found.has(dto.page.objectNumber)) continue;
    if (goesTo(target, named) || goesTo(actions, named)) found.set(dto.page.objectNumber, dto.page);
  }
  return [...found.values()];
}

/** Whether a target or an action tree names one of `pages`, or holds what couldn't be read. */
function goesTo(value: unknown, pages: ReadonlySet<number>): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((entry) => goesTo(entry, pages));
  const node = value as Record<string, unknown>;
  if (node['kind'] === 'unsupported') return true;
  const page = (node['page'] as { objectNumber?: unknown } | undefined)?.objectNumber;
  if (typeof page === 'number' && pages.has(page)) return true;
  return Object.values(node).some((entry) => goesTo(entry, pages));
}

/**
 * A fresh read of the whole document. Every record's appearance version moves
 * past the one it had, so a reload after a desync re-fetches every raster
 * (the appearances may have changed while the event stream was not trusted).
 */
function fromSnapshot(current: AnnotationRecords, dtos: readonly Annotation[]): AnnotationRecords {
  const byKey: Record<string, AnnotationRecord> = {};
  const order: string[] = [];
  for (const dto of dtos) {
    const key = annotationKey(dto.ref);
    const previous = current.byKey[key];
    if (!(key in byKey)) order.push(key);
    byKey[key] = { dto, pictureVersion: previous ? previous.pictureVersion + 1 : 0 };
  }
  return { byKey, order };
}

/** Some pages were read again: their records are replaced, and their rasters re-fetched. */
function withPages(
  records: AnnotationRecords,
  pages: readonly PageRef[],
  dtos: readonly Annotation[],
): AnnotationRecords {
  const read = new Set(dtos.map((dto) => annotationKey(dto.ref)));
  const stale = keysOnPages(records, pages).filter((key) => !read.has(key));
  const retained = drop(records, stale);
  const merged = put(retained, dtos, true);

  // A restored annotation takes its place among the other annotations of its
  // page, as the engine returned them.
  const byPage = new Map<number, string[]>();
  let hasNew = false;
  for (const dto of dtos) {
    const key = annotationKey(dto.ref);
    if (!(key in retained.byKey)) hasNew = true;
    const page = dto.page.objectNumber;
    const list = byPage.get(page);
    if (list) list.push(key);
    else byPage.set(page, [key]);
  }
  if (!hasNew) return merged;

  const before = new Map<string, string[]>();
  const after = new Map<string, string[]>();
  const moved = new Set<string>();
  const attach = (map: Map<string, string[]>, anchor: string, pending: string[]): void => {
    const list = map.get(anchor) ?? [];
    for (const key of pending) {
      list.push(key);
      moved.add(key);
    }
    map.set(anchor, list);
  };
  for (const list of byPage.values()) {
    let pending: string[] = [];
    let previous: string | undefined;
    for (const key of list) {
      if (!(key in retained.byKey)) {
        pending.push(key);
      } else {
        if (pending.length) {
          attach(before, key, pending);
          pending = [];
        }
        previous = key;
      }
    }
    if (pending.length && previous !== undefined) attach(after, previous, pending);
  }
  if (!moved.size) return merged;

  const order: string[] = [];
  const append = (keys: readonly string[] | undefined): void => {
    if (keys) for (const key of keys) order.push(key);
  };
  for (const key of merged.order) {
    if (moved.has(key)) continue;
    append(before.get(key));
    order.push(key);
    append(after.get(key));
  }
  return { byKey: merged.byKey, order };
}

/** Apply one confirmed document event to the records. Pure, and the same for every origin. */
export function foldRecords(
  records: AnnotationRecords,
  event: DocumentEvent,
): AnnotationRecords | ReturnType<typeof reload> {
  switch (event.type) {
    // A new record comes with a freshly baked appearance; the engine says
    // whether an update changed one.
    case 'annotations.created':
      return put(records, [event.annotation], true);
    case 'annotations.updated':
      return put(records, [event.annotation], event.appearance.changed);
    case 'annotations.reordered': {
      // The page's records take the new order in their slots.
      const page = event.page.objectNumber;
      return {
        ...records,
        order: reorderPart(
          records.order,
          (key) => records.byKey[key]?.dto.page.objectNumber === page,
          event.order.map(annotationKey),
          (key) => key,
        ),
      };
    }
    case 'annotations.deleted':
      return drop(records, event.deleted.map(annotationKey));
    // An undo brought deleted annotations back, each in the place it had:
    // the event doesn't say where, so the page is read again.
    case 'annotations.restored':
      return reload({ pages: [event.page] });
    // A page's annotations go with it; links elsewhere to it read again.
    case 'pages.deleted': {
      const going = pagesGoingTo(records, event.pages);
      return going.length
        ? reload({ pages: [...event.pages, ...going] })
        : drop(records, keysOnPages(records, event.pages));
    }
    case 'pages.inserted':
      return event.insertedPages.length
        ? reload({ pages: [...event.insertedPages, ...pagesGoingTo(records, event.insertedPages)] })
        : records;
    // An undo brought deleted pages back, with their annotations, and links
    // elsewhere to them read again.
    case 'pages.restored':
      return reload({ pages: [...event.pages, ...pagesGoingTo(records, event.pages)] });
    // These paint annotations into the page content and remove them.
    case 'redaction.applied':
    case 'pages.flattened': {
      const pages = event.results
        .filter((result) => result.status === 'applied')
        .map((result) => result.page);
      return pages.length ? reload({ pages }) : records;
    }
    case 'annotations.flattened':
      return event.results.some((result) => result.status === 'applied')
        ? reload({ pages: [event.page] })
        : records;
    default:
      return records;
  }
}

/* ── what this session asked for ─────────────────────────────────────────── */

/**
 * The annotation a create writes, as the engine reads it back. The
 * annotations it links to (the one it answers, the one a popup shows) are the
 * engine's to look up as it writes: it is read without them, then they are
 * stated. Throws for a draft the engine refuses without its schemas
 * (`annotationOfDraft`); one whose values it refuses shows until it answers.
 */
export function annotationOfCreate(draft: AnnotationDraft, ref: AnnotationRef): Annotation {
  const { reply, parent, ...fields } = draft as AnnotationDraft & {
    reply?: { to: AnnotationRef; type?: 'reply' | 'group' } | null;
    parent?: AnnotationRef | null;
  };
  return {
    ...annotationOfNew(fields as AnnotationDraft, { ref }),
    ...(reply ? { reply: { to: reply.to, type: reply.type ?? 'reply' } } : {}),
    ...(parent ? { parent } : {}),
  } as Annotation;
}

type CopyOp = Extract<ChangeOp, { type: 'annotations.copy' }>;

/** One copy an `annotations.copy` op makes. */
export interface CopyOf {
  /** The ref it has: the page it goes on, and the object number the op gives it. */
  readonly ref: AnnotationRef;
  /**
   * The copy as the engine reads it back; `null` for one that can't be read
   * as a create is, which shows when the engine answers.
   */
  readonly copy: Annotation | null;
  /** The annotation it copies, and that one's place among the op's refs. */
  readonly of: AnnotationRef;
  readonly source: number;
}

/**
 * The copies a copy makes, each with the annotation it copies: the engine's
 * own rule (`planAnnotationCopies`) over the records, and each copy read as
 * a create of the same data is (`annotationOfCreate`). None for a copy the
 * engine numbers itself, which has no keys to show its copies by, and none
 * when the engine would refuse it (an annotation it names is gone).
 */
export function copiesOf(records: AnnotationRecords, op: CopyOp): CopyOf[] {
  const { objectNumbers } = op;
  if (!objectNumbers || objectNumbers.length !== op.refs.length) return [];
  const sources: Annotation[] = [];
  for (const ref of op.refs) {
    const stored = records.byKey[annotationKey(ref)];
    if (!stored) return [];
    sources.push(stored.dto);
  }
  const { copies } = planAnnotationCopies(sources, {
    ...(op.page ? { page: op.page } : {}),
    ...(op.offset ? { offset: op.offset } : {}),
  });
  const refs = copies.map(
    (copy): AnnotationRef => ({
      kind: 'objectNumber',
      page: copy.page,
      objectNumber: objectNumbers[copy.source]!,
    }),
  );
  return copies.map((copy, at): CopyOf => {
    const draft = {
      ...copy.data,
      ...(copy.replyTo ? { reply: { to: refs[copy.replyTo.copy]!, type: copy.replyTo.type } } : {}),
      ...(copy.parent !== undefined ? { parent: refs[copy.parent]! } : {}),
    } as AnnotationDraft;
    let read: Annotation | null;
    try {
      read = annotationOfCreate(draft, refs[at]!);
    } catch {
      read = null;
    }
    return { ref: refs[at]!, copy: read, of: sources[copy.source]!.ref, source: copy.source };
  });
}

/**
 * The record keys of one page in a new drawing order: `keys` moved to
 * `position` among the page's others, in the order given, as the engine
 * reorders. Other pages keep their places. Unchanged when the engine would
 * refuse it (a key or the neighbour no longer on the page).
 */
function reorderedKeys(
  records: AnnotationRecords,
  page: number,
  keys: readonly string[],
  position: ListPosition<string>,
): readonly string[] {
  const onPage = (key: string) => records.byKey[key]?.dto.page.objectNumber === page;
  try {
    const order = reorderedList(records.order.filter(onPage), keys, position, (key) => key);
    return reorderPart(records.order, onPage, order, (key) => key);
  } catch {
    return records.order;
  }
}

/** The page's annotations, in drawing order. */
const annotationsOn = (records: AnnotationRecords, page: number): Annotation[] =>
  records.order
    .map((key) => records.byKey[key]!.dto)
    .filter((dto) => dto.page.objectNumber === page);

interface CopyPrediction {
  /** What the copies were worked out from: the op's placement and numbers, and its sources. */
  readonly inputs: readonly unknown[];
  readonly copies: readonly AnnotationRecord[];
}

/**
 * Keep each op's copies while everything they are worked out from stays the
 * same. The op's own fields are compared too: a caller can change an op it
 * staged and stage it again.
 */
export function createRecordPredictor(plan = copiesOf) {
  const predictions = new WeakMap<CopyOp, CopyPrediction>();
  const copiesFor = (records: AnnotationRecords, op: CopyOp): readonly AnnotationRecord[] => {
    const inputs = [
      op.page?.objectNumber,
      op.offset?.x,
      op.offset?.y,
      ...(op.objectNumbers ?? []),
      ...op.refs.map((ref) => records.byKey[annotationKey(ref)]?.dto),
    ];
    const cached = predictions.get(op);
    if (
      cached?.inputs.length === inputs.length &&
      inputs.every((input, index) => input === cached.inputs[index])
    ) {
      return cached.copies;
    }
    const copies = copyRecordsOf(records, op, plan);
    predictions.set(op, { inputs, copies });
    return copies;
  };
  return (records: AnnotationRecords, ops: readonly PredictedOp[]) =>
    predictAll(records, ops, copiesFor);
}

function copyRecordsOf(
  records: AnnotationRecords,
  op: CopyOp,
  plan = copiesOf,
): readonly AnnotationRecord[] {
  return plan(records, op).flatMap(({ copy, of }) =>
    copy ? [{ dto: copy, pictureVersion: 0, copyOf: of }] : [],
  );
}

/**
 * The records while ops are replayed over them. The first op that changes
 * something copies the records given, once; it and every later op write into
 * that copy. The records given are never written to.
 */
interface RecordsDraft {
  /** The records as the ops so far left them. */
  read(): AnnotationRecords;
  /** The replay's own copy, to write to. */
  write(): { byKey: Record<string, AnnotationRecord>; order: string[] };
}

function draftOf(given: AnnotationRecords): RecordsDraft {
  let own: ReturnType<RecordsDraft['write']> | undefined;
  return {
    read: () => own ?? given,
    write: () => (own ??= { byKey: { ...given.byKey }, order: [...given.order] }),
  };
}

type CopiesFor = (records: AnnotationRecords, op: CopyOp) => readonly AnnotationRecord[];

/** Every op in turn, each over what the ones before it left. Returns `records` itself when none changes them. */
function predictAll(
  records: AnnotationRecords,
  ops: readonly PredictedOp[],
  copiesFor: CopiesFor,
): AnnotationRecords {
  const draft = draftOf(records);
  for (const op of ops) predictOp(draft, op, copiesFor);
  return draft.read();
}

/** One op over the records: `predictAll` with that op alone. */
export function predictRecords(records: AnnotationRecords, op: PredictedOp): AnnotationRecords {
  return predictAll(records, [op], copyRecordsOf);
}

/**
 * One op of this session's pending changes, applied to the records as the
 * engine will apply it; `records.view()` replays them, in staging order, over
 * what the engine confirmed. Absolute: an op whose answer the records hold
 * already changes nothing, and so does an op the engine would refuse (its
 * annotation gone, a patch it no longer takes). A record it changes keeps its
 * appearance version: the engine's raster is the one it had until the answer
 * brings a new one.
 */
function predictOp(draft: RecordsDraft, op: PredictedOp, copiesFor: CopiesFor): void {
  const records = draft.read();
  /** A new record, after the ones there are. */
  const append = (record: AnnotationRecord): void => {
    const key = annotationKey(record.dto.ref);
    if (key in draft.read().byKey) return;
    const { byKey, order } = draft.write();
    byKey[key] = record;
    order.push(key);
  };
  switch (op.type) {
    case 'annotations.create': {
      // A create the engine names has no key to show it by until it answers.
      if (op.objectNumber === undefined) return;
      const ref: AnnotationRef = {
        kind: 'objectNumber',
        page: op.page,
        objectNumber: op.objectNumber,
      };
      if (annotationKey(ref) in records.byKey) return;
      let dto: Annotation;
      try {
        dto = annotationOfCreate(op.data, ref);
      } catch {
        return;
      }
      append({ dto, pictureVersion: 0 });
      return;
    }
    case 'annotations.copy': {
      // Each copy shows under the object number it was given. None is worked
      // out once the records hold them all.
      if (!op.objectNumbers) return;
      if (op.objectNumbers.every((number) => `obj:${number}` in records.byKey)) return;
      copiesFor(records, op).forEach(append);
      return;
    }
    case 'annotations.update': {
      const key = annotationKey(op.ref);
      const stored = records.byKey[key];
      if (!stored) return;
      let dto: Annotation;
      try {
        dto = annotationAfter(stored.dto, op.patch);
      } catch {
        return;
      }
      draft.write().byKey[key] = { dto, pictureVersion: stored.pictureVersion };
      return;
    }
    case 'annotations.delete': {
      // What goes with it goes too: its replies and grouped parts, their popups.
      const page = annotationsOn(records, op.ref.page.objectNumber);
      const gone = new Set(
        deletedWith(page, op.ref).map((annotation) => annotationKey(annotation.ref)),
      );
      if (!gone.size) return;
      const own = draft.write();
      for (const key of gone) delete own.byKey[key];
      own.order = own.order.filter((key) => !gone.has(key));
      return;
    }
    case 'annotations.reorder': {
      const order = reorderedKeys(
        records,
        op.page.objectNumber,
        op.refs.map(annotationKey),
        typeof op.position === 'object'
          ? 'before' in op.position
            ? { before: annotationKey(op.position.before) }
            : { after: annotationKey(op.position.after) }
          : op.position,
      );
      if (order !== records.order) draft.write().order = [...order];
      return;
    }
    case 'annotations.restore': {
      const key = annotationKey(op.annotation.ref);
      if (key in records.byKey) return;
      // Back in its place among the page's annotations.
      const page = op.annotation.page.objectNumber;
      const onPage = records.order.filter(
        (each) => records.byKey[each]!.dto.page.objectNumber === page,
      );
      const before = onPage[op.index];
      const { byKey, order } = draft.write();
      byKey[key] = { dto: op.annotation, pictureVersion: 0 };
      order.splice(before === undefined ? order.length : order.indexOf(before), 0, key);
      return;
    }
  }
}

/** What undoing one op looks like, over the records it applies to. */
function undoOfOp(records: AnnotationRecords, op: ChangeOp): PredictedOp[] {
  switch (op.type) {
    case 'annotations.create':
      return op.objectNumber === undefined
        ? []
        : [
            {
              type: 'annotations.delete',
              ref: { kind: 'objectNumber', page: op.page, objectNumber: op.objectNumber },
            },
          ];
    case 'annotations.update': {
      const stored = records.byKey[annotationKey(op.ref)];
      if (!stored) return [];
      let after: Annotation;
      try {
        after = annotationAfter(stored.dto, op.patch);
      } catch {
        return [];
      }
      const patch = {
        ...annotationPatchBetween(after, stored.dto),
        subtype: stored.dto.subtype,
      } as AnnotationPatch;
      return [{ type: 'annotations.update', ref: op.ref, patch }];
    }
    case 'annotations.delete': {
      // Everything that went with it comes back, each in its place.
      const page = annotationsOn(records, op.ref.page.objectNumber);
      const gone = new Set(deletedWith(page, op.ref));
      return page.flatMap((annotation, index): PredictedOp[] =>
        gone.has(annotation) ? [{ type: 'annotations.restore', annotation, index }] : [],
      );
    }
    case 'annotations.copy':
      // The copies go: a reply or a popup among them goes with its parent.
      return copiesOf(records, op).map(({ ref }) => ({ type: 'annotations.delete', ref }));
    case 'annotations.reorder':
      // The page's whole order as it was.
      return [
        {
          type: 'annotations.reorder',
          page: op.page,
          refs: annotationsOn(records, op.page.objectNumber).map((annotation) => annotation.ref),
          position: 'start',
        },
      ];
    default:
      return [];
  }
}

/**
 * What undoing `ops` looks like, read off the records they apply to, each
 * over what the ones before it left: the ops that bring the records back,
 * the last op's first. It is drawing only: the engine undoes a change by
 * its own record of it.
 */
export function undoOf(records: AnnotationRecords, ops: readonly ChangeOp[]): PredictedOp[] {
  const undo: PredictedOp[][] = [];
  let current = records;
  for (const op of ops) {
    undo.push(undoOfOp(current, op));
    current = predictRecords(current, op);
  }
  return undo.reverse().flat();
}

/* ── the mirror ──────────────────────────────────────────────────────────── */

/**
 * The records mirror. Every change it applies is published on the internal
 * `recordsChanged` event, where sync/confirmed.ts reacts to it.
 */
export function createRecordsMirror(
  ctx: Pick<AnnotationContext, 'mirror' | 'doc' | 'document'>,
  events: Pick<AnnotationEvents, 'recordsChanged'>,
): Mirror<AnnotationRecords> {
  const records: Mirror<AnnotationRecords> = ctx.mirror<AnnotationRecords>({
    name: 'records',
    initial: () => NO_RECORDS,
    // Without `doc.annotate.read` the bulk read would be refused: skip it
    // and report `forbidden`; a later refresh checks again.
    readable: () => ctx.doc?.security.allows('doc.annotate.read') ?? true,
    load: async (doc) => {
      const list = await doc.annotations.list();
      return {
        value: fromSnapshot(records.get(), list.annotations),
        cursor: list.auditHead,
      };
    },
    fold: foldRecords,
    predictAll: createRecordPredictor(),
    loadPages: async (doc, pages) => {
      // A page a delete took has nothing to read: its records just go.
      const present = new Set(ctx.document()?.pages.map((page) => page.ref.objectNumber));
      const reading = pages.filter((page) => present.has(page.objectNumber));
      const { annotations } = reading.length
        ? await doc.annotations.list({ pages: reading })
        : { annotations: [] };
      return (current) => withPages(current, pages, annotations);
    },
    onChanged: (change) => events.recordsChanged.emit(change),
  });
  return records;
}
