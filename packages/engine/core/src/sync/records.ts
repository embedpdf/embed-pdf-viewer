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
import type { DocumentEvent } from '../events/DocumentEvent';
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
  /** A key name for an annotation made without a `/NM`; it stays in the records only. */
  mintName(): string;
  /**
   * An annotation as the document holds it after the change; one that is
   * gone, as it was when it was last in the document. A popup brought back
   * without its note needs its note's kind: a note's popup sends no open
   * flag.
   */
  annotationOf(ref: AnnotationRef): Annotation | null;
  /** The annotations whose `reply.to`, or popup `parent`, is `ref`, after the change. */
  linkedTo(ref: AnnotationRef): readonly AnnotationRef[];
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
  /** The keys the change gave or took: an annotation made, renamed or removed. */
  readonly keys: readonly SyncKeyAssignment[];
  /**
   * The annotations a delete removed with the one it named: no record of
   * their own, they wait for it, with their data.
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
 * - a delete is a record for the annotation it names only, with whose
 *   annotation it was; what went with it waits for it on every device,
 *   and comes back with it;
 * - an undo of a delete is a record for the annotation it names; what came
 *   back with it follows from its own records;
 * - a rename is a delete of the old key and a record under the new one,
 *   and the annotations that link to it are sent again linking to the new
 *   key; removing a name keeps the key. A `base` key never changes;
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

  for (const event of events) {
    switch (event.type) {
      case 'annotations.created': {
        const { annotation } = event;
        if (!isSynced(annotation)) break;
        const name = annotation.nm ?? context.mintName();
        const key: SyncKey = { kind: 'named', page: annotation.ref.page, name };
        assign(annotation.ref, key);
        write(key, annotation);
        break;
      }
      case 'annotations.updated': {
        const { annotation } = event;
        const current = isSynced(annotation) ? keyOf(annotation.ref) : null;
        if (!current) break;
        if (current.kind === 'named' && annotation.nm !== null && annotation.nm !== current.name) {
          write(current, null, syncOwnerOf(annotation));
          const renamed: SyncKey = { kind: 'named', page: current.page, name: annotation.nm };
          assign(annotation.ref, renamed);
          write(renamed, annotation);
          for (const ref of context.linkedTo(annotation.ref)) {
            const linked = keyOf(ref);
            const data = context.annotationOf(ref);
            if (linked && data) write(linked, data);
          }
        } else {
          write(current, annotation);
        }
        const note = sharedOpenNoteOf(annotation, event.meta.changedRefs, context);
        const noteKey = note ? keyOf(note.ref) : null;
        if (note && noteKey) write(noteKey, note);
        break;
      }
      case 'annotations.deleted': {
        const [named, ...members] = event.deleted;
        const key = named ? keyOf(named) : null;
        if (!named || !key) break;
        const deleted = context.annotationOf(named);
        write(key, null, deleted ? syncOwnerOf(deleted) : null);
        for (const link of deleted ? linksOf(deleted, keyOf) : []) {
          unlinked.set(encodeSyncKey(link), link);
        }
        remove(named);
        for (const ref of members) {
          const member = keyOf(ref);
          const data = context.annotationOf(ref);
          remove(ref);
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
        write(key, named);
        assign(named.ref, key);
        for (const member of members) {
          const memberKey = keyOf(member.ref);
          if (!memberKey) continue;
          assign(member.ref, memberKey);
          restored.set(encodeSyncKey(memberKey), memberKey);
          removed.delete(encodeSyncKey(memberKey));
        }
        break;
      }
      default:
        break;
    }
  }

  const shownOf = (annotation: Annotation): SyncShown => ({
    data: syncAnnotationOf(annotation, keyOf, (ref) => context.annotationOf(ref)),
    resources: context.resourcesOf(annotation),
  });
  const records: SyncRecord[] = [...latest].map(([text, { key, annotation, owner }]) => {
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
    keys: [
      ...[...assigned].flatMap(([text, assignment]) => (gone.has(text) ? [] : [assignment])),
      ...[...gone.values()].map((ref) => ({ ref, key: null })),
    ],
    removed: [...removed.values()].map(({ key, annotation }) => ({ key, ...shownOf(annotation) })),
    restored: [...restored.values()],
    unlinked: [...unlinked.values()],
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

/**
 * The note whose open flag a popup's update wrote: a note and its popup
 * share one `/Open`, and the update names the note among what it changed.
 */
function sharedOpenNoteOf(
  annotation: Annotation,
  changedRefs: readonly AnnotationRef[],
  context: SyncLocalContext,
): Annotation | null {
  if (annotation.subtype !== 'popup' || !annotation.parent) return null;
  const parentKey = annotationKey(annotation.parent);
  if (!changedRefs.some((ref) => annotationKey(ref) === parentKey)) return null;
  const note = context.annotationOf(annotation.parent);
  return note?.subtype === 'text' ? note : null;
}
