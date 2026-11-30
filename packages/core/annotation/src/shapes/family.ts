/**
 * What a shape family is: everything the core does with one kind of shape.
 * Each family file (`box.ts`, `points.ts`, `text-box.ts`, `caret.ts`,
 * `quads.ts`) ends with one {@link ShapeFamily}, every kind names its family
 * (`kinds/`), and `familyOf` finds the family of any shape. The compiler
 * checks that a family answers every question, so a new family is one file.
 */
import type { Annotation } from '@embedpdf/engine-core/runtime';

import type { PaintedPiece } from '../painted';
import type {
  FieldValues,
  Handle,
  HandleLayout,
  Placement,
  Shape,
  Point,
  Rect,
  RenderNode,
  Stroke,
} from '../types';

/** A box's four corners as the page shows them: nw, ne, se, sw. */
export type Corners = [Point, Point, Point, Point];

export interface ShapeFamily<S extends Shape = Shape> {
  /* ── reading and writing: the shape is engine fields ─────────────────── */

  /** The shape, read off an annotation of a kind in this family. */
  read(annotation: Annotation): S;
  /** The engine fields that state `shape` on an annotation of `subtype`. */
  write(shape: S, subtype: string): FieldValues;
  /**
   * The shape a create gesture makes at `placement` (a clicked or dragged box
   * or segment, `placement.ts`) for `annotation`, what the tool creates before
   * it has a shape; `null` when this family's kinds aren't made that way.
   */
  placed(placement: Placement, annotation: Annotation): S | null;

  /* ── where it is ─────────────────────────────────────────────────────── */

  /** The box around its box or points, the stroke left out. */
  bounds(shape: S): Rect;
  /**
   * The box the live drawing is painted into (the stroke, endings, a cloud's
   * bumps): a box's or caret's own, before its turn (the renderer turns it),
   * the page's for the rest.
   */
  drawnBounds(shape: S, stroke: Stroke): Rect;
  /** The upright page box around all it paints: the engine's `rect`, as it measures its appearance. */
  rect(shape: S, stroke: Stroke): Rect;
  /** The box a selection wraps: where its handles sit, and where a selected shape is grabbed. */
  selectionBounds(shape: S, stroke: Stroke): Rect;
  /** Does the shape have a turned box of its own, which a selection outlines turned? */
  oriented(shape: S): boolean;
  /** That turned box's corners, or `null` when the shape has none. */
  turnedCorners(shape: S, stroke: Stroke): Corners | null;
  /** Where a turn of the shape pivots, as the engine turns it. */
  pivot(shape: S): Point;

  /* ── what gestures do to it ──────────────────────────────────────────── */

  /** The shape moved by `delta`. */
  translate(shape: S, delta: Point): S;
  /** The shape turned `degrees` clockwise about `pivot`; unchanged when it doesn't turn. */
  rotateAbout(shape: S, pivot: Point, degrees: number): S;
  /**
   * The shape scaled about `anchor` by `(sx, sy)`, exactly. A resize passes
   * its limit, `minSize`: a box then ends up no smaller than that.
   */
  scaleAbout(shape: S, anchor: Point, sx: number, sy: number, minSize?: number): S;
  /** The shape with its turn cleared, turned back about `pivot` where that matters. */
  upright(shape: S, pivot?: Point): S;
  /**
   * How its box's resize handles are laid out for handles drawn `handleSize`
   * wide, kept on `page` ({@link HandleLayout}). A family whose handles are
   * its points leaves this out; so may a family with a box, whose handles
   * then sit on its outline at every size.
   */
  handleLayout?(shape: S, handleSize: number, page?: Rect): HandleLayout;
  /**
   * Its handles: resize corners and sides, laid out as `layout` says (all
   * eight on the outline when left out), or vertices.
   */
  handles(shape: S, layout?: HandleLayout): Handle[];
  /** The shape with `handle` dragged to `to`. */
  drag(shape: S, handle: string, to: Point): S;

  /* ── hitting and drawing ─────────────────────────────────────────────── */

  /**
   * What it paints (`painted.ts`): its ink, and its inside when `filled`. A
   * click and the marquee both read these pieces.
   */
  painted(shape: S, stroke: Stroke, filled: boolean): PaintedPiece[];
  /** What it draws, for the live (vector) view. */
  scene(shape: S, stroke: Stroke): RenderNode[];
}
