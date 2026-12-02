import type { PageRef } from '@embedpdf/engine-core/runtime';
import { annotationSelectionFrame, annotationTurnPivot } from './selection';
import {
  captionPainted,
  distanceCaptionHit,
  distanceHandles,
  distanceLayout,
  distancePainted,
  measurementOf,
} from './measurement';
import { measurementLayout } from './measurement-shape';
import {
  geomHandleLayout,
  geomHandles,
  geomPainted,
  placeRotateKnob,
  pointInQuad,
  rectHandlesFor,
} from './geometry';
import { cursorOnScreen, handleLayoutOf, RECT_HANDLES, rotatePoint, unionRect } from './rect';
import { groupCaps } from './group';
import { isSubstrateOnly } from './plane';
import { isTransformableByHand } from './editable';
import { annotInteractive, viewable } from './flags';
import { anchoredGeometry, anchoredStrokeWidth, anchorModeOf, type ViewEnv } from './anchor';
import { paintedNear, type PaintedPiece } from './painted';
import { markupPainted } from './scene';
import {
  type ModelAnnotation,
  type ChromeGeometry,
  type Cursor,
  type Handle,
  type Shape,
  type Id,
  type Model,
  type Rect,
  type Point,
} from './types';
import { kindOf, shapeOf, styleOf } from './record';
import { isInTurnedBox } from './shapes/box';

export type Target =
  | { kind: 'handle'; id: Id; handle: string; cursor: Cursor }
  // The rotate knob of the current selection (single shape or multi-target
  // group). `pivot` is the rotation centre the gesture turns about.
  | { kind: 'rotate'; ids: Id[]; pivot: Point }
  // A resize handle of the multi-target group box (the union box of the
  // selection). `box` is that union box; `ids` the members it scales.
  | { kind: 'group-handle'; ids: Id[]; handle: string; cursor: Cursor; box: Rect }
  | { kind: 'annot'; id: Id }
  | { kind: 'empty' };

/** Page annotation ids in paint order (back→front): text-layer markups first
 *  (always beneath), then every other kind, each group preserving creation
 *  z-order. The one z-order shared by rendering (`pageItems`) and hit-testing —
 *  and the one visibility cull: what `/F` hides (hidden / un-engaged noView)
 *  neither paints nor hits, so an invisible annotation can never eat a click.
 *  Conversation-plane annotations (replies, review-status states) are culled
 *  here too — dialogue lives in the comments UI, never on the page. */
export function paintOrder(model: Model, page: PageRef): Id[] {
  const pageObjectNumber = page.objectNumber;
  const markup: Id[] = [];
  const other: Id[] = [];
  for (const id of model.order) {
    const record = model.byId[id];
    if (!record || record.annotation.page.objectNumber !== pageObjectNumber) continue;
    if (!viewable(record.annotation, model.selected.includes(id))) continue;
    if (isSubstrateOnly(record)) continue;
    (kindOf(record.annotation).caps.paintsBeneath ? markup : other).push(id);
  }
  return [...markup, ...other];
}

/** Can this annotation be clicked to select? (`/F` interaction flags override
 *  all caps — hidden/noView/readOnly are inert; locked stays selectable, it
 *  just won't transform.) */
export const isSelectable = (model: Model, id: Id): boolean => {
  const record = model.byId[id];
  return !!record && annotInteractive(record) && kindOf(record.annotation).caps.selectable;
};

/** An anchored kind's quad geometry is bound to underlying text — never moved
 *  or resized. This is what lets one caps set serve both redaction shapes:
 *  area marks (rect geometry) keep their transforms, text marks (quads) are
 *  as fixed as classic markup. Markup kinds themselves have `movable: false`
 *  and never reach this gate. */
const textBound = (record: ModelAnnotation): boolean =>
  kindOf(record.annotation).caps.anchored && shapeOf(record.annotation).kind === 'quads';

/** Is this an annotation people move at all? Its kind moves, and it isn't
 *  bound to text. Whether it can be moved now is {@link canMove}. */
export const isMovable = (record: ModelAnnotation): boolean =>
  kindOf(record.annotation).caps.movable && !textBound(record);

/** Can this annotation be dragged by its body to move? (`locked` and the
 *  session's `editable` rule freeze it.) */
