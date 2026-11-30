/**
 * Editing existing annotations with the pointer: the press that picks what to
 * do (select, move, resize, rotate, drag a caption or a leader) and the moves
 * that preview it. The release commits it (edit-commit.ts).
 */
import { anchoredGeometry, anchorModeOf } from '../anchor';
import {
  DEFAULT_CHROME_GEOMETRY,
  geomDragHandle,
  geomHandles,
  geomRotation,
  groupResizeAnchor,
  groupResizeBox,
} from '../geometry';
import { groupMembers } from '../group';
import { canMove, hitTest } from '../hit';
import { distanceLeaderLength, measurementOf } from '../measurement';
import { moveMeasurementCaption } from '../measurement-shape';
import { shapeOf, styleOf } from '../record';
import {
  normalizeDeg,
  rectCornerPoints,
  rectHandlePoint,
  unionRect,
  type RectHandle,
} from '../rect';
import { annotationSelectionFrame } from '../selection';
import { computeMoveSnap } from '../snap';
import type { Draft, Effect, Id, Model, Point, PointerInput } from '../types';
import { sub } from './changes';
import { editUp } from './edit-commit';
import {
  clampMoveDelta,
  clampPointToBox,
  deltaOnPage,
  editDraftPage,
  fractionOnPage,
  viewOf,
} from './page-bound';

const RAD2DEG = 180 / Math.PI;

/** The signed CW angle (deg) of `point` relative to `pivot`, in page space (y-down). */
const angleAt = (pivot: Point, point: Point): number =>
  Math.atan2(point.y - pivot.y, point.x - pivot.x) * RAD2DEG;

/** Shortest signed arc from `from` to `to` (deg), in (-180, 180]. */
const arcTo = (from: number, to: number): number => ((to - from + 540) % 360) - 180;

/**
 * The live rotation of a rotate draft, snapping applied — the one angle rule
 * shared by the preview (`effectiveGeometry`), the commit (`editUp`) and the angle chip,
 * so they can never disagree. The selection's absolute angle (a single member's
 * `rot` + the raw pointer delta; a group's raw delta from 0) locks onto the
 * configured angles within the threshold; `free` (shift held) bypasses.
 * `delta` is what `geomRotateAbout` applies; `angle` is what the chip shows.
 */
export function rotateDraftDelta(
  model: Model,
  draft: Extract<Draft, { kind: 'rotate' }>,
): { delta: number; angle: number; snapped: boolean } {
  const raw = angleAt(draft.pivot, draft.current) - angleAt(draft.pivot, draft.start);
  const one = draft.ids.length === 1 ? model.byId[draft.ids[0]] : null;
  // The absolute angle is read off the projected geometry (identity when
  // un-flagged): the chip and the snap targets speak about what the user sees
  // — a noRotate shape's on-screen tilt, not its stored one.
  const base = one
    ? geomRotation(anchoredGeometry(shapeOf(one.annotation), anchorModeOf(one), draft.view))
    : 0;
  const angle = normalizeDeg(base + raw);
  if (!model.snap.rotation || draft.free) return { delta: raw, angle, snapped: false };
  for (const target of model.snap.rotationAngles) {
    const adjust = arcTo(angle, normalizeDeg(target));
    if (Math.abs(adjust) <= model.snap.rotationThresholdDeg)
      return { delta: raw + adjust, angle: normalizeDeg(target), snapped: true };
  }
  return { delta: raw, angle, snapped: false };
}

/** A group resize is isotropic (uniform) when any selected member is rotated —
 *  an off-axis scale across a rotated rect+rot is a shear it can't represent. A
 *  vertex member's advisory `rot` counts (preserves obbFromTheta + reset). */
const selectionHasRotation = (model: Model, ids: Id[]): boolean =>
  ids.some((id) => {
    const record = model.byId[id];
    return !!record && geomRotation(shapeOf(record.annotation)) !== 0;
  });

export function editPointer(
  model: Model,
  phase: 'down' | 'move' | 'up',
  input: PointerInput,
): [Model, Effect[]] {
  if (phase === 'down') return editDown(model, input);
  if (phase === 'move') return model.draft ? editMove(model, input) : [model, []];
  return model.draft ? editUp(model) : [model, []];
}

