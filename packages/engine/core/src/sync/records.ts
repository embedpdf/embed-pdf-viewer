/**
 * The records a local change sends: one per annotation it wrote, each
 * fact in exactly one record, so applying records in any order ends the
 * same.
 */
import { encodeSyncKey } from './key';
import { syncOwnerOf } from './owner';
import { nextSyncRevision } from './revision';
import { highestSeenOf, type SyncShown, type SyncState } from './state';
import type { SyncAnnotation, SyncKey, SyncOwner, SyncRecord } from './types';
import type { Annotation } from '../annotation/kinds';
import type { AnnotationResourceRole } from '../annotation/resources';
import type { DocumentEvent, DocumentEventInit } from '../events/DocumentEvent';
import { annotationKey } from '../identity/annotationKey';
import type { AnnotationRef } from '../identity/AnnotationRef';
import type { ResourceId } from '../transfer/bundle';

/** The document around one local change, as the records of the change need it. */
export interface SyncLocalContext {
  /** The session that made the change; its records carry it. */
  readonly session: string;
  /**
   * The key an annotation has, or had when it was last in the document;
   * `null` for one the change made, or a widget.
   */
  keyOf(ref: AnnotationRef): SyncKey | null;
  /**
   * Whether the engine minted the `/NM` of an annotation the change made;
   * `false` when the caller passed one, or `nm: null`. A minted `/NM` is
   * its key's name too.
   */
  engineMintedName(ref: AnnotationRef, name: string): boolean;
  /**
   * A new key name, as the engine mints a `/NM`: no other key has it, and
   * with a name prefix it is under the prefix. For an annotation made with
   * a name the caller passed, or none; it stays in the records only.
   */
  mintName(): string;
  /**
   * An annotation as the document holds it after the change; one that is
   * gone, as it was when it was last in the document. A popup brought back
   * without its note needs its note's kind: a note's popup sends no open
   * flag.
   */
  annotationOf(ref: AnnotationRef): Annotation | null;
  /** The note whose open flag a new popup changed. Linking alone needs no note record. */
  noteChangedByPopup?(popup: AnnotationRef): AnnotationRef | undefined;
  /** The ids of the bytes beside an annotation: a stamp's drawing, an attached file. */
  resourcesOf(
    annotation: Annotation,
  ): Readonly<Partial<Record<AnnotationResourceRole, ResourceId>>>;
}

/** The key an annotation has after a change; `null` when the change removed it. */
export interface SyncKeyAssignment {
  readonly ref: AnnotationRef;
  readonly key: SyncKey | null;
}

/** What a local change means for sync. */
export interface SyncLocalChange {
  /** One record per key the change wrote, with its last state in the change. */
  readonly records: readonly SyncRecord[];
  /** The keys the change gave or took: an annotation made, brought back or removed. */
  readonly keys: readonly SyncKeyAssignment[];
  /**
   * The annotations removed with their parent. A child written in this
   * change also has its own record, which takes precedence.
   */
  readonly removed: ReadonlyArray<SyncShown & { readonly key: SyncKey }>;
  /** The annotations an undo brought back with the one it named: no record of their own. */
  readonly restored: readonly SyncKey[];
  /**
   * What the annotations a delete named linked to: where it deleted a
   * popup, another popup that waits for that place may now show.
   */
  readonly unlinked: readonly SyncKey[];
}

/**
 * The records of one local change, from its events:
 *
 * - each annotation made, changed or deleted is one record, its whole
 *   state, under its key; a change that writes one annotation twice sends
 *   its last state;
 * - an annotation made gets a key the engine mints: its `/NM` when the
 *   engine minted that too, else a name of its own, so two devices never
 *   make two annotations under one key, whatever names an app gives;
 * - a key never changes: a new `/NM`, or none, is a change like any other
 *   under the same key, and what links to the annotation stays linked;
 * - a delete is a record for the annotation it names only, with whose
 *   annotation it was; what went with it waits for it on every device,
 *   and comes back with it;
 * - an undo of a delete is a record for the annotation it names; what came
 *   back with it follows from its own records;
 * - a popup that wrote its note's open flag sends the note's record too,
 *   since the flag travels in the note's record only;
 * - widgets, stacking order and whole-document changes send nothing.
 *
 * Each record's revision is one more than the highest `n` the device has
 * seen for its key.
 */
