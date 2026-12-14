import {
  EngineError,
  EngineErrorCode,
  annotationKey,
  encodeSyncKey,
  manifestBytesOf,
  type Annotation,
  type AnnotationRef,
  type ChangeItem,
  type PdfCoordinates,
  type SyncRecord,
  type SyncShown,
} from '@embedpdf/engine-core/runtime';
import { NULL_PTR, type PdfRuntimeModule, type Ptr } from '@embedpdf/engine-runtime';

import type { SyncSessionView } from './SyncSessionView';
import type { SyncPlanWriteInput } from './writeSyncPlan';
import type { DocumentSession } from '../../../document-session/DocumentSession';
import { bytesEqual } from '../../../shared/bytesEqual';
import {
  openAnnotRaw,
  resolveAnnotIndexRaw,
} from '../../annotations/internal/identity/resolveAnnotIndexRaw';
import { annotationMutationMeta } from '../../annotations/internal/mutations/annotationMutationMeta';
import { readAnnotBoolean } from '../../annotations/internal/read/annotationReadPrimitives';
import { readLinkedAnnotationRef } from '../../annotations/internal/read/readAnnotationRelationship';
import {
  applyReorder,
  familyOrder,
  planReorder,
  readPageStack,
} from '../../annotations/internal/stackingOrder';
import { promoteInlineAnnotations } from '../../annotations/internal/write/promoteInlineAnnotations';
import { writeLinkedOpen } from '../../annotations/internal/write/writeAnnotationRelationship';
import { RawAnnotationReader } from '../../annotations/RawAnnotationReader';
import {
  exportAnnots,
  exportDict,
  importAnnots,
  importDict,
} from '../../changes/internal/captures';
import { readPopupLink, restorePopupLink } from '../../changes/internal/popupLinks';

/** An edit replaces a dictionary. Deletion also removes the page's entry. */
export interface SyncOriginal {
  readonly ref: AnnotationRef;
  /** Only a key without a confirmed row can fall back to the file's dictionary. */
  readonly file?: {
    readonly shown: SyncShown;
    readonly manifestBytes: number;
    readonly objectNumber: number;
    readonly dictionary: Uint8Array;
  };
  readonly removed?: {
    readonly capture: Uint8Array;
    readonly positions: ReadonlyMap<string, number>;
  };
}

export function captureFileOriginal(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  ref: AnnotationRef,
  view: SyncSessionView,
  key: string,
): NonNullable<SyncOriginal['file']> {
  if (ref.kind === 'baseIndex') promoteInlineAnnotations(runtime, session, ref.page.objectNumber);
  const shown = view.shownOf(key);
  if (!shown) throw new EngineError(EngineErrorCode.Unknown, `sync: cannot capture ${key}`);
  const docPtr = session.requireDocPtr();
  const number =
    ref.kind === 'objectNumber'
      ? ref.objectNumber
      : runtime.fn.EPDFLayer_GetBirthObjectNumber(docPtr, ref.page.objectNumber, ref.baseIndex);
  return {
    shown,
    manifestBytes: manifestBytesOf(shown),
    objectNumber: number,
    dictionary: exportDict(runtime, docPtr, number, ['AP', 'FS']),
  };
}

/** All outstanding deletions on a page share the order before the first
 * one. The capture holds the member as it left, including provisional edits. */
export function captureRemovals(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  originals: Map<string, SyncOriginal>,
  members: readonly Annotation<PdfCoordinates>[],
  view: SyncSessionView,
): void {
  let positions: ReadonlyMap<string, number> | undefined;
  for (const { ref } of members) {
    const key = view.shownKeyOf(ref);
    if (!key) continue;
    // A confirmed row supplies the values, but only the PDF knows the object
    // number and the position that earlier undo entries still refer to.
    const original = originals.get(key) ?? { ref };
    if (!positions) {
      for (const saved of originals.values()) {
        if (saved.removed && saved.ref.page.objectNumber === ref.page.objectNumber) {
          positions = saved.removed.positions;
          break;
        }
      }
      if (!positions) {
        const order = familyOrder(readPageStack(runtime, session, ref.page), 'annotations');
        positions = new Map(order.map((entry, index) => [annotationKey(entry), index]));
      }
    }
    const { pageIndex, index } = resolveAnnotIndexRaw(runtime, session, ref);
    const capture = exportAnnots(runtime, session.requireDocPtr(), pageIndex, [index]);
    originals.set(key, { ...original, removed: { capture, positions } });
  }
}

function same(left: AnnotationRef | null, right: AnnotationRef | null): boolean {
  return (left && annotationKey(left)) === (right && annotationKey(right));
}

