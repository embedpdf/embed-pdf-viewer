import type { Rotation, Point, Rect as GeometryRect, Quad } from '@embedpdf/core-geometry';
import type { PaintFonts } from '@embedpdf/core-text';
import type {
  AnnotationBorderStyle,
  AnnotationDraft,
  Annotation,
  AnnotationPatch,
  AnnotationFlags,
  AnnotationRef,
  BlendMode,
  Color,
  FileAttachmentIcon,
  InkIntent,
  LineEnding,
  LineEndings,
  NoteIcon,
  PageRef,
  PdfLinkTarget,
  RichTextDocumentInput,
} from '@embedpdf/engine-core/runtime';

import type { EditableKinds } from './editable';
import type { DistanceAppearance, MeasurementAppearance } from './measurement';
import type { ShapeMeasurementAppearance } from './measurement-shape';
import type { BoxShape } from './shapes/box';
import type { CaretShape } from './shapes/caret';
import type { PointsShape } from './shapes/points';
import type { QuadsShape } from './shapes/quads';
import type { TextBoxShape } from './shapes/text-box';

export type { Quad, QuadRing } from '@embedpdf/core-geometry';

export type { LineEnding, LineEndings };

export type { Point } from '@embedpdf/core-geometry';
export type Rect = GeometryRect;

/**
 * Where a text-edit annotation (caret / replace-text) anchors: the boundary
 * glyph's oriented cell plus the reading direction along its baseline
 * (+1 = toward the right end, −1 = toward the left end — sequence-derived,
 * never inferred from geometry).
 */
export interface TextEndAnchor {
  glyphQuad: Quad;
  advance: 1 | -1;
}

export type Id = string;
export type Cursor = string;
export type PolySubtype = 'polygon' | 'polyline';

/**
 * The per-page view environment the screen-anchor projection consumes:
 * `zoom` — the page's zoom relative to its 100% baseline (dimensionless;
 * 1 = Acrobat's 100% = `viewUnitsPerPoint × userUnit` view px per point) —
 * and the total display rotation (document /Rotate + view rotation).
 * Deliberately not a px-per-point scale: `noZoom` means "hold the body at its
 * 100%-zoom size", a statement about zoom; a units conversion here would
 * shrink bodies at 100%. Per-event / per-call context (the
 * `pageBox` pattern) — never stored on the model; the pointer drafts capture
 * it at down so anchored gestures project and commit with the view they
 * started under. See anchor.ts.
 */
export interface ViewEnv {
  zoom: number;
  rotation: Rotation;
}

/**
 * An annotation kind's name (`kinds/`): its PDF subtype, a widget's field
 * family (`widget-text`…), or a free text's callout (`free-text-callout`).
 */
export type KindName =
  | 'highlight'
  | 'underline'
  | 'squiggly'
  | 'strikeout'
  | 'square'
  | 'circle'
  | 'line'
  | 'polygon'
  | 'polyline'
  | 'caret'
  | 'ink'
  | 'stamp'
  | 'text'
  | 'file-attachment'
  | 'redact'
  | 'link'
  | (string & {});

/**
 * An annotation's shape: what hit-testing, gestures and drawing work on, read
 * off the annotation by its kind's family (`shapeOf`). One arm per family,
 * each the engine's own fields
 * ({@link BoxShape}, {@link TextBoxShape}, {@link PointsShape},
 * {@link QuadsShape}, {@link CaretShape}).
 *
 * Rotation is degrees clockwise in page space, normalized `[0,360)`, and
 * works the same way for every family that turns: the shape is kept upright
 * (a box, or points), and `rotation` turns it about its middle. The engine
 * works out `/Rect` around the turned drawing, so PDFium bakes a portable `/AP`.
 */
export type Shape =
  | BoxShape // square, circle, stamp, and the kinds whose shape is their rect
  | PointsShape // line, polyline, polygon, ink
  | QuadsShape // text markup, text redaction
  | CaretShape // an insertion mark on its text
  | TextBoxShape; // free text; its text is data, rendered by the framework as an editable element

/**
 * How an annotation is drawn, by the engine's field names: its colours, its
 * stroke and its border, with its kind's fill-ins (a highlight strokes
 * nothing, a caret draws 1 pt). A view its kind works out from the
 * annotation (`styleOf`, `kinds/styles.ts`) for drawing, bounding and
 * hit-testing: nothing is written back through it.
 */
export interface Style {
  /**
   * The stroke for a drawn kind, a markup's colour, a free text's border.
   * `null` strokes nothing: a shape with no stroke keeps its fill and its width.
   */
  color: Color | null;
  /** The fill; `null` when the annotation has none. */
  interiorColor: Color | null;
  strokeWidth: number;
  opacity: number;
  blendMode: BlendMode;
  borderStyle: AnnotationBorderStyle;
  /** A dashed border's pattern; `null` draws the engine's default dash. */
  dashArray: number[] | null;
  /** A cloudy border's intensity; `null` without a cloud. A cloud wins over a dash. */
  cloudyIntensity: number | null;
}

/**
 * What a shape's bounds, hit test and drawing depend on besides the shape:
 * how wide its stroke is, and a cloud's intensity. A {@link Style} is one.
 */
export interface Stroke {
  strokeWidth: number;
  cloudyIntensity?: number | null;
}

export type TextAlign = 'left' | 'center' | 'right';

/**
 * How an annotation's text is set, by the engine's field names: its font,
 * size, colour and alignment, and a free text's bold, italic and underline.
 * A view its kind works out from the annotation (`textOf`,
 * `kinds/texts.ts`): nothing is written back through it.
 */