export function recordsOf(
  events: readonly DocumentEvent[],
  state: SyncState,
  context: SyncLocalContext,
): SyncLocalChange {
  const written = localWritesOf(events, context, (ref) => context.annotationOf(ref));
  const shownOf = (annotation: Annotation): SyncShown => ({
    data: syncAnnotationOf(annotation, written.keyOf, (ref) => context.annotationOf(ref)),
    resources: context.resourcesOf(annotation),
  });
  const records: SyncRecord[] = [...written.latest].map(([text, { key, annotation, owner }]) => {
    const rev = nextSyncRevision(highestSeenOf(state, text), context.session);
    if (!annotation) {
      return {
        type: 'annotation',
        key,
        rev,
        data: null,
        ...(owner ? { owner } : {}),
        resources: {},
      };
    }
    return { type: 'annotation', key, rev, ...shownOf(annotation) };
  });
  return {
    records,
    keys: written.keys,
    removed: [...written.removed.values()].map(({ key, annotation }) => ({
      key,
      ...shownOf(annotation),
    })),
    restored: [...written.restored.values()],
    unlinked: [...written.unlinked.values()],
  };
}

/** What a local change wrote, by key, before any record is made of it (see {@link recordsOf}). */
interface SyncLocalWrites {
  /**
   * Each key the change wrote, in the order of its last write: the
   * annotation as the change left it, or `null` for a delete, with whose
   * annotation it was.
   */
  readonly latest: ReadonlyMap<
    string,
    {
      readonly key: SyncKey;
      readonly annotation: Annotation | null;
      readonly owner: SyncOwner | null;
    }
  >;
  /** The keys the change gave or took. */
  readonly keys: readonly SyncKeyAssignment[];
  /** By key string, the annotations a delete removed with the one it named. */
  readonly removed: ReadonlyMap<string, { readonly key: SyncKey; readonly annotation: Annotation }>;
  /** By key string, the annotations an undo brought back with the one it named. */
  readonly restored: ReadonlyMap<string, SyncKey>;
  /** By key string, what the annotations a delete named linked to. */
  readonly unlinked: ReadonlyMap<string, SyncKey>;
  /** The key an annotation has after the change, or had when it was last in the document. */
  keyOf(ref: AnnotationRef): SyncKey | null;
}

type KeyContext = Pick<SyncLocalContext, 'keyOf' | 'engineMintedName' | 'mintName'>;

/** After a base change only ref/key lookups survive. The events supply all the data they need. */
export function localKeyAssignmentsOf(
  events: readonly DocumentEventInit[],
  context: KeyContext,
): readonly SyncKeyAssignment[] {
  return localWritesOf(events, context).keys;
}