export const canMove = (model: Model, id: Id): boolean => {
  const record = model.byId[id];
  return !!record && isTransformableByHand(model, record) && isMovable(record);
};

/** Does this kind expose drag handles (box resize or per-vertex)? Only
 *  `locked`, inert `/F` states and the `editable` rule suppress them at runtime — a
 *  screen-anchored body keeps its handles: `noZoom`/`noRotate` exempt it from
 *  the display transform, they don't freeze its size or vertices. */
const hasHandles = (model: Model, record: ModelAnnotation): boolean => {
  if (!isTransformableByHand(model, record) || textBound(record)) return false;
  const caps = kindOf(record.annotation).caps;
  return caps.resizable || caps.vertexEditable;
};

/** The geometry a pointer actually meets: the anchored (screen-constant)
 *  projection for `noZoom`/`noRotate` annotations, the stored geom otherwise.
 *  The same projection `pageItems` renders, so click matches paint. */
const hitGeomOf = (record: ModelAnnotation, view: ViewEnv | undefined): Shape =>
  anchoredGeometry(shapeOf(record.annotation), anchorModeOf(record), view);

/**
 * What an annotation paints where the pointer meets it (`painted.ts`): its
 * shape's pieces, projected as a screen-anchored body shows at `view`, and a
 * measurement's caption, dimension line and leaders. A click and the marquee
 * both read this.
 */
export function paintedOf(record: ModelAnnotation, view?: ViewEnv): readonly PaintedPiece[] {
  const style = styleOf(record.annotation);
  const measure = measurementOf(record.annotation);
  const geometry = hitGeomOf(record, view);
  const stroke = { ...style, strokeWidth: hitStrokeOf(record, view) };
  if (measure?.intent === 'line-dimension') {
    const distance = distanceLayout(geometry, measure, stroke.strokeWidth);
    if (distance) return distancePainted(distance, stroke.strokeWidth);
  }
  const caption = measure ? measurementLayout(geometry, measure, stroke)?.caption : null;
  const markup =
    geometry.kind === 'quads'
      ? markupPainted(record.annotation.subtype, geometry.quadPoints)
      : null;
  const shape = markup ?? geomPainted(geometry, stroke, isFilled(record));
  return caption ? [...captionPainted(caption), ...shape] : shape;
}

/**
 * Is `point` on a text box's own box, where its text is? Not on a callout's
 * line, and not in the empty rest of its frame. `margin` reaches the resize
 * handles on its border. The box is tested where the page shows it, as a
 * click tests it.
 */
export function isOnTextBox(
  record: ModelAnnotation,
  point: Point,
  margin: number,
  view?: ViewEnv,
): boolean {
  const geometry = hitGeomOf(record, view);
  return geometry.kind === 'text-box' && isInTurnedBox(geometry, point, margin);
}

/** Stroke width in effective content units (a noZoom body's line weight scales
 *  with its geometry). */
const hitStrokeOf = (record: ModelAnnotation, view: ViewEnv | undefined): number =>
  anchoredStrokeWidth(styleOf(record.annotation).strokeWidth, anchorModeOf(record), view);

// `opaqueBody` kinds (stamp images, note icons) are visible across their whole box, so they
// hit like a filled shape. Not keyed on `source: 'baked'` — every annotation
// loaded from a PDF starts baked, and an unfilled square must still be grabbed
// only on its outline.
const isFilled = (record: ModelAnnotation): boolean => {
  const geometry = shapeOf(record.annotation);
  const style = styleOf(record.annotation);
  return (
    style.interiorColor != null ||
    geometry.kind === 'quads' ||
    kindOf(record.annotation).caps.opaqueBody
  );
};
const inRect = (rect: Rect, point: Point): boolean =>
  point.x >= rect.x &&
  point.x <= rect.x + rect.width &&
  point.y >= rect.y &&
  point.y <= rect.y + rect.height;
// Is the point inside the annotation's selection frame: the oriented quad the chrome
// outlines, tilt included (a rotated box across its tilted body; a thin arrow's or a
// callout's whole outline box, empty corners and all)?
const inFrame = (record: ModelAnnotation, point: Point, view: ViewEnv | undefined): boolean =>
  pointInQuad(point, annotationSelectionFrame(record, view).corners);

