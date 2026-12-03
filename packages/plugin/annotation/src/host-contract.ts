/**
 * @embedpdf/plugin-annotation/contract/host — the host lens: render
 * projections, sync, pointer routing, ghosts, the markup bridge and the
 * extension seams. Same runtime token as the public one, typed wider.
 */
import { createHostToken } from '@embedpdf/core';
import type { DocumentEvent, EventHook, PredictedOp, Unsubscribe } from '@embedpdf/core';
import type {
  ChromeNode,
  Effect,
  Id,
  Model,
  RecordAccent,
  Rect,
  RenderItem,
  SceneNode,
  KindName,
  LentPaint,
  TextEndAnchor,
  Quad,
  Point,
  ViewEnv,
} from '@embedpdf/core-annotation';
import type { Rotation } from '@embedpdf/core-geometry';
import type {
  AnnotationAppearanceImage,
  AnnotationPosition,
  AnnotationRef,
  ChangeOp,
  ImageSource,
  PageMeasurementViewport,
  PageRef,
  PdfMeasure,
  RichTextParagraph,
  SerializedEngineError,
} from '@embedpdf/engine-core/runtime';
import type {
  AnnotationCommitEntry,
  AnnotationCommitResult,
} from '@embedpdf/plugin-actions/contract/host';
import type { AppearancePicture } from '@embedpdf/plugin-render/contract/host';

import type {
  Annotation,
  AnnotationAnchor,
  AnnotationCapability,
  AnnotationSelectionAnchor,
  ArmedStampInfo,
  ArmedStampPreview,
  Behavior,
  LinkNavItem,
  TextItem,
  ImageGhost,
  ImageGhostPlace,
} from './contract';
import { AnnotationToken as PublicAnnotationToken } from './token';
import type { ResolvedTool } from './tools/definitions';

export * from './contract';
export type { AnnotationModel } from './model';
export {
  ANNOTATION_DRAW_PRIORITY,
  ANNOTATION_EDIT_PRIORITY,
  ANNOTATION_MARQUEE_PRIORITY,
  ANNOTATION_PLACE_PRIORITY,
} from './priorities';

/**
 * One annotation's look at rest in one of its states, as the render layer
 * paints it: the engine's picture, or, while the annotation's create is on
 * its way, the one this device made (a placed stamp's preview), which the
 * engine's replaces. `version` is the record's picture version it shows
 * (`RenderItem.pictureVersion`): one drawn at another version shows another look.
 */
export interface AnnotationAppearancePicture extends Pick<
  AnnotationAppearanceImage,
  'ref' | 'mode' | 'state' | 'rect' | 'drawingSize'
> {
  readonly image: ImageSource;
  readonly version: number;
}

/**
 * A sibling plugin that lends this plugin records it owns (the form plugin's
 * widgets), so they are selected, moved, resized, restyled and deleted with
 * the annotation tools. This plugin never stores them: it shows them as the
 * lender says, and an edit of one becomes the lender's ops, in the same change
 * as the rest of the edit.
 */