/** Use the same key rules for local edits whether or not the document can exchange records. */
function localWritesOf(
  events: readonly (DocumentEvent | DocumentEventInit)[],
  context: KeyContext & Pick<SyncLocalContext, 'noteChangedByPopup'>,
  annotationOf?: SyncLocalContext['annotationOf'],
): SyncLocalWrites {
  // A removed annotation keeps its key for the links of what waits for it.
  const assigned = new Map<string, { ref: AnnotationRef; key: SyncKey }>();
  const gone = new Map<string, AnnotationRef>();
  const keyOf = (ref: AnnotationRef): SyncKey | null =>
    assigned.get(annotationKey(ref))?.key ?? context.keyOf(ref);
  const assign = (ref: AnnotationRef, key: SyncKey) => {
    assigned.set(annotationKey(ref), { ref, key });
    gone.delete(annotationKey(ref));
  };
  const remove = (ref: AnnotationRef) => gone.set(annotationKey(ref), ref);

  // A delete keeps whose annotation it removed.
  const latest = new Map<
    string,
    { key: SyncKey; annotation: Annotation | null; owner: SyncOwner | null }
  >();
  const write = (key: SyncKey, annotation: Annotation | null, owner: SyncOwner | null = null) => {
    const text = encodeSyncKey(key);
    latest.delete(text);
    latest.set(text, { key, annotation, owner });
  };
  const removed = new Map<string, { key: SyncKey; annotation: Annotation }>();
  const restored = new Map<string, SyncKey>();
  const unlinked = new Map<string, SyncKey>();

  // A popup's shared open flag travels on the note. Undoing a move
  // can change the note the popup just left.
  const writeNote = (ref: AnnotationRef) => {
    const note = annotationOf?.(ref);
    if (note?.subtype !== 'text') return;
    const key = keyOf(ref);
    if (key) write(key, note);
  };

  for (const event of events) {
    switch (event.type) {
      case 'annotations.created': {
        const { annotation } = event;
        if (!isSynced(annotation)) break;
        const name =
          annotation.nm !== null && context.engineMintedName(annotation.ref, annotation.nm)
            ? annotation.nm
            : context.mintName();
        const key: SyncKey = { kind: 'named', page: annotation.ref.page, name };
        assign(annotation.ref, key);
        if (!annotationOf) break;
        write(key, annotation);
        if (annotation.subtype === 'popup') {
          const note = context.noteChangedByPopup?.(annotation.ref);
          if (note) writeNote(note);
        }
        break;
      }
      case 'annotations.updated': {
        if (!annotationOf) break;
        const { annotation } = event;
        const current = isSynced(annotation) ? keyOf(annotation.ref) : null;
        if (!current) break;
        write(current, annotation);
        if (annotation.subtype === 'popup') {
          for (const ref of event.meta.changedRefs) {
            if (annotationKey(ref) === annotationKey(annotation.ref)) continue;
            writeNote(ref);
          }
        }
        break;
      }
      case 'annotations.deleted': {
        const [named, ...members] = event.deleted;
        const key = named ? keyOf(named) : null;
        if (!named || !key) break;
        remove(named);
        for (const ref of members) remove(ref);
        if (!annotationOf) break;
        const deleted = annotationOf(named);
        write(key, null, deleted ? syncOwnerOf(deleted) : null);
        for (const link of deleted ? linksOf(deleted, keyOf) : []) {
          unlinked.set(encodeSyncKey(link), link);
        }
        for (const ref of members) {
          const member = keyOf(ref);
          const data = annotationOf(ref);
          if (!member || !data) continue;
          removed.set(encodeSyncKey(member), { key: member, annotation: data });
          restored.delete(encodeSyncKey(member));
        }
        break;
      }
      case 'annotations.restored': {
        const [named, ...members] = event.annotations;
        const key = named && isSynced(named) ? keyOf(named.ref) : null;
        if (!named || !key) break;
        if (annotationOf) write(key, named);
        assign(named.ref, key);
        for (const member of members) {
          const memberKey = keyOf(member.ref);
          if (!memberKey) continue;
          assign(member.ref, memberKey);
          if (!annotationOf) continue;
          restored.set(encodeSyncKey(memberKey), memberKey);
          removed.delete(encodeSyncKey(memberKey));
        }
        break;
      }
      default:
        break;
    }
  }

  return {
    latest,
    keys: [
      // Remember even a new child's key before releasing its ref, so undo
      // can bring the child back under the same key.
      ...assigned.values(),
      ...[...gone.values()].map((ref) => ({ ref, key: null })),
    ],
    removed,
    restored,
    unlinked,
    keyOf,
  };
}

/** The keys of what `annotation` links to: what it replies to, and the annotation a popup shows. */
function linksOf(annotation: Annotation, keyOf: (ref: AnnotationRef) => SyncKey | null): SyncKey[] {
  const links = [annotation.reply?.to, annotation.subtype === 'popup' ? annotation.parent : null];
  return links.flatMap((ref) => {
    const key = ref ? keyOf(ref) : null;
    return key ? [key] : [];
  });
}

/**
 * `annotation` as a record carries it: without its ref, its links by key,
 * and without the facts another record carries: a note's `popup`, and the
 * open flag of a note's popup.
 */
export function syncAnnotationOf(
  annotation: Annotation,
  keyOf: (ref: AnnotationRef) => SyncKey | null,
  annotationOf: (ref: AnnotationRef) => Annotation | null,
): SyncAnnotation {
  const { ref: _ref, popup: _popup, reply, ...rest } = annotation;
  const replyTo = reply ? keyOf(reply.to) : null;
  const data: Record<string, unknown> = {
    ...rest,
    reply: reply && replyTo ? { to: replyTo, type: reply.type } : null,
  };
  if (annotation.subtype === 'popup') {
    data.parent = annotation.parent ? keyOf(annotation.parent) : null;
    const shows = annotation.parent ? annotationOf(annotation.parent) : null;
    if (shows?.subtype === 'text') delete data.open;
  }
  return data as SyncAnnotation;
}

/** Whether an annotation of this kind travels in sync: widgets travel with their field. */
function isSynced(annotation: Annotation): boolean {
  return annotation.subtype !== 'widget' && annotation.subtype !== 'unsupported';
}