/**
 * The handle whose square grab zone (`tolerance` each way from its point)
 * holds `point`, and the nearest of them where zones meet: on a short side
 * the zones of neighbouring handles overlap, and the pointer takes the one it
 * is closest to, never the first in the list.
 */
function nearestHandle(handles: readonly Handle[], point: Point, tolerance: number): Handle | null {
  let nearest: Handle | null = null;
  let best = Infinity;
  for (const handle of handles) {
    const distance = distanceInZone(handle.at, point, tolerance);
    if (distance < best) {
      best = distance;
      nearest = handle;
    }
  }
  return nearest;
}

/**
 * How far `point` is from a grab point `at` whose square zone (`tolerance`
 * each way) holds it; `Infinity` outside the zone.
 */
function distanceInZone(at: Point, point: Point, tolerance: number): number {
  const dx = Math.abs(at.x - point.x);
  const dy = Math.abs(at.y - point.y);
  return dx > tolerance || dy > tolerance ? Infinity : Math.hypot(dx, dy);
}

/**
 * Whether the rotate knob takes a press that is `knobAway` from it
 * ({@link distanceInZone}) when `handle` is the handle the press would take:
 * where both zones hold the press the nearer one takes it, the knob when
 * they are as near.
 */
const knobTakes = (knobAway: number, handle: Handle | null, point: Point): boolean =>
  knobAway !== Infinity &&
  (!handle || knobAway <= Math.hypot(handle.at.x - point.x, handle.at.y - point.y));

/** Is `point` in the box the shape's resize handles stand around: its own box, turned? */
const isInHandleBox = (geometry: Shape, point: Point): boolean =>
  (geometry.kind === 'box' || geometry.kind === 'text-box') && isInTurnedBox(geometry, point, 0);

/** Slack for a point that lies exactly on a drawn handle's edge. */
const HANDLE_EDGE_SLACK = 1e-6;

/**
 * The handles a press inside a small box can take. A point of its own, a
 * callout's tip or knee, is taken there as anywhere. A corner handle is
 * taken only on the square it is drawn as (`size` wide, turned with the box
 * by `rotation`, its edges left out): that square lies over the box only
 * where the page's edge keeps the handle from standing outside it. The rest
 * of the inside is the box's body.
 */
function handlesOverSmallBox(
  handles: readonly Handle[],
  point: Point,
  size: number,
  rotation: number,
): Handle[] {
  const reach = size / 2 - HANDLE_EDGE_SLACK;
  return handles.filter((handle) => {
    if (!(RECT_HANDLES as readonly string[]).includes(handle.id)) return true;
    const local = rotation ? rotatePoint(point, handle.at, -rotation) : point;
    return Math.abs(local.x - handle.at.x) < reach && Math.abs(local.y - handle.at.y) < reach;
  });
}

/**
 * The union of the selection bounds of every selected, movable annotation on a
 * page — the same box `chrome` outlines for a multi-selection. Null unless 2+
 * such annotations are selected here. This is the grab region for the gaps
 * between grouped/multi-selected annotations, so dragging the whole selection
 * works from anywhere inside its visible outline (not only on a member).
 */
function selectionUnionBounds(model: Model, page: PageRef, view: ViewEnv | undefined): Rect | null {
  const pageObjectNumber = page.objectNumber;
  const selection = model.selected.filter(
    (id) =>
      model.byId[id]?.annotation.page.objectNumber === pageObjectNumber &&
      isSelectable(model, id) &&
      canMove(model, id),
  );
  if (selection.length < 2) return null;
  const corners: Point[] = [];
  for (const id of selection) {
    const record = model.byId[id];
    corners.push(...annotationSelectionFrame(record, view).corners);
  }
  return unionRect(corners);
}

/** The axis-aligned union of the selection bounds of every selected annotation on
 *  a page (no movable/lock filter) — the box group chrome + group rotate use. */
export function groupUnionBounds(model: Model, page: PageRef, view?: ViewEnv): Rect | null {
  const pageObjectNumber = page.objectNumber;
  const corners: Point[] = [];
  for (const id of model.selected) {
    const record = model.byId[id];
    if (!record || record.annotation.page.objectNumber !== pageObjectNumber) continue;
    corners.push(...annotationSelectionFrame(record, view).corners);
  }
  return corners.length ? unionRect(corners) : null;
}