export interface AnnotationLender {
  /** Who owns the records, for a refusal that sends you there (`'form'`). */
  readonly owner: string;
  /**
   * Its records as the engine confirmed them and as they show, each list the
   * same object until it changes; `null` while it lends none.
   */
  records(): {
    readonly confirmed: readonly Annotation[];
    readonly shown: readonly Annotation[];
  } | null;
  /**
   * The ops that write a message's effects on its records, all at once:
   * `model` is the model the message left, `before` the one it started from
   * (a record it deleted is there).
   */
  opsOf(effects: readonly Effect[], model: Model, before: Model): readonly ChangeOp[];
  /** What undoing these ops looks like. */
  undoOf(ops: readonly ChangeOp[]): readonly PredictedOp[];
  /** The ops that move these records of one page to `position` in its drawing order. */
  reorderOps(
    page: PageRef,
    refs: readonly AnnotationRef[],
    position: AnnotationPosition,
  ): readonly ChangeOp[];
  /**
   * The ops that copy these records, as the lender copies its own (a form's
   * widgets: a radio button's copy joins its group, any other widget's is a
   * new field), each moved by `offset`, on `page` when one is named; and the
   * copies' refs, in the order of the records given. A record it leaves out
   * has no copy. Resolves once the object numbers the ops take are there.
   */
  copyOps(
    refs: readonly AnnotationRef[],
    placement: {
      readonly page?: PageRef;
      readonly offset?: { readonly x: number; readonly y: number };
    },
  ): Promise<{ readonly ops: readonly ChangeOp[]; readonly copies: readonly AnnotationRef[] }>;
  /** Whether this session may change, delete and copy the record. */
  getAuthority(record: Annotation): {
    readonly update: boolean;
    readonly delete: boolean;
    readonly copy: boolean;
  };
  /** What its records' pictures on a page depend on: a new value means new pictures. */
  getPictureEpoch(page: PageRef): string;
  /** A record's confirmed picture version; kept for one that went, so an undo brings it back with it. */
  getPictureVersion(record: AnnotationRef): number;
  /**
   * The record's look as it shows isn't its confirmed look yet, whatever changed it (a restyle,
   * a resize, one just placed, a change the lender made itself): it draws live, by its
   * {@link painter}, until the engine's picture of it is there.
   */
  isPending(record: AnnotationRef): boolean;
  /**
   * What the lender paints over a record, all of it at once ({@link LentPaint}): how it draws
   * the record live (`painter`: the record upright in a box, its own or where a gesture has it,
   * in page space; a record with one draws live while a gesture reshapes it, as a square does),
   * the color it shows in beside its own look (`accent`: a form field's tint), what it shows
   * while it holds nothing (`placeholder`: what an empty form field is for), and its edge when
   * it has no border of its own and no accent (`outline`: so a form field with no look shows in
   * design mode). `null` for a record it paints nothing over. Read again whenever
   * {@link records} hands out a new object, and what it answers then is what shows: the accent,
   * the placeholder and the outline are compared by what they say, the `painter` as the function
   * it is. So hand out the same function while it draws the record the same, and another one
   * when it draws it another way; a new function every time is right, and makes the record again
   * every time.
   */
  paintOf?(record: Annotation): LentPaint | null;
  /**
   * The same for the record one of the lender's tools would place on `page`: its live drawing
   * (from the tool's live defaults), accent, outline and placeholder. The tool's ghost and the
   * drag that places one paint it, so a placed record and its tool's ghost can't look two ways.
   * `null` for a tool the lender doesn't place.
   */
  toolPaintOf?(toolId: string, page: PageRef): LentPaint | null;
  /**
   * How the lender draws the record live, for a lender without {@link paintOf}, which says it
   * as its `painter`: one that has `paintOf` is not asked for this.
   */
  painter?(record: Annotation): ((box: Rect) => readonly SceneNode[]) | null;
  /**
   * The color a record shows in beside its own look, and how strong, for a lender without
   * {@link paintOf}, which says it as its `accent`: one that has `paintOf` is not asked for
   * this. Read again whenever {@link records} hands out a new object.
   */
  accentOf?(record: Annotation): RecordAccent | null;
  /** Its records' pictures on a page, at rest, in every state, each with its record's picture version. */
  renderAppearances(
    page: PageRef,
    scale: number,
    signal?: AbortSignal,
  ): Promise<readonly AppearancePicture[]>;
}

export interface RecalibrationReport {
  page: PageRef;
  scale: PdfMeasure;
  /** Page-wide read failure: no complete annotation set was available to recalculate. */
  error?: SerializedEngineError;
  updated: AnnotationRef[];
  skipped: {
    ref: AnnotationRef;
    reason: 'no-authority' | 'locked' | 'foreign-measure' | 'unavailable';
  }[];
  failed: { ref: AnnotationRef; error: SerializedEngineError }[];
}