/** Install only this key. Other annotations can have moved, disappeared or acquired new refs. */
export function restoreOriginal(
  input: SyncPlanWriteInput,
  record: SyncRecord,
): ChangeItem<PdfCoordinates> | null {
  const { runtime, session, view, table, signal } = input;
  const key = encodeSyncKey(record.key);
  const original = table.originalOf(key);
  if (!original) throw new EngineError(EngineErrorCode.Unknown, `sync: missing original of ${key}`);
  const { ref, file } = original;
  if (record.rev.n === 0 && !file)
    throw new EngineError(EngineErrorCode.Unknown, `sync: missing file dictionary of ${key}`);
  const { page } = ref;
  const docPtr = session.requireDocPtr();
  const current = table.refOfKey(key);
  if (current && !same(current, ref)) {
    throw new EngineError(EngineErrorCode.Conflict, `sync: another object holds ${key}`);
  }
  // A local undo can put the original back before either answer arrives.
  const matchesOriginal = () =>
    file &&
    bytesEqual(file.dictionary, exportDict(runtime, docPtr, file.objectNumber, ['AP', 'FS']));
  if (current && matchesOriginal()) return null;
  const before = current && view.read(current);
  const popup = before?.popup ?? null;
  const previous = before?.subtype === 'popup' ? before.parent : null;
  if (!current) {
    if (!original.removed)
      throw new EngineError(EngineErrorCode.Unknown, `sync: missing capture of ${key}`);
    const { pageIndex } = session.resolvePageRef(page);
    importAnnots(runtime, docPtr, pageIndex, original.removed.capture);
    input.assign([{ ref, key: record.key }]);
    restorePosition(input, ref, original.removed.positions);
  }
  // A delete after an edit captured the provisional dictionary with its membership.
  if (file && record.rev.n === 0 && (current || !matchesOriginal())) {
    importDict(runtime, docPtr, file.dictionary);
  }

  const changed = [ref];
  const data = record.data!;
  const target = (link: typeof record.key) => {
    const found = table.refOfKey(encodeSyncKey(link));
    if (!found) throw new EngineError(EngineErrorCode.Unknown, `sync: missing target of ${key}`);
    return found;
  };
  const ptr = openAnnotRaw(runtime, session, ref);
  try {
    // The parent owns /Open. A popup has no independent copy of this flag in sync.
    if (data.subtype === 'popup') {
      const parent = data.parent && target(data.parent);
      if (previous && !same(previous, parent)) {
        const link = readPopupLink(runtime, session, previous);
        if (same(link.popup, ref)) {
          restorePopupLink(runtime, session, { parent: previous, popup: null }, link);
          changed.push(previous);
        }
      }
      if (parent) {
        const link = readPopupLink(runtime, session, parent);
        if (!same(link.popup, ref)) {
          restorePopupLink(runtime, session, { parent, popup: ref }, link);
          changed.push(parent);
        }
        setTarget(runtime, session, ptr, 'Parent', parent);
        if (link.open !== undefined) {
          const open = readAnnotBoolean(runtime.fn, runtime.mem, ptr, 'Open') ?? false;
          const desired = link.open ?? false;
          if (open !== desired) writeLinkedOpen(runtime, session, ref, desired, false);
        }
      }
    } else {
      // /Popup belongs to the live child's placement. Even a dangling original
      // pointer must be cleared when the child was deleted independently.
      setTarget(runtime, session, ptr, 'Popup', popup);
      const linked = popup && view.read(popup);
      if (linked?.subtype === 'popup' && data.subtype === 'text' && linked.open !== data.open) {
        writeLinkedOpen(runtime, session, linked.ref, data.open, false);
        changed.push(linked.ref);
      }
    }
    if (data.reply) setTarget(runtime, session, ptr, 'IRT', target(data.reply.to));
  } finally {
    runtime.fn.FPDFPage_CloseAnnot(ptr);
  }
  session.invalidateDerived();
  view.forget(page.objectNumber);
  const annotation = new RawAnnotationReader(runtime, session, input.fonts)
    .listOne(page.objectNumber, signal, 'annotations')
    .annotations.find((item) => same(item.ref, ref));
  if (!annotation) throw new EngineError(EngineErrorCode.Unknown, `sync: failed to restore ${key}`);
  const meta = annotationMutationMeta(session.writeStamp(), page.objectNumber, changed);
  return current
    ? {
        type: 'annotations.update',
        page,
        annotation,
        meta,
        appearance: { action: 'restored', changed: true },
      }
    : { type: 'annotations.restore', page, annotations: [annotation], meta };
}

/** Two deletes can each capture position zero. Move only the restored
 * member if it landed on the wrong side of another annotation. */
function restorePosition(
  input: SyncPlanWriteInput,
  ref: AnnotationRef,
  positions: ReadonlyMap<string, number>,
): void {
  const { runtime, session } = input;
  const position = positions.get(annotationKey(ref));
  if (position === undefined) return;
  const stack = readPageStack(runtime, session, ref.page);
  const order = familyOrder(stack, 'annotations');
  const index = order.findIndex((member) => same(member, ref));
  let after: AnnotationRef | undefined;
  for (const [at, member] of order.entries()) {
    const other = positions.get(annotationKey(member));
    if (other === undefined) continue;
    if (at < index && other > position) {
      applyReorder(runtime, session, planReorder(stack, 'annotations', [ref], { before: member }));
      return;
    }
    if (at > index && other < position) after = member;
  }
  if (after) applyReorder(runtime, session, planReorder(stack, 'annotations', [ref], { after }));
}

function setTarget(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  ptr: Ptr,
  field: 'Popup' | 'Parent' | 'IRT',
  ref: AnnotationRef | null,
): void {
  if (ref) {
    const current = readLinkedAnnotationRef(
      runtime.fn,
      runtime.mem,
      session.requireDocPtr(),
      ptr,
      field,
      ref.page.objectNumber,
    );
    if (same(current, ref)) return;
  } else if (!runtime.fn.FPDFAnnot_HasKey(ptr, field)) return;
  const target = ref ? openAnnotRaw(runtime, session, ref) : NULL_PTR;
  try {
    if (!runtime.fn.EPDFAnnot_SetLinkedAnnot(ptr, field, target)) {
      throw new EngineError(EngineErrorCode.Unknown, `sync: failed to restore /${field}`);
    }
  } finally {
    if (target) runtime.fn.FPDFPage_CloseAnnot(target);
  }
}