export interface TextStyle {
  /** A PDF standard font name or a registered font key. */
  fontFamily: string;
  /** Page units (PDF points); 0 fits a form field's or a redaction label's box. */
  fontSize: number;
  fontColor: Color;
  textAlign: TextAlign;
  /**
   * The rich body's formatting (free text only): bold = body weight ≥ 600,
   * italic = the body face's italic, underline = the body's decoration.
   * Absent = off. Runs override these as deltas (a bold word in a regular
   * box), which the plugin routes to the editor's text selection instead.
   */
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

/**
 * Engine fields by name, as a create or an update states them: a tool's
 * defaults (a draft without its shape), or what a selection edit writes to
 * each member. The kind table's {@link AnnotationProperty} lists say which a style panel edits.
 */
export type FieldValues = Readonly<Record<string, unknown>>;

/**
 * One annotation as the core works on it: the engine's record, and how it is
 * drawn right now. The record is the only data: its ref, page, kind and
 * relationships are read off it (`refOf`, `kindOf`, `irtOf`, `groupOf`), so
 * is its shape (`shapeOf`), and an edit writes engine fields back
 * (`withShape`, `withValues`; record/).
 */
export interface ModelAnnotation {
  /**
   * The record's key: `annotationKey(annotation.ref)`, for life. A record
   * this session creates has its final ref from the start: the object number
   * its create names.
   */
  id: Id;
  /**
   * A record this session created that the engine hasn't written yet: it
   * has its ref, but no raster of its appearance.
   */
  unconfirmed?: true;
  /**
   * How the record renders: `baked` blits the engine's appearance raster,
   * `vector` draws it live from its geometry and style. The core sets
   * `vector` when an edit makes the raster stale (a resize, a restyle,
   * typing); a move keeps the raster. The plugin decides it for confirmed
   * records: this session's edits stay live, another session's are baked.
   */
  source: 'baked' | 'vector';
  /**
   * Page-space box of the engine appearance raster (the AP `/Rect`), set when
   * the annotation is derived from a DTO. While `source === 'baked'` the renderer
   * blits the engine bitmap into this box; a move translates it (a rigid shift
   * keeps the raster valid), so the bitmap rides along without re-rendering.
   * Ignored once `source === 'vector'`.
   */
  apBox?: Rect;
  /**
   * Rotation (deg, CW) that was stripped from the baked raster — present only
   * when the engine rendered this appearance rotation-free (`appearanceTurnOf`:
   * a box kind drawn turned, inside its turned box; `apBox` is then its `box`).
   * The blit re-applies it as a view transform about the box centre. Vertex
   * kinds pre-rotate their geometry, so this stays unset there and their
   * rasters blit untransformed.
   */
  apRot?: number;
  /**
   * The version of the engine's picture of it (absent ≡ 0). The picture a baked
   * annotation shows depends on exactly this and the render scale — never on
   * position (`apBox` translates the blit) or rotation (`apRot` transforms it) —
   * so the shell re-fetches pictures precisely when it changes. Owned by the
   * plugin's confirmed records, which advance it when the engine reports a
   * re-baked appearance; the core only reads it.
   */
  pictureVersion?: number;
  /**
   * A lent record's live drawing, from its lender (a form widget, drawn by the
   * form's painter): the record drawn upright in `box`, in page space. It
   * gives a kind with no live drawing of its own one (`drawsLive`), so the
   * record draws live while a gesture reshapes it, as a square does.
   */
  painter?: (box: Rect) => readonly SceneNode[];
  /** A lent record's accent, from its lender ({@link RecordAccent}); absent for a record without one. */
  accent?: RecordAccent;
  /** What a lent record shows while it holds nothing, from its lender ({@link RecordPlaceholder}); absent for a record without one. */
  placeholder?: RecordPlaceholder;
  /** A lent record's edge when it has no border and no accent, from its lender ({@link RecordOutline}); absent for a record without one. */
  outline?: RecordOutline;
  /**
   * This session's authority over this record (see permissions.md), set by the
   * plugin from the security service; the core only reads it. Fused into
   * `annotTransformable`/`annotDeletable`, so a record the session may not
   * edit renders and behaves exactly like a `locked` one (bare outline, no
   * handles, no drag). Absent = unstamped (a record created in this session,
   * a wildcard local engine, tests) and treated as allowed — the client gate
   * is a courtesy that keeps the UI truthful; the engine independently enforces.
   */
  authority?: { update: boolean; delete: boolean };
  /**
   * The annotation's data in the engine's shape: what the engine will read
   * back once this session's writes land. A confirmed record's is the
   * engine's own read; a record this session created reads as its create
   * writes it (`newRecord`); an edit merges the fields it changed, and
   * `update` applies them as the engine will, a drawn kind's `rect`
   * included (`record/written.ts`). Its attribution waits for the engine's
   * answer.
   */
  annotation: Annotation;
}

/** A draggable handle: a resize corner/edge (rect) or a vertex (line/poly). */
export interface Handle {
  id: string;
  at: Point;
  cursor: Cursor;
}

/**
 * How far a box's resize handles stand out from each of its sides, in the
 * box's own frame (before its turn).
 */
export interface HandleSpread {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * How a box's resize handles are laid out. A big box shows all eight, centred
 * on its outline. A small box, one with a side too short on screen for the
 * handles to sit on it without covering it, shows its four corner handles
 * only, each outside its corner and touching it; its inside always moves it.
 */
export interface HandleLayout {
  /** Whether the box is small: corner handles only, outside its corners. */
  small: boolean;
  /**
   * How far the handles stand out from each side: half a handle on a small
   * box, less on a side where they would leave the page, and 0 on a big box.
   */
  spread: HandleSpread;
}

/** An alignment guide produced by move-snapping: a vertical (`axis: 'x'`) or
 *  horizontal (`axis: 'y'`) line at `at`, spanning `lo..hi` (content units). */
export interface Guide {
  axis: 'x' | 'y';
  at: number;
  lo: number;
  hi: number;
}

/**
 * Snapping: to other annotations and the page while moving, and to angles
 * while turning. The plugin keeps it in its settings and hands it in with
 * `setSnap`.
 */
export interface SnapSettings {
  /** Snap to the edges and centres of other annotations and of the page while moving. */
  readonly alignment: boolean;
  /**
   * How close a move comes before it snaps, in screen pixels: each pointer
   * sample converts it by its `scale`. Without one it is in page units.
   */
  readonly alignmentThresholdPx: number;
  /** Snap a turn onto `rotationAngles`. */
  readonly rotation: boolean;
  /** The angles a turn snaps to, in degrees clockwise. */
  readonly rotationAngles: readonly number[];
  /** How close a turn comes before it snaps, in degrees. */
  readonly rotationThresholdDeg: number;
}

/**
 * The `defaults` key a creation draft resolves its props from — the authoring
 * tool that started it, which may differ from the PDF `subtype`. Two tools can
 * share a subtype but carry distinct defaults (an "arrow" is a `line` with an
 * arrowhead default); the preset keeps them apart. Absent → fall back to
 * `subtype` (a headless / programmatic caller that isn't tool-driven), so the
 * built-in tools where preset === subtype resolve from their subtype.
 */
export type Draft =
  | {
      kind: 'create-rect';
      subtype: KindName;
      preset?: string;
      page: PageRef;
      from: Point;
      to: Point;
      /** Display rotation + upright policy captured at down (the gesture's home
       *  page), so the commit counter-rotates against what the author saw even
       *  if the up sample resolves elsewhere. See {@link PointerInput}. */
      displayRotation?: Rotation;
      upright?: boolean;
      /** The tool's click-create policy, captured at down like `upright`. */
      clickCreate?: ClickCreate | false;
      /** The tool's `/F` seed, captured at down like `upright` — merged over
       *  {@link DRAWN_FLAGS} at commit (a note tool sets noZoom/noRotate). */
      flags?: Partial<AnnotationFlags>;
    }
  | {
      kind: 'create-distance';
      step: 'endpoints' | 'offset';
      subtype: 'line';
      preset: string;
      page: PageRef;
      from: Point;
      to: Point;
      measure: DistanceAppearance;
      flags?: Partial<AnnotationFlags>;
    }
  | {
      kind: 'create-line';
      measure?: MeasurementAppearance;
      capture?: string;
      subtype: KindName;
      preset?: string;
      page: PageRef;
      from: Point;
      to: Point;
      /** Display rotation + upright policy captured at down (see the rect
       *  draft): an upright tool's click lays its line as the author saw the page. */
      displayRotation?: Rotation;
      upright?: boolean;
      /** The tool's click-create policy, captured at down like `upright`. */
      clickCreate?: ClickCreate | false;
      /** The tool's `/F` seed, captured at down (see the rect draft). */
      flags?: Partial<AnnotationFlags>;
    }
  | {
      kind: 'create-poly';
      measure?: ShapeMeasurementAppearance;
      subtype: KindName;
      preset?: string;
      page: PageRef;
      points: Point[];
      current: Point;
      closed: boolean;
      /** The tool's `/F` seed, captured at down (see the rect draft). */
      flags?: Partial<AnnotationFlags>;
    }
  | {
      kind: 'create-ink';
      subtype: KindName;
      preset?: string;
      page: PageRef;
      strokes: Point[][];
      /** The pen is down: the last stroke is still being drawn. */
      drawing?: boolean;
      intent?: InkIntent;
      /** The tool's `/F` seed, captured at down (see the rect draft). */
      flags?: Partial<AnnotationFlags>;
    }
  | {
      // Free-text callout, built in clicks: click 1 sets `tip`, click 2 sets
      // `knee` (advancing to `box`), then a drag/click lays the text box. `cur`
      // is the live pointer for the leader/box preview; `boxFrom`/`boxTo` are the
      // dragged box once the box step starts.
      kind: 'create-callout';
      subtype: KindName;
      preset?: string;
      page: PageRef;
      step: 'knee' | 'box';
      tip: Point;
      knee?: Point;
      current: Point;
      boxFrom?: Point;
      boxTo?: Point;
      /** Home-page box captured at the tip click. The default text box slides
       *  fully inside it; a drag is already point-clamped and ignores this. */
      pageBox?: Rect;
      /** Display rotation + upright policy captured at the tip click (the
       *  gesture's home page) — the text box commits counter-rotated so it
       *  reads upright; the leader (tip/knee) is page-space and never turns.
       *  Same capture rule as the rect draft. */
      displayRotation?: Rotation;
      upright?: boolean;
      /** The tool's `/F` seed, captured at down (see the rect draft). */
      flags?: Partial<AnnotationFlags>;
    }
  // `guides` are the live alignment guides of a snapped move (empty when
  // snapping is off, bypassed, or nothing is in range) — drawn by `chrome`.
  | { kind: 'move'; ids: Id[]; start: Point; delta: Point; guides: Guide[] }
  // Single-shape resize / vertex drag. For a screen-anchored (`noZoom`/
  // `noRotate`) target, `base`/`cur` live in view space — the projected
  // geometry the user actually grabbed — and the commit maps `cur` back to
  // stored space through `unanchoredGeometry` with the captured `view`. For every
  // other target the projection is the identity and `base` Is the stored geom.
  | {
      kind: 'handle';
      id: Id;
      handle: string;
      base: Shape;
      current: Shape;
      /**
       * Where the press landed: the handle's point moves as far as the pointer
       * has travelled from here. Left out, the point goes to the pointer.
       */
      start?: Point;
      view?: ViewEnv;
    }
  // Rotate gesture (single or multi-target). `pivot` is the rotation centre
  // in view space (a single shape's projected centre / the projected union-box
  // centre for a group); `ids` are the members being turned; `start`/`cur` are
  // the pointer at grab and now, so the live angle is
  // `angle(cur - pivot) - angle(start - pivot)`. The base geometry stays in
  // `m.byId` until commit, so `effectiveGeometry` rotates from there. `free` (shift
  // held) bypasses rotation snapping for this sample. `view` (captured at
  // Down) projects screen-anchored members for preview + commit.
  | {
      kind: 'rotate';
      ids: Id[];
      pivot: Point;
      start: Point;
      current: Point;
      free?: boolean;
      view?: ViewEnv;
    }
  // Multi-target box transform (move/resize) computed as one Mat2D about the
  // union box. `anchor` is the fixed point of a resize (the opposite corner);
  // `sx`/`sy` the live scale; for `move` the scale is 1 and `delta` carries the
  // translation. Single-shape resize keeps using the `handle` draft above.
  // `anchor`/`base`/`cur` live in view space (the union box is computed from
  // projected quads); `view` as on the rotate draft.
  | {
      kind: 'group';
      op: 'resize';
      ids: Id[];
      handle: string;
      anchor: Point;
      base: Rect;
      current: Rect;
      /** Where the press landed, as on the `handle` draft. */
      start?: Point;
      view?: ViewEnv;
    }
  | { kind: 'caption'; id: Id; start: Point; delta: Point }
  | { kind: 'leader'; id: Id; start: Point; delta: number }
  | { kind: 'marquee'; page: PageRef; from: Point; to: Point };

/** A live text-markup preview (the in-progress selection rendered as the markup it
 *  will become). Per page, since a selection can span pages. */
export interface MarkupPreview {
  subtype: KindName;
  /** Defaults key, distinct from subtype for presets such as replace-text. */
  preset: string;
  /** Keyed by `page.pageObjectNumber` (an internal lookup, not an address). */
  byPage: Record<number, Quad[]>;
}

/** Anchor + affordance state for UI that controls an in-progress creation draft. */
/**
 * A rotation in progress, for the badge that follows the pointer: the page
 * it runs on, the pointer there (page space) and the selection's angle as the
 * commit will apply it (degrees clockwise, whole degrees).
 */
export interface RotationAnchor {
  page: PageRef;
  at: Point;
  angle: number;
}

export interface CreationDraftAnchor {
  kind: 'poly';
  subtype: PolySubtype;
  page: PageRef;
  bounds: Rect;
  pointCount: number;
  minPoints: number;
  canFinish: boolean;
}

/**
 * What the core owns: everything about the user's session that is not a
 * record. `update` returns the next session; the plugin stores it.
 */
export interface Session {
  selected: Id[];
  /** The annotation under the pointer (topmost hit), or null. View-model
   *  state like `selected` — drives hover affordances (a redaction mark's
   *  applied-look preview) purely from the scene. Updated on change only
   *  (enter/leave cadence, never per-move). */
  hovered: Id | null;
  /** The gesture in progress (a move, a resize, a shape being drawn), or null. */
  draft: Draft | null;
  /** Transient ghost of an in-progress markup selection (null when idle). */
  preview: MarkupPreview | null;
  /**
   * The object numbers this session holds for the records it creates next: a
   * message's first new record takes the first, and so on. The plugin hands
   * the session numbers from the document's pool before a message that may
   * create (`newRecordsAtMost`).
   */
  objectNumbers: readonly number[];
  /**
   * Each tool's defaults for the annotations it draws, keyed by the tool's
   * preset: the engine fields its creates state. The engine's own defaults
   * fill in what they leave out.
   */
  defaults: Record<string, FieldValues>;
  /**
   * Extra clickable margin around what an annotation paints, in screen
   * pixels: converted by the page's view scale, so a click reaches as far at
   * every zoom. Bump it for touch.
   */
  hitMargin: number;
  /** The free-text annotation currently in text-edit mode (its `contentEditable`
   *  is focused), or null. Distinct from `selected`: you select to move/resize,
   *  you edit to type. */
  editing: Id | null;
  /** Snapping behaviour (alignment guides + rotation). */
  snap: SnapSettings;
  /** Which annotations people may change by hand (editable.ts): the plugin sets it from its settings. */
  editable: EditableKinds;
}

/**
 * The records a gesture works on, read-only: what the engine confirmed with
 * this session's pending changes on top. The plugin builds it; the core never
 * stores a record.
 */
export interface AnnotationView {
  byId: Record<Id, ModelAnnotation>;
  /** Paint order: the document's order, then records created in this session. */
  order: Id[];
}

/** What every transition and read takes: the session composed with the records it works on. */
export type Model = Session & AnnotationView;

/**
 * What one message changed in the records. `put` holds new or changed records
 * as the user produced them; `drop` holds the ids the user deleted. The plugin
 * shows them until the engine writes that carry them settle.
 */
export interface ChangeSet {
  readonly put: readonly ModelAnnotation[];
  readonly drop: readonly Id[];
  /**
   * What each changed record's change means to the engine, by id: the fields
   * it changed, as `update` takes them. None for a new record (its create
   * writes it) or for a change the engine keeps nothing of (a record handed
   * to live rendering, a value set to what it was).
   */
  readonly patches: Readonly<Record<Id, AnnotationPatch>>;
}

/** The result of one message: the next session, the records it changed, and the engine work to do. */
export interface UpdateResult {
  readonly session: Session;
  readonly change: ChangeSet;
  readonly effects: readonly Effect[];
}

/**
 * Selection-chrome geometry in content units — the grab zones and the knob
 * stalk. The core is unit-agnostic and zoom-free: callers own the px→content
 * conversion (settings are CSS px; divide by the page's view scale), so grab
 * zones stay screen-constant across zoom.
 */
export interface ChromeGeometry {
  /** Half-side of a resize/vertex handle's square grab zone. */
  handleTol: number;
  /**
   * The side of a resize handle as it is drawn. A box is small, and laid out
   * as {@link HandleLayout} says, while a side of it is shorter than six of
   * these. Left out, no box is small: every box shows all eight handles on
   * its outline.
   */
  handleSize?: number;
  /** Half-side of the rotate knob's square grab zone. */
  knobTol: number;
  /** How far the rotate knob hangs off the selection edge. */
  knobOffset: number;
  /** `false`: the selection has no rotation handle to grab (it isn't drawn either). */
  rotationHandle?: boolean;
}

export interface PointerInput {
  /** The page the sample resolved against (its own page-space frame). */
  page: PageRef;
  point: Point;
  shift: boolean;
  finish?: boolean;
  /**
   * The page's content box (`{0, 0, crop.width, crop.height}`) — when present,
   * gestures are clamped to it: a move keeps the selection's bounds inside the
   * page (sliding along the edge when the pointer overshoots), resize/create
   * points pin to the edge. Annotations are page-bound; the pointer isn't.
   */
  pageBox?: Rect;
  /**
   * Chrome grab-zone geometry for this event — per-event environmental context
   * exactly like `pageBox` (the caller converts its CSS-px settings by the
   * page's view scale at dispatch). Absent → `DEFAULT_CHROME_GEOM`.
   */
  chrome?: ChromeGeometry;
  /**
   * The page's total display rotation (document /Rotate + view rotation) at the
   * gesture — per-event environmental context like `pageBox`. A creation down
   * captures it on the draft (an `upright` commit counter-rotates against how
   * the page was displayed); edit gestures read it per sample, paired with
   * `scale`, so screen-anchored (`noZoom`/`noRotate`) annotations hit-test and
   * clamp at their effective geometry. Page space itself never rotates.
   */
  displayRotation?: Rotation;
  /**
   * Screen pixels per page unit at the event: the page's view scale. A
   * setting in screen pixels (`snap.alignmentThresholdPx`) is converted by it,
   * so snapping feels the same at every zoom. Absent → 1.
   */
  scale?: number;
  /**
   * The page's zoom relative to its 100% baseline at the event — the other
   * half of the {@link ViewEnv} pair with `displayRotation` (dimensionless,
   * `transform.zoom`; not the px-per-point scale the caller uses for its
   * CSS-px chrome conversion). Absent → 1 (headless callers; screen-anchored
   * bodies then hit-test at rect size).
   */
  zoom?: number;
  /**
   * Lay the created annotation out as the author sees the page at
   * `displayRotation` — the authoring tool's `upright` policy, resolved by the
   * caller (the core knows subtypes, not tools). A box counter-rotates so it
   * reads upright (free text, stamps); a clicked line points the way its
   * `ClickCreate` says on screen. A dragged line and a callout's leader
   * follow the pointer and ignore it.
   */
  upright?: boolean;
  /**
   * Ids invisible to hit-testing and marquee for this event — per-event
   * environmental context like `pageBox`. The caller (plugin shell) resolves
   * its engaged Behaviors (form widgets under a fill tool render their own
   * DOM and must not select/move), so the core stays behavior-agnostic.
   */
  inert?: ReadonlySet<Id>;
}

/**
 * What a bare click (a press-release under the drag threshold) creates for a
 * tool, in PDF points:
 *   - a box, `width` × `height`, whose `anchor` sits on the click: its middle
 *     (`center`, the default) or its top-left corner (`top-left`: free text
 *     hangs where you'll type);
 *   - a line, `length` long, pointing `rotation` degrees clockwise from
 *     rightward, whose `anchor` sits on the click: its middle (`center`, the
 *     default), its start, or its end (an arrow's tip).
 * Under an `upright` tool the anchor, the box's sides and the line's
 * direction are as the person sees the turned page. Resolved from the tool
 * by the caller and passed on the message: the core knows kinds, not tools.
 * The same policy drives the commit, the tool's ghost and a form field's
 * placement (see `resolveClickPlacement`).
 */
export type ClickCreate =
  | { width: number; height: number; anchor?: 'center' | 'top-left' }
  | { length: number; rotation?: number; anchor?: 'center' | 'start' | 'end' };

/**
 * Where a create gesture puts what it makes, on the page and slid inside it:
 * a box and the turn an `upright` tool gives it (degrees clockwise, 0 for
 * none), or a segment from `a` to `b`. A click's comes from the tool's
 * {@link ClickCreate}, a drag's from the dragged points. It says nothing of
 * what is drawn there: each shape family turns it into its shape
 * (`ShapeFamily.placed`), and a form field takes the box as its bounds.
 */
export type Placement =
  | { kind: 'box'; rect: Rect; rot: number }
  | { kind: 'segment'; a: Point; b: Point };

/**
 * The box of each page a command acts on (`{0, 0, width, height}`), by the
 * page's object number. Per-command context, as `pageBox` is a pointer
 * sample's: never stored on the model.
 */
export type PageBoxes = Readonly<Record<number, Rect>>;

export type Message =
  | { type: 'editPointer'; phase: 'down' | 'move' | 'up'; in: PointerInput }
  | { type: 'marqueePointer'; phase: 'down' | 'move' | 'up'; in: PointerInput }
  | {
      type: 'createPointer';
      measure?: MeasurementAppearance;
      capture?: string;
      phase: 'down' | 'move' | 'up';
      subtype: KindName;
      /** The authoring tool's `defaults` key (see {@link Draft}). Defaults to `subtype`. */
      preset?: string;
      /** PDF intent carried by an ink authoring preset. */
      intent?: InkIntent;
      /** The tool's click-create policy (see {@link ClickCreate}). */
      clickCreate?: ClickCreate | false;
      /** The tool's `/F` seed — merged over {@link DRAWN_FLAGS} at commit (a
       *  note tool passes `{ noZoom: true, noRotate: true }`). */
      flags?: Partial<AnnotationFlags>;
      /** Keep a completed ink stroke in the draft until `finishInkDraft`. */
      deferInkCommit?: boolean;
      /** Optional pure straight-line recognition applied to each completed stroke. */
      straightenInk?: InkStraightenOptions;
      in: PointerInput;
    }
  | { type: 'finishInkDraft' }
  | { type: 'finishCreationDraft' }
  | {
      type: 'createCaret';
      page: PageRef;
      anchor: TextEndAnchor;
      flags?: Partial<AnnotationFlags>;
    }
  | {
      type: 'createReplaceText';
      page: PageRef;
      quads: Quad[];
      anchor: TextEndAnchor;
      preset?: string;
    }
  // text markup: build one annotation from the selected text's per-line oriented
  // quads (the `text-selection` create gesture). One message per page the
  // selection covers.
  | {
      type: 'createMarkup';
      subtype: KindName;
      page: PageRef;
      quads: Quad[];
      preset?: string;
      /** The tool's `/F` seed — merged over {@link DRAWN_FLAGS} at commit. */
      flags?: Partial<AnnotationFlags>;
    }
  // live markup preview (the selection rendered as the markup it will become)
  | {
      type: 'setMarkupPreview';
      subtype: KindName;
      /** Per-page quads keyed by `page.pageObjectNumber` (a lookup, not an address). */
      quadsByPage: Record<number, Quad[]>;
      preset?: string;
    }
  | { type: 'clearMarkupPreview' }
  // Without `ids`: clear the selection. With `ids`: drop only those members
  // (the shell prunes annotations whose Behavior just engaged — inert things
  // cannot stay selected).
  | { type: 'deselect'; ids?: Id[] }
  /** Pointer entered/left an annotation (topmost hit id, or null). Pure state. */
  | { type: 'hover'; id: Id | null }
  // Programmatic selection (the data-API `select(ref)` — e.g. auto-selecting
  // a freshly placed form widget). Unknown/unselectable ids are dropped;
  // selecting a group member takes the whole group, like a click would.
  | { type: 'select'; ids: Id[]; add?: boolean }
  // Write engine fields to records, a patch per id: each takes the fields its
  // kind has and may change now (`mayWrite`), so one message restyles a mixed
  // selection. How each is drawn after follows appearance.ts.
  | { type: 'setFields'; patches: Readonly<Record<Id, FieldValues>> }
  // Bold, italic or underline on the selection's text bodies.
  | { type: 'setTextFormat'; format: 'bold' | 'italic' | 'underline'; on: boolean }
  // Link the selection somewhere, or unlink it (`null`): the link kind's own
  // target, or every other linkable kind's attached link.
  | { type: 'setLink'; target: PdfLinkTarget | null }
  // Merge a `/F` flags patch into the selection (or explicit ids). A flag
  // needs update authority only, never an unlocked record: this is how you
  // unlock (Acrobat keeps its Locked checkbox live on a locked annotation).
  // Flags are not appearance: a baked raster stays baked.
  | { type: 'setFlags'; patch: Partial<AnnotationFlags>; ids?: Id[] }
  // Merge fields into a tool's defaults (keyed by its preset).
  | { type: 'setDefaults'; preset: string; patch: FieldValues }
  // Set a tool's defaults to exactly these, dropping any field they leave out.
  | { type: 'replaceDefaults'; preset: string; defaults: FieldValues }
  // Live-adjust snapping (a UI toggle) — merges into `Model.snap`.
  | { type: 'setSnap'; patch: Partial<SnapSettings> }
  // Turn the selection a quarter turn, clockwise (90) or back (-90): the
  // toolbar's rotate buttons. A single shape turns about its own pivot, a
  // multi-selection about the middle of the box around it; locked members stay.
  // With `pageBoxes`, what turned stays on its page: on each page it moves
  // together, by the least that puts it back on the page, as a move keeps it.
  | { type: 'rotateSelection'; degrees: 90 | -90; pageBoxes?: PageBoxes }
  // Reset rotation to the as-authored orientation: box `rot → 0`; vertex points
  // spun by `-rot` about their centroid, `rot → 0`. One patch effect per member.
  // `pageBoxes` keeps what turned on its page, as for `rotateSelection`.
  | { type: 'resetRotation'; pageBoxes?: PageBoxes }
  | { type: 'delete' }
  | { type: 'cancel' }
  /** These records left the view (deleted elsewhere, a refused create): drop every reference to them. */
  | { type: 'forget'; ids: Id[] }
  // free-text editing: enter/leave the focused `contentEditable`, and apply the
  // browser's plain-text result. `setText` flips the annotation to `vector` so
  // the live text shows; its `text` effect writes it.
  | { type: 'beginTextEdit'; id: Id }
  | { type: 'setText'; id: Id; text: string }
  // The editor's rich result (runs of deltas over the body), applied
  // like `setText`; `contents` follows as the projection.
  | { type: 'setRichText'; id: Id; doc: RichTextDocumentInput }
  | { type: 'endTextEdit' };

export type Effect =
  | { type: 'captured'; tool: string; page: PageRef; geometry: Shape }
  /** Write a new record: the draft its annotation was read from. Its ref names the object number it takes. */
  | { type: 'create'; id: Id; draft: AnnotationDraft }
  /** Write one record's change: its entry in the change set's `patches`. `update`
   *  asks for it for every changed record that has one, except typed text, which
   *  its `text` effect writes. Whether the engine's re-baked appearance differs
   *  is the engine's answer, not the core's guess. */
  | { type: 'patch'; id: Id; patch: AnnotationPatch }
  /** Write the edited text of one free-text record. While the user types, the
   *  plugin keeps amending one change with the latest text, and sends it after
   *  a pause. */
  | { type: 'text'; id: Id }
  /** The parent's `link` prop changed on a non-link kind: reconcile its
   *  attached link children (create / retarget / delete) toward `target`
   *  (null = remove them). Declarative — the plugin's reconciler is the only
   *  code that spells out child operations; parents store no link value, the
   *  committed children are the truth (`linkOf` reads them back). Geometry
   *  commits don't emit this: the plugin's write of a `patch` brings an
   *  annotation's attached children along. */
  | { type: 'syncLink'; id: Id; target: PdfLinkTarget | null }
  /** Delete one record from the document. */
  | { type: 'delete'; id: Id };

/**
 * A color a lent record shows in beside its own look, from its lender (a form
 * field's group): a renderer draws it over the record's box as a light fill,
 * `strength` strong, and an edge. It is never part of the record itself.
 */
export interface RecordAccent {
  /** A CSS color. */
  readonly color: string;
  /** How strong the fill shows: from `0`, not at all, to `1`. */
  readonly strength: number;
  /**
   * The setting the color is the value of, by its path (a form's `'form.fields.tintColor'`),
   * for a color that is one and not one the lender worked out (a group's): a renderer lets what
   * overrides that setting win over the color, as the setting's CSS variable does on the web.
   */
  readonly setting?: string;
}

/**
 * The edge a lent record shows when it has no border of its own and no accent, from its lender
 * (a form field in design mode), so a record with no look of its own shows: a renderer draws it
 * around the record's box. It is never part of the record itself.
 */
export interface RecordOutline {
  /** A CSS color, or `null` for the lender's default edge (a form's: the viewer's accent at 55%). */
  readonly color: string | null;
}

/**
 * What a lent record shows while it holds nothing, from its lender (what an
 * empty form field is for): a renderer writes it in the record's box, over
 * its drawing. It is never part of the record itself.
 */
export interface RecordPlaceholder {
  /** A few words. */
  readonly text: string;
  /** The color they are written in: a CSS color. */
  readonly color: string;
  /** Where they sit across the box; left out, where the record aligns its text. */
  readonly align?: 'left' | 'center' | 'right';
}

/** Per-annotation render data — its content geometry + style + live state. */
export interface RenderItem {
  id: Id;
  ref: AnnotationRef | null;
  /**
   * The annotation it draws, as the user sees it (the record's, a gesture
   * in progress aside: that is in `geometry` and `box`). Absent for what isn't
   * made yet: a drawing in progress or a tool's ghost.
   */
  annotation?: Annotation;
  subtype: KindName;
  geometry: Shape;
  /**
   * The box the live drawing is painted into (its family's `drawnBounds`:
   * geometry, stroke, endings, cloud): a box's or caret's own, before its
   * turn (`rot`), the page's for the rest. The renderer paints into this box
   * and does no bounds math of its own.
   */
  box: Rect;
  /**
   * Page-space box the engine appearance raster occupies (the AP `/Rect`),
   * with the live move gesture applied — so a baked annotation's bitmap follows
   * a drag. Only meaningful when `source === 'baked'`; absent otherwise.
   */
  apBox?: Rect;
  /**
   * Rotation (deg, CW) to apply to the baked raster as a view transform —
   * exactly the rotation the engine stripped from it (see `ModelAnnotation.apRot`).
   * Live for `rasterOnly` kinds (a stamp spins with the rotate gesture);
   * absent when the raster already contains its rotation (vertex kinds).
   */
  apRot?: number;
  style: Style;
  /** Text styling (/DA projection) — present for text-bearing kinds (free
   *  text, text/choice widgets). Lets a behavior renderer's focused editor
   *  match the baked appearance's font. */
  text?: TextStyle;
  /**
   * How it paints: the engine's raster (`baked`), live from its description
   * (`vector`), or an annotation not made yet, drawn as it will be: a drawing
   * in progress (`draft`, solid) or the tool's ghost, what a click would
   * place (`ghost`, see-through by `ghostOpacity`).
   */
  source: 'baked' | 'vector' | 'draft' | 'ghost';
  /**
   * The version of the record's engine picture (`ModelAnnotation.pictureVersion`):
   * a picture drawn at another version shows another look of it. Absent for
   * what isn't made yet.
   */
  pictureVersion?: number;
  /**
   * A lent record's live drawing, by its lender (`ModelAnnotation.painter`),
   * upright in `box` (where a gesture has it): `scene(item)` draws it in place
   * of the kind's own. Made when it's first asked for, not before.
   */
  lentScene?: () => readonly SceneNode[];
  /** A lent record's accent (`ModelAnnotation.accent`), drawn over its frame; absent for a record without one. */
  accent?: RecordAccent;
  /** What a lent record shows while it holds nothing (`ModelAnnotation.placeholder`), drawn in its frame; absent for a record without one. */
  placeholder?: RecordPlaceholder;
  /** A lent record's edge (`ModelAnnotation.outline`), drawn around its frame; absent for a record without one. */
  outline?: RecordOutline;
  /** How opaque a ghost paints (0–1); a painter lets `--epdf-ghost-opacity` win over it. */
  ghostOpacity?: number;
  selected: boolean;
  /** The pointer is over this annotation — scene-level hover affordances
   *  (e.g. a redaction mark previews its applied look). */
  hovered?: boolean;
  /**
   * A redaction's overlay text (redact kind only), and the fonts its hover
   * preview draws it in: the fonts plugin's, as the engine picks them for
   * the label's font; without them, its standard font or Helvetica.
   */
  label?: { text: string; repeat: boolean; fonts?: PaintFonts };
  /**
   * The box a painter draws into: `box` before its turn, and that turn,
   * degrees clockwise about the box's middle. Everything the item draws sits
   * upright inside it: its scene, a custom look, or its raster (`raster`).
   * `scale` is how large the page draws the item relative to its own size:
   * 1, except for a body that keeps its size on screen (`noZoom`), drawn
   * smaller on the page as people zoom in. Made from `box` and `rot` by the
   * core; painters read this, not `rot`.
   */
  frame: { box: Rect; rotation: number; scale: number };
  /**
   * The engine's raster inside the frame, for an item that has one: its box
   * relative to the frame's top-left before the frame's turn, and its own turn
   * about its middle. Made from `apBox` and `apRot`; null without a raster box.
   */
  raster: { box: Rect; rotation: number } | null;
  /** A note's or file attachment's icon (`/Name`), which its live drawing draws. */
  icon?: NoteIcon | FileAttachmentIcon;
  measure?: MeasurementAppearance;
  /**
   * Applied rotation (deg, CW), or 0/undefined. For box kinds (`box`/`text-box`)
   * `box` is the unrotated visual box and the renderer applies this rotation
   * about its centre (CSS/SVG transform). For vertex kinds the geometry is
   * already rotated, so this is advisory only — the renderer must not re-apply it.
   */
  rot?: number;
  /**
   * Mix-blend-mode the item composites with against the page (highlights
   * multiply), from its style, for whatever is drawn in its frame: the baked
   * /AP image, a live drawing, a tool's ghost or a drawing in progress. A
   * painter puts it on the frame, never only on what is inside: a frame can
   * group its contents (a turned one, one raised above the page's later
   * layers), and a blend inside a group stops at the group. Undefined = normal
   * compositing.
   */
  blend?: Exclude<BlendMode, 'normal'>;
}

/** The dumb draw vocabulary the framework renderer maps to SVG (page space).
 *  A closed node (rect, ellipse, closed poly) takes the annotation's fill colour;
 *  an open node (line, open poly — open arrows, butt, slash) is stroke-only. The
 *  stroke colour applies to every node. Closed-ness is the only fill signal. */
export type RenderNode =
  | { kind: 'rect'; rect: Rect }
  | { kind: 'ellipse'; rect: Rect }
  | { kind: 'line'; a: Point; b: Point }
  | { kind: 'poly'; points: Point[]; closed: boolean }
  // a precomputed closed path (cloudy border) — `d` is SVG data in page space
  | { kind: 'path'; d: string };

/**
 * How to paint one node. The pure core fills this in (per kind/subtype), and a
 * framework renderer applies it verbatim — so all appearance logic (markup fill vs
 * stroke, blend, dash, derived widths) lives once, in the portable core, not in
 * every framework. Omitted `fill`/`stroke` mean none.
 */
export interface Paint {
  fill?: string;
  stroke?: string;
  width?: number; // stroke width (content units)
  opacity?: number;
  dash?: number[]; // stroke dash (content units)
  blend?: Exclude<BlendMode, 'normal'>;
  lineCap?: 'round'; // stroke-linecap; omitted = the default butt. Round for ink and icons.
  join?: 'round'; // stroke-linejoin; omitted = the default miter. Round for clouds and icons.
  fillRule?: 'evenodd'; // fill-rule; omitted = the default nonzero. Even-odd punches icon holes.
  /** The thinnest line the screen draws, one pixel at any zoom: a stroke of width 0 (ISO 32000-2 §8.4.3.2). */
  hairline?: true;
}

/**
 * A fully-painted draw node: geometry + paint. `scene(item)` returns these and a
 * per-framework painter maps each to one element, applying `paint` — the entire
 * surface a new framework renderer must implement. Supersedes the geometry-only
 * `RenderNode` for rendering; `geomScene` stays the internal geometry helper.
 */
export type SceneNode = (
  | { kind: 'rect'; rect: Rect; paint: Paint }
  | { kind: 'ellipse'; rect: Rect; paint: Paint }
  | { kind: 'line'; a: Point; b: Point; paint: Paint }
  | { kind: 'poly'; points: Point[]; closed: boolean; paint: Paint }
  | { kind: 'path'; d: string; paint: Paint }
  /** Painted (non-interactive) text — `at` is the baseline start point in
   *  content units. Editable text (free text) stays a framework element;
   *  this is for pure pixels, e.g. a measurement's caption. */
  | {
      kind: 'text';
      at: Point;
      text: string;
      fontSize: number;
      fontFamily?: string;
      rotation?: number;
      /** The face it draws in, for whatever draws it to mount (`fontFamily` names it first). */
      program?: SceneFontProgram;
      paint: Paint;
    }
  /** A run of painted text in one font and one direction, as a layout
   *  placed it (a form widget's text): `at` is where its left edge meets the
   *  baseline, `text` its characters in typing order. A right-to-left run is
   *  drawn right to left from its right end, so it ends at `at`; the browser
   *  shapes the run and orders nothing. `plain` turns kerning and ligatures
   *  off, as the engine draws simple scripts. `joinsPrevious` and `joinsNext`
   *  say a letter drawn alone (a comb's cell) is joined to the letter before
   *  or after it in the text: it takes that joined form, drawn with a joiner
   *  (U+200D) on that side. `rotation` turns the run about `at`, degrees
   *  clockwise. `program` is the face it draws in, for whatever draws it to
   *  mount (`fontFamily` names it first). */
  | {
      kind: 'textRun';
      at: Point;
      text: string;
      rtl: boolean;
      plain: boolean;
      joinsPrevious?: boolean;
      joinsNext?: boolean;
      fontSize: number;
      fontFamily: string;
      fontWeight?: number;
      fontStyle?: 'normal' | 'italic';
      rotation?: number;
      program?: SceneFontProgram;
      paint: Paint;
    }
) & {
  /** Drawn only inside this upright rectangle (a widget's text box). */
  clip?: Rect;
};

/**
 * A font program a scene's text draws in: mounted under its own family, in
 * its own weight and style, so the browser takes it as it is.
 */
export interface SceneFontProgram {
  readonly family: string;
  readonly weight: number;
  readonly style: 'normal' | 'italic';
  load(): Promise<Uint8Array>;
}

/** Pure geometry settings for recognising and axis-snapping a freehand stroke. */
export interface InkStraightenOptions {
  /** Maximum `max perpendicular deviation / endpoint distance`. */
  deviationThreshold: number;
  /** Degrees from horizontal/vertical within which the line snaps to that axis. */
  axisSnapDegrees: number;
}

/** What a selection handle reshapes: a box's corner or side, or one point of a line or a polygon. */
export type HandleRole = 'corner' | 'side' | 'point';

export type ChromeNode =
  | { kind: 'outline'; rect: Rect }
  // An oriented selection box: the four corners of the (possibly tilted) OBB in
  // order, for rotatable kinds. The renderer draws the closed quad; `angle` (deg)
  // lets it orient resize cursors. Replaces the axis-aligned `outline` whenever a
  // shape (or group) carries rotation.
  | { kind: 'obb'; corners: [Point, Point, Point, Point]; angle: number }
  // `rot` (deg, CW) tilts the handle glyph itself so it rides a rotated box.
  // `role` says what it reshapes: a box's corner or side, or one point of a
  // line or a polygon; `active` is true while it is being dragged.
  | {
      kind: 'handle';
      at: Point;
      cursor: Cursor;
      rot?: number;
      role: HandleRole;
      active: boolean;
    }
  // The rotate knob: `at` is where the grab dot sits (hanging off the top edge),
  // `from` the edge anchor the connector stalk draws to.
  | { kind: 'rotate-knob'; at: Point; from: Point }
  // A live alignment guide (see `Guide`) — drawn while a snapped move is active.
  | { kind: 'guide'; axis: 'x' | 'y'; at: number; lo: number; hi: number }
  // Rotation guides while a rotate gesture is active: finished line segments —
  // chords of the page through the pivot — so painters just draw. Two `axis`
  // lines (the fixed 0°/90° reference cross) + one `indicator` at the live
  // `angle` (the same snapped angle the rotation badge shows and the commit
  // applies: `rotationAnchor`).
  | {
      kind: 'rotate-guides';
      center: Point;
      angle: number;
      lines: Array<{ a: Point; b: Point; role: 'axis' | 'indicator' }>;
    }
  | { kind: 'marquee'; rect: Rect };