/**
 * What's under the page point.
 *  1. the rotate knob or a resize/vertex handle of the selection: the nearest
 *     of those whose grab zone holds the point (a small box's handles are
 *     grabbed outside it, and on the handle itself where the page's edge
 *     keeps one over the box),
 *  2. an editable annotation body — a selected one anywhere in its bounds (so you
 *     can drag to move it), an unselected one only on its stroke/fill (margin-aware,
 *     so an unfilled circle is grabbed only on its outline),
 *  3. else empty.
 */
export function hitTest(
  model: Model,
  page: PageRef,
  point: Point,
  chromeGeometry: ChromeGeometry,
  strokeMargin: number,
  pageBox?: Rect,
  inert?: ReadonlySet<Id>,
  view?: ViewEnv,
): Target {
  const pageObjectNumber = page.objectNumber;
  if (model.selected.length === 1 && isSelectable(model, model.selected[0])) {
    const record = model.byId[model.selected[0]];
    if (record.annotation.page.objectNumber === pageObjectNumber) {
      // The rotate knob, placed on the projected selection frame so it sits
      // exactly where the chrome drew it — a screen-anchored body rotates too
      // (the gesture edits its authored tilt; `noRotate` only exempts it from
      // the page's rotation). Locked, or frozen by the `editable` rule,
      // suppresses it. `placeRotateKnob` keeps it inside `pageBox`. It is
      // weighed against the handles below: on a small or turned box a
      // handle's zone and the knob's can hold the same press.
      let knobAway = Infinity;
      if (
        chromeGeometry.rotationHandle !== false &&
        kindOf(record.annotation).caps.rotatable &&
        isTransformableByHand(model, record)
      ) {
        const frame = annotationSelectionFrame(record, view);
        const knob = placeRotateKnob(frame.corners, chromeGeometry.knobOffset, pageBox);
        knobAway = distanceInZone(knob.at, point, chromeGeometry.knobTol);
      }
      const rotate = (): Target => ({
        kind: 'rotate',
        ids: [record.id],
        pivot: annotationTurnPivot(record, view),
      });
      if (!hasHandles(model, record)) {
        if (knobAway !== Infinity) return rotate();
      } else {
        const style = styleOf(record.annotation);
        const measure = measurementOf(record.annotation);
        const geometry = hitGeomOf(record, view);
        const distance =
          measure?.intent === 'line-dimension' &&
          distanceLayout(geometry, measure, hitStrokeOf(record, view));
        // The same layout the chrome draws ({@link geomHandleLayout}), so a
        // handle is grabbed where it shows.
        const handleLayout = geomHandleLayout(geometry, chromeGeometry.handleSize, pageBox);
        const handles = distance ? distanceHandles(distance) : geomHandles(geometry, handleLayout);

        // Handles live on the projected geometry — the handle gesture then
        // runs entirely in view space (see the `handle` draft). A small box's
        // handles stand outside it and are grabbed there: its inside is its
        // body, so a press on it moves it ({@link handlesOverSmallBox}).
        const isOverSmallBox = !distance && handleLayout.small && isInHandleBox(geometry, point);
        const handle = nearestHandle(
          isOverSmallBox
            ? handlesOverSmallBox(
                handles,
                point,
                chromeGeometry.handleSize ?? 0,
                geometry.kind === 'box' || geometry.kind === 'text-box' ? geometry.rotation : 0,
              )
            : handles,
          point,
          chromeGeometry.handleTol,
        );
        if (knobTakes(knobAway, handle, point)) return rotate();

        // The text is the drag target. It owns no visible handle, and wins
        // before the annotation's sticky body bounds.
        const layout =
          measure &&
          measurementLayout(geometry, measure, {
            ...style,
            strokeWidth: hitStrokeOf(record, view),
          });
        if (
          layout &&
          distanceCaptionHit(layout, point, Math.min(2, chromeGeometry.handleTol / 3))
        ) {
          return { kind: 'handle', id: record.id, handle: 'caption', cursor: 'move' };
        }
        if (handle) {
          return {
            kind: 'handle',
            id: record.id,
            handle: handle.id,
            cursor: cursorOnScreen(handle.cursor, view?.rotation ?? 0),
          };
        }
      }
    }
  } else if (model.selected.length > 1) {
    // Multi-target group: a rotate knob hanging off the union box, gated by the
    // group caps (every member rotatable + none locked). Screen-anchored
    // members rotate WYSIWYG like everyone else (their authored tilt turns).
    const gc = groupCaps(model, model.selected);
    const union = gc.rotatable || gc.resizable ? groupUnionBounds(model, page, view) : null;
    if (union) {
      const ids = model.selected.filter(
        (id) => model.byId[id]?.annotation.page.objectNumber === pageObjectNumber,
      );
      let knobAway = Infinity;
      if (gc.rotatable && chromeGeometry.rotationHandle !== false) {
        const corners: [Point, Point, Point, Point] = [
          { x: union.x, y: union.y },
          { x: union.x + union.width, y: union.y },
          { x: union.x + union.width, y: union.y + union.height },
          { x: union.x, y: union.y + union.height },
        ];
        const knob = placeRotateKnob(corners, chromeGeometry.knobOffset, pageBox);
        knobAway = distanceInZone(knob.at, point, chromeGeometry.knobTol);
      }
      let handle: Handle | null = null;
      if (gc.resizable) {
        // The group box follows the rule of a single box: small, its handles
        // stand outside it, and its inside moves the selection.
        const layout = handleLayoutOf(union, 0, chromeGeometry.handleSize, pageBox);
        const handles = rectHandlesFor(union, layout);
        handle = nearestHandle(
          layout.small && inRect(union, point)
            ? handlesOverSmallBox(handles, point, chromeGeometry.handleSize ?? 0, 0)
            : handles,
          point,
          chromeGeometry.handleTol,
        );
      }
      // As on a single box, the knob is weighed against the handles.
      if (knobTakes(knobAway, handle, point)) {
        const pivot = { x: union.x + union.width / 2, y: union.y + union.height / 2 };
        return { kind: 'rotate', ids, pivot };
      }
      if (handle) {
        return {
          kind: 'group-handle',
          ids,
          handle: handle.id,
          cursor: cursorOnScreen(handle.cursor, view?.rotation ?? 0),
          box: union,
        };
      }
    }
  }
  const order = paintOrder(model, page);
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    const record = model.byId[id];
    // `inert` ids (engaged Behaviors — form widgets under a fill tool) are
    // invisible here: their own DOM owns the pointer.
    if (!record || inert?.has(id) || !isSelectable(model, id)) continue;
    // A selected annotation that can move is grabbed anywhere in its frame as
    // well as on what it paints, so selecting never shrinks where it is grabbed;
    // any other is grabbed only on its stroke or fill (so a selectable but
    // text-bound kind still re-selects cleanly).
    if (model.selected.includes(id) && canMove(model, id) && inFrame(record, point, view)) {
      return { kind: 'annot', id };
    }
    if (paintedNear(paintedOf(record, view), point, strokeMargin)) {
      return { kind: 'annot', id };
    }
  }
  // Nothing under the point directly — but a multi-selection is grabbable across
  // its whole union box (the gaps between members included), so a drag there moves
  // the group as a unit instead of clearing it. Resolve to the top-most selected
  // member so `editDown` keeps the selection and arms the move.
  const union = selectionUnionBounds(model, page, view);
  if (union && inRect(union, point)) {
    for (let i = order.length - 1; i >= 0; i--) {
      if (model.selected.includes(order[i]) && canMove(model, order[i]))
        return { kind: 'annot', id: order[i] };
    }
  }
  return { kind: 'empty' };
}

/** The cursor to show on hover: a resize cursor over a handle, move/pointer over a body. */
export function cursorAt(
  model: Model,
  page: PageRef,
  point: Point,
  geometry: ChromeGeometry,
  strokeMargin: number,
  pageBox?: Rect,
  inert?: ReadonlySet<Id>,
  view?: ViewEnv,
): Cursor | null {
  const target = hitTest(model, page, point, geometry, strokeMargin, pageBox, inert, view);
  if (target.kind === 'handle') return target.cursor;
  if (target.kind === 'group-handle') return target.cursor;
  if (target.kind === 'rotate') return 'grab';
  if (target.kind === 'annot')
    return model.selected.includes(target.id) && canMove(model, target.id) ? 'move' : 'pointer';
  return null;
}