export function editDown(model: Model, input: PointerInput): [Model, Effect[]] {
  // `pageBox` + `chrome` reach the hit-test so the page-bound rotate knob
  // (flipped / clamped near an edge) is grabbed exactly where the chrome drew
  // it, with the caller's (screen-constant) grab zones. The view env rides
  // along so screen-anchored annotations are grabbed where they're painted.
  const hit = hitTest(
    model,
    input.page,
    input.point,
    input.chrome ?? DEFAULT_CHROME_GEOMETRY,
    model.hitMargin / (input.scale || 1),
    input.pageBox,
    input.inert,
    viewOf(input),
  );
  if (hit.kind === 'handle' && hit.handle === 'caption') {
    return [
      {
        ...model,
        draft: { kind: 'caption', id: hit.id, start: input.point, delta: { x: 0, y: 0 } },
      },
      [],
    ];
  }
  if (hit.kind === 'handle' && (hit.handle === 'leader-start' || hit.handle === 'leader-end')) {
    return [
      {
        ...model,
        draft: { kind: 'leader', id: hit.id, start: input.point, delta: 0 },
      },
      [],
    ];
  }
  if (hit.kind === 'handle') {
    // The handle gesture runs in view space: `base` is the projected geometry
    // the user grabbed (identity for un-flagged annotations), and the commit
    // maps the result back via `unanchoredGeometry` with the same captured view.
    const record = model.byId[hit.id];
    const view = viewOf(input);
    const base = anchoredGeometry(shapeOf(record.annotation), anchorModeOf(record), view);
    return [
      {
        ...model,
        draft: {
          kind: 'handle',
          id: hit.id,
          handle: hit.handle,
          base,
          current: base,
          start: input.point,
          ...(view ? { view } : {}),
        },
      },
      [],
    ];
  }
  if (hit.kind === 'rotate') {
    const view = viewOf(input);
    return [
      {
        ...model,
        draft: {
          kind: 'rotate',
          ids: hit.ids,
          pivot: hit.pivot,
          start: input.point,
          current: input.point,
          ...(view ? { view } : {}),
        },
      },
      [],
    ];
  }
  if (hit.kind === 'group-handle') {
    const view = viewOf(input);
    return [
      {
        ...model,
        draft: {
          kind: 'group',
          op: 'resize',
          ids: hit.ids,
          handle: hit.handle,
          anchor: groupResizeAnchor(hit.box, hit.handle),
          base: hit.box,
          current: hit.box,
          start: input.point,
          ...(view ? { view } : {}),
        },
      },
      [],
    ];
  }
  if (hit.kind === 'annot') {
    // A hit on any member acts on the whole group — select/toggle/drag as a unit.
    const grp = groupMembers(model, hit.id);
    const inSel = model.selected.includes(hit.id);
    const selected = input.shift
      ? inSel
        ? model.selected.filter((selectedId) => !grp.includes(selectedId)) // shift+click a member → drop the group
        : [...model.selected, ...grp.filter((memberId) => !model.selected.includes(memberId))]
      : inSel
        ? model.selected
        : grp;
    // Only arm a move gesture if every selected annotation can move; an anchored
    // kind (markup/caret) still selects, it just won't drag.
    const movable = selected.length > 0 && selected.every((id) => canMove(model, id));
    const draft: Draft | null = movable
      ? { kind: 'move', ids: selected, start: input.point, delta: { x: 0, y: 0 }, guides: [] }
      : null;
    return [{ ...model, selected, draft }, []];
  }
  return [{ ...model, selected: [] }, []]; // empty (the handler usually pre-empts via 'deselect')
}

/**
 * Where a dragged point that was at `from` when the press landed at `start`
 * is now: as far from `from` as the pointer has travelled, and no further
 * past the page's edge than `from` itself. The pointer may be past the edge,
 * so its travel is taken first and the point it gives is bounded after, by
 * the page grown to hold `from`. A point that starts past the edge then
 * stays where it is while the pointer has not travelled, so a gesture
 * replayed to its press point puts everything back; it can come onto the
 * page, and it never goes further out.
 */
const pointAfterTravel = (from: Point, start: Point, input: PointerInput): Point =>
  clampPointToBox(
    { x: from.x + input.point.x - start.x, y: from.y + input.point.y - start.y },
    input.pageBox && unionRect([...rectCornerPoints(input.pageBox), from]),
  );