export interface CapturedAnnotationDraft {
  tool: string;
  page: PageRef;
  from: Point;
  to: Point;
}

/**
 * Ghost render buckets: powers of two from 128 px up to `cap`. The same policy
 * the page renderer uses — one bitmap per size class, never per zoom step.
 */
export function previewBucket(devicePixelWidth: number, maxWidth = 4096): number {
  const px = Math.max(128, Math.ceil(devicePixelWidth));
  return Math.min(maxWidth, 2 ** Math.ceil(Math.log2(px)));
}

/**
 * The host (framework) surface: everything the render layer, the interaction hub,
 * and sibling plugins need, on top of the public {@link AnnotationCapability}.
 * Host-only: sibling plugins and framework adapters import the token from
 * `@embedpdf/plugin-annotation/contract/host`. Never use it from application code.
 */
export interface AnnotationHostCapability extends AnnotationCapability {
  // ── measurement seam ──
  setPageViewports(
    page: PageRef,
    viewports: PageMeasurementViewport[] | undefined,
    fallback: PdfMeasure,
  ): void;
  /**
   * Resolves once the document's measurements can be re-measured: the
   * annotations loaded (a failed load retried) and every pending load settled.
   */
  whenRemeasurable(): Promise<void>;
  /**
   * Stage the update of every measurement on `page` to `scale`, at once, so a
   * group (`ctx.changes.group`) takes it into its change. What it staged is
   * `updated`; a refused change refuses all of it. `error` is set, and
   * nothing staged, when the annotations aren't loaded.
   */
  stageRemeasure(page: PageRef, scale: PdfMeasure): RecalibrationReport;
  /** A distance draft was captured (the measurement plugin turns it into a calibration). */
  readonly onDraftCaptured: EventHook<CapturedAnnotationDraft>;
  getDistanceCreationPage(): PageRef | null;
  /**
   * Whether a shape that is made click by click waits for its next click: a
   * polygon's or polyline's next corner, a callout's knee or box, a distance
   * line's placement. That click is the shape's, also where it lands on an
   * existing annotation.
   */
  hasCreationAwaitingClick(): boolean;

  // ── render projections (page space; a view env projects for a rotated / zoomed view) ──
  /**
   * The selection's anchor as a page shows it: its rotation handle where the
   * page's view puts it (screen-sized, so it depends on the zoom), for a menu
   * that stays clear of it. `selection.getAnchor()` is the same without a view.
   */
  getSelectionAnchorIn(view: {
    scale?: number;
    rotation?: Rotation;
    zoom?: number;
  }): AnnotationSelectionAnchor | null;
  /**
   * Where UI attaches to one annotation (its page and the box around what it
   * shows, a drag in progress included), or `null` for one that isn't here.
   * Without a view, an annotation that keeps its size on screen carries
   * `boundsIn` for the view it's shown in.
   */
  getAnnotationAnchor(ref: AnnotationRef, view?: ViewEnv): AnnotationAnchor | null;
  listPageItems(page: PageRef, view?: ViewEnv): RenderItem[];
  /**
   * The text boxes the layer draws as elements: the ones typed in or redrawn
   * live. A saved, idle one shows its engine picture instead.
   */
  listTextItems(page: PageRef, view?: ViewEnv): TextItem[];
  /**
   * One free text's text box in every state, saved and idle included: for a
   * renderer that draws the box itself (`useRichTextEditor`), which no
   * engine picture is drawn under. `null` for one that isn't a free text here.
   */
  getTextItem(ref: AnnotationRef, view?: ViewEnv): TextItem | null;
  listChromeNodes(page: PageRef, scale?: number, rotation?: Rotation, zoom?: number): ChromeNode[];
  listLinkItems(page: PageRef): LinkNavItem[];
  /**
   * What a page's pictures depend on: its baked records at their picture
   * versions, the stamps this session placed, the pictures kept for an undone
   * delete and the lender's widgets. Load the pictures again when it changes,
   * or when the appearance scale (`render.getAppearanceScale`) does.
   */
  getAppearanceEpoch(page: PageRef): string;
  /**
   * Every picture a page's annotations show at rest, in every state, each
   * with its record's picture version: the engine's (through the render
   * plugin; none without it), the lender's, and this session's placed stamps.
   */
  renderAppearances(
    page: PageRef,
    scale: number,
    signal?: AbortSignal,
  ): Promise<AnnotationAppearancePicture[]>;