export function editMove(model: Model, input: PointerInput): [Model, Effect[]] {
  const draft = model.draft!;
  // Foreign coordinate frame (see the page-bound gesture rules above) — ignore.
  const home = editDraftPage(model, draft);
  if (home != null && input.page.objectNumber !== home.objectNumber) return [model, []];
  if (draft.kind === 'move') {
    const view = viewOf(input);
    const raw = clampMoveDelta(
      model,
      draft.ids,
      sub(input.point, draft.start),
      input.pageBox,
      view,
    );
    if (!model.snap.alignment || input.shift)
      return [{ ...model, draft: { ...draft, delta: raw, guides: [] } }, []];
    // Snap guides read stored geometry (an anchored mover aligns by its /Rect
    // box) — a deliberate simplification; the clamp above is view-exact.
    const snap = computeMoveSnap(
      model,
      draft.ids,
      input.page,
      raw,
      // Screen pixels to page units at this sample's view.
      model.snap.alignmentThresholdPx / (input.scale || 1),
      input.pageBox,
    );
    // A snap adjusts by ≤ threshold, but never past the page edge: re-clamp, and
    // drop the guide on an axis the clamp took back (its line would be a lie).
    const delta = clampMoveDelta(model, draft.ids, snap.delta, input.pageBox, view);
    const guides = snap.guides.filter((guide) =>
      guide.axis === 'x' ? delta.x === snap.delta.x : delta.y === snap.delta.y,
    );
    return [{ ...model, draft: { ...draft, delta, guides } }, []];
  }
  const point = clampPointToBox(input.point, input.pageBox);
  // A reshaping gesture stops where the annotation would reach past the page
  // (see `fractionOnPage`): the pointer's clamp alone lets a dimension line,
  // a caption or an arrowhead built out from it leave the page.
  if (draft.kind === 'leader') {
    const record = model.byId[draft.id];
    const geometry = shapeOf(record.annotation);
    const measure = measurementOf(record.annotation);
    const wanted =
      distanceLeaderLength(geometry, point) - distanceLeaderLength(geometry, draft.start);
    if (measure?.intent !== 'line-dimension')
      return [{ ...model, draft: { ...draft, delta: wanted } }, []];
    const length = measure.leader?.length ?? 0;
    const fraction = fractionOnPage(input.pageBox, (part) => {
      const leader = { ...measure.leader, length: length + wanted * part };
      return annotationSelectionFrame(record, undefined, { measure: { ...measure, leader } })
        .corners;
    });
    return [{ ...model, draft: { ...draft, delta: wanted * fraction } }, []];
  }
  if (draft.kind === 'caption') {
    const record = model.byId[draft.id];
    const geometry = shapeOf(record.annotation);
    const measure = measurementOf(record.annotation);
    const style = styleOf(record.annotation);
    const wanted = sub(point, draft.start);
    const delta = !measure
      ? wanted
      : deltaOnPage(input.pageBox, wanted, (moved) => {
          const caption = moveMeasurementCaption(geometry, measure, moved, style);
          return annotationSelectionFrame(record, undefined, caption).corners;
        });
    return [{ ...model, draft: { ...draft, delta } }, []];
  }
  if (draft.kind === 'handle') {
    // The handle's own point on the base (what the view shows), a box's
    // corner or side or a vertex, moves as far as the pointer has travelled
    // since the press, so it never jumps to the pointer. The travel is the
    // pointer's own, past the page's edge too, and the point it gives is
    // what stays on the page: a press beside the handle still takes the
    // point all the way to the edge. A draft without the press point takes
    // the pointer.
    const record = model.byId[draft.id];
    const from = geomHandles(draft.base).find((handle) => handle.id === draft.handle)?.at ?? point;
    const to = draft.start ? pointAfterTravel(from, draft.start, input) : point;
    const draggedBy = (delta: Point) =>
      geomDragHandle(draft.base, draft.handle, { x: from.x + delta.x, y: from.y + delta.y });
    const delta = deltaOnPage(input.pageBox, sub(to, from), (moved) => {
      const geometry = draggedBy(moved);
      return annotationSelectionFrame(record, undefined, { geometry }).corners;
    });
    return [{ ...model, draft: { ...draft, current: draggedBy(delta) } }, []];
  }
  // Rotation reads the pointer as an angle about the pivot — the raw point is
  // valid (and better) outside the page; the geometry itself never translates.
  // `free` (shift) records the snap bypass for this sample.
  if (draft.kind === 'rotate')
    return [{ ...model, draft: { ...draft, current: input.point, free: input.shift } }, []];
  if (draft.kind === 'group') {
    const iso = selectionHasRotation(model, draft.ids);
    // The handle's point on the group box moves as far as the pointer has
    // travelled since the press, as a single box's does.
    const from = rectHandlePoint(draft.base, draft.handle as RectHandle);
    const to = draft.start ? pointAfterTravel(from, draft.start, input) : point;
    return [
      {
        ...model,
        draft: { ...draft, current: groupResizeBox(draft.base, draft.handle, to, iso) },
      },
      [],
    ];
  }
  return [model, []];
}