  // ── sync ──
  /**
   * Resolves once the annotations mirror has applied every confirmed change
   * it knows of, including page re-reads that events started.
   */
  whenSynced(): Promise<void>;

  // ── text editing (the editor's draft path: shown at once, written after a pause) ──
  getEditingId(): Id | null;
  beginTextEditAt(
    page: PageRef,
    point: Point,
    scale?: number,
    rotation?: Rotation,
    zoom?: number,
  ): boolean;
  draftContents(ref: AnnotationRef, text: string): void;
  /** Returns the paragraphs it keeps: the text typed at the caret takes a style chosen there. */
  draftRichText(
    ref: AnnotationRef,
    doc: { paragraphs: RichTextParagraph[] },
  ): { paragraphs: RichTextParagraph[] };
  setTextSelection(ref: AnnotationRef, range: { start: number; end: number } | null): void;
  /**
   * The CSS family list a face is drawn with in a text box (`id`; `null` for
   * none yet): the font programs the engine draws it in, with the fonts
   * plugin installed.
   */
  getCssFontFamily(
    face: { family: string; weight: number; italic: boolean },
    id: string | null,
  ): string;
  /** The family a CSS family a text box was drawn with stands for, for text the browser drew itself. */
  getFamilyOfCss(cssFamily: string): string | undefined;

  // ── pointer routing ──
  getHitKind(
    page: PageRef,
    point: Point,
    scale?: number,
    rotation?: Rotation,
    zoom?: number,
    touch?: boolean,
  ): 'handle' | 'rotate' | 'group-handle' | 'annot' | 'empty';
  claimsTouchAt(
    page: PageRef,
    point: Point,
    scale?: number,
    rotation?: Rotation,
    zoom?: number,
  ): boolean;
  getCursorAt(
    page: PageRef,
    point: Point,
    scale?: number,
    rotation?: Rotation,
    zoom?: number,
  ): string | null;
  hoverAt(
    at: {
      page: PageRef;
      point: Point;
      scale?: number;
      rotation?: Rotation;
      zoom?: number;
    } | null,
  ): void;
  editPointer(
    phase: 'down' | 'move' | 'up',
    page: PageRef,
    point: Point,
    shift: boolean,
    scale?: number,
    rotation?: Rotation,
    zoom?: number,
    touch?: boolean,
  ): void;
  marqueePointer(
    phase: 'down' | 'move' | 'up',
    page: PageRef,
    point: Point,
    shift: boolean,
    scale?: number,
    rotation?: Rotation,
    zoom?: number,
  ): void;
  createPointer(
    tool: string,
    phase: 'down' | 'move' | 'up',
    page: PageRef,
    point: Point,
    finish?: boolean,
    displayRotation?: Rotation,
  ): void;
  /**
   * Make the pen drawing that waits for its next stroke an annotation now,
   * as its tool's `afterCreate` says. A stroke still being drawn is left alone.
   */
  finishInkDraft(): void;
  /** Place with the active tool at a click; `displayRotation` and `zoom` are the page's view there. */
  placeAt(page: PageRef, point: Point, displayRotation?: Rotation, zoom?: number): boolean;
  placeArmedStamp(page: PageRef, point: Point, displayRotation?: Rotation): boolean;
  requestStampAt(page: PageRef, point: Point, displayRotation?: Rotation): boolean;

  // ── markup bridge (the selection plugin meets the text tools) ──
  /**
   * Turn the text selection into what the tool makes of it (markup, a caret,
   * a replace-text pair) and clear the selection; `false`, and nothing, for a
   * tool that makes nothing of a selection, without create authority, or
   * without a selection.
   */
  applyToolToSelection(toolId: string): boolean;
  createMarkup(subtype: KindName, page: PageRef, quads: Quad[], preset?: string): void;
  createCaret(page: PageRef, anchor: TextEndAnchor): void;
  createReplaceText(page: PageRef, quads: Quad[], anchor: TextEndAnchor, preset?: string): void;
  previewMarkup(subtype: KindName, quadsByPage: Record<number, Quad[]>, preset?: string): void;
  clearMarkupPreview(): void;

  // ── ghosts and previews (tools/ghost.ts) ──
  /**
   * Put the tool's ghost at a hover, what a click there would make;
   * `displayRotation` and `zoom` are the page's view there. The handler that
   * would take the click calls it, only where the click would reach it and
   * the user may create; a tool without a ghost clears it.
   */
  hoverGhostAt(
    toolId: string,
    page: PageRef,
    point: Point,
    displayRotation?: Rotation,
    zoom?: number,
  ): void;
  clearGhost(): void;
  /**
   * Show the armed stamp's ghost in a box instead of at the pointer: where a sibling plugin's
   * click there puts the stamp (the signature plugin's mark, fitted into a field). The handler
   * that would take the click calls it on hover, as `hoverGhostAt`'s does; `null` gives the
   * ghost back to the pointer. A place that names what the stamp goes into (`into`) shows on
   * the ghost (`getImageGhost(page).into`), so the plugin that draws it leaves out what the
   * stamp will cover. A new or dropped arm and a tool change clear it.
   */
  hoverGhostIn(place: ImageGhostPlace | null): void;
  /**
   * A sibling plugin's placement gesture with one of this plugin's tools (the
   * form palette's drag-to-place): its press and the pointer now, and
   * `displayRotation`, the page's view at the press, which an upright tool
   * lays its drag out by. Once it is a drag, the page paints what releasing
   * places; under that the tool's ghost still shows the click.
   */
  previewPlacement(
    toolId: string,
    page: PageRef,
    from: Point,
    to: Point,
    displayRotation?: Rotation,
  ): void;
  clearPlacementPreview(): void;
  /**
   * A stamp's ghost on a page, for the render layer's `<img>`: the armed stamp, or the hovered
   * tool's fixed bytes. Its `preview` renders the image.
   */
  getImageGhost(page: PageRef): ImageGhost | null;
  /** The armed stamp: a new object on every arm, null when nothing is armed. */
  getArmedStamp(): ArmedStampInfo | null;
  /**
   * Render the armed stamp's ghost preview for a device pixel width (cached per size bucket).
   *
   * @deprecated Use `getImageGhost(page)?.preview`, which also renders a tool's fixed stamp.
   */
  renderArmedStampPreview(devicePixelWidth?: number): Promise<ArmedStampPreview | null>;

  // ── extension ──
  /**
   * Show a sibling's records with the annotations and edit them with the same
   * tools (see {@link AnnotationLender}). One lender at a time; returns the
   * release.
   */
  lend(lender: AnnotationLender): Unsubscribe;
  listResolvedTools(): ResolvedTool[];
  getResolvedTool(id: string): ResolvedTool | null;
  getToolSubtype(id: string): KindName;
  registerBehavior(behavior: Behavior): Unsubscribe;
  /** The engaged behavior that owns this annotation now, or `null`. */
  getBehaviorFor(annotation: Annotation): Behavior | null;
  pruneEngagedSelection(): void;
  commitScriptEffects(entries: AnnotationCommitEntry[]): Promise<AnnotationCommitResult>;
}

/**
 * The annotation capability token, typed to the full
 * {@link AnnotationHostCapability} (the package internals and `/contract/host`
 * use this view). The package root exports the same runtime token narrowed to
 * {@link AnnotationCapability}.
 */
export const AnnotationToken = createHostToken<AnnotationHostCapability>(PublicAnnotationToken);
