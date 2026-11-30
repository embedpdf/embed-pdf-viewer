/**
 * @embedpdf/core-annotation — the pure annotation brain.
 *
 * `update(model, message)` → { session, change, effects } · view (pageItems +
 * chrome). Per-kind page-space geometry (rect/ellipse · line · poly ·
 * quads), stroke+fill hit-testing, cursors, the select + create tools. No DOM,
 * no engine, no framework — the part that ports to Rust/Crux. See README.md.
 */
export {
  update,
  newRecordsAtMost,
  initialModel,
  initialSession,
  sameSession,
  dropsWaitingInk,
  EMPTY_CHANGE,
  defaultsFor,
  lineEndingsOf,
  toolAnnotation,
  rotateDraftDelta,
  selectionInBox,
} from './update';
export {
  clampRectToBox,
  gesturePlacement,
  isDrag,
  MIN_DRAG,
  placedBoxFields,
  placedShape,
  resolveClickPlacement,
  type GestureForm,
  type PlacementFrame,
} from './placement';
export { computeMoveSnap, type SnapResult } from './snap';
export {
  pageItems,
  unmadeItem,
  type LentPaint,
  iconOf,
  chrome,
  selectedItems,
  textBoxes,
  textBoxOf,
  selectionBoundsOnPage,
  selectionAnchor,
  selectionKnob,
  creationDraftAnchor,
  rotationAnchor,
  annotationAnchor,
} from './view';
export type { TextBox } from './view';
export {
  hitTest,
  cursorAt,
  isSelectable,
  isMovable,
  canMove,
  isOnTextBox,
  paintedOf,
  type Target,
} from './hit';
// Rich text run algebra (pure): what the editor binding and the plugin's
// selection styling compute with.
export {
  applyStyleToRange,
  bodyFromTextStyle,
  faceForFont,
  isPlainRichText,
  locateOffset,
  normalizeRuns,
  paragraphsFromPlainText,
  plainTextOf,
  rangeHasStyle,
  restyleRuns,
  richDocOf,
  richTextLength,
  sameStyleDelta,
  splitRunsAt,
  styleAt,
  typeWithStyle,
  withoutStyle,
  type FontLookup,
  type NamedFont,
  type RichTextRange,
  type RichTextStyleDelta,
} from './richtext';
// The CSS family the browser draws an annotation's font with.
export { groupKeyOf, groupMembers, expandGroups, groupCaps, type GroupCaps } from './group';
export { isAttachedLink, isConversationOnly, isSubstrateOnly } from './plane';
export { linkChildrenOf, linkOf } from './links';
// `/F` annotation flags: the predicates are the one spec interpretation.
export {
  DRAWN_FLAGS,
  FLAG_KEYS,
  NO_ANNOTATION_FLAGS,
  annotContentsEditable,
  annotInteractive,
  annotDeletable,
  annotTransformable,
  flagsEqual,
  interactive,
  mergeFlags,
  viewable,
  type AnnotationFlags,
  type FlagBearer,
} from './flags';
// What people may change by hand: the session's `editable` rule, beside the flags.
export {
  editableKindOf,
  isContentsEditableByHand,
  isDeletableByHand,
  isEditableByHand,
  isTransformableByHand,
  type EditableKind,
  type EditableKinds,
  type MeasurementIntent,
} from './editable';
// Screen-anchored (`noZoom`/`noRotate`) bodies: display-transform exemptions.
// One projection (`anchoredGeometry`) + its exact inverse (`unanchoredGeometry`),
// shared by render / hit / chrome / gestures.
export {
  anchorModeOf,
  anchorOf,
  anchoredBox,
  anchoredGeometry,
  anchoredStrokeWidth,
  unanchoredGeometry,
  type AnchorMode,
  type ViewEnv,
} from './anchor';
// The kinds: one declaration per kind (kinds/), by name.
export {
  defineKind,
  KINDS,
  kindNamed,
  NO_CAPS,
  type AnnotationKind,
  type AnnotationOption,
  type AnnotationProperty,
  type FlagKey,
  type KindCaps,
} from './kinds';
export {
  initialTextStyle,
  kindTakesLink,
  propertiesOf,
  selectionProperties,
  sharedProperties,
} from './props';
export { FLAG_PROPERTIES, LINE_ENDING_NAMES } from './kinds/fields';
export { engineSubtypeOf, readOfDefaults, widgetAppearanceOf } from './record/defaults';
export {
  geomScene,
  geomBounds,
  geomVisualBounds,
  geomHit,
  geomPainted,
  geomHandleLayout,
  geomHandles,
  geomTranslate,
  geomDragHandle,
  selectionBounds,
  selectionQuad,
  turnPivotOf,
  pointInQuad,
  // rotation
  geomRotation,
  geomRotateAbout,
  geomResetRotation,
  obbFromGeometry,
  rotateKnob,
  placeRotateKnob,
  DEFAULT_CHROME_GEOMETRY,
  isRotatableGeometry,
  // upright placement
  uprightRotation,
  uprightAnchoredRect,
  fitStampBox,
  ROTATE_KNOB_OFFSET,
  // group scaling
  geomScaleAbout,
  groupResizeAnchor,
  groupResizeBox,
  groupResizeFactors,
} from './geometry';
export {
  rectFromPoints,
  unionRect,
  RECT_HANDLES,
  rotatedHandleCursor,
  rotatedAabb,
  normalizeDeg,
  standingRect,
  transposedAboutCenter,
  type RectHandle,
} from './rect';
// The shape families: everything the core does with one kind of shape.
export {
  boxFamily,
  caretFamily,
  familyChosenBy,
  familyOf,
  pointsFamily,
  quadsFamily,
  textBoxFamily,
  type Corners,
  type ShapeFamily,
} from './shapes';
export type { BoxShape, TurnedBox } from './shapes/box';
export { caretFromAnchor, caretRectFromAnchor, type CaretShape } from './shapes/caret';
export type { QuadsShape } from './shapes/quads';
export {
  MITER_LIMIT,
  drawnStrokesOf,
  type InkShape,
  type LineShape,
  type PointsShape,
  type PolyShape,
} from './shapes/points';
export { calloutEnd, textPlateInset, type CalloutLine, type TextBoxShape } from './shapes/text-box';
// A record: the engine annotation it holds, read (who it is, its shape, how
// it is drawn, how its text is set), written back as engine fields, and
// read as the engine writes it while a write is on its way.
export {
  annotationAfter,
  annotationOfNew,
  fromDTO,
  groupOf,
  irtOf,
  kindOf,
  linkChildRects,
  orientationPatch,
  refOf,
  shapeOf,
  styleOf,
  textOf,
  withShape,
  withValues,
  writableTarget,
} from './record';
export { cloudyPath } from './cloudy';
// What an annotation paints, and the two questions a click and the marquee ask of it.
export { bodyPieces, paintedNear, paintedTouches, type PaintedPiece } from './painted';
export * from './measurement';
export * from './measurement-shape';
// How an annotation is drawn: the engine's raster, or live (see appearance.ts).
export {
  drawnAfter,
  drawsLive,
  sourceOfConfirmed,
  sourceOfNew,
  type DrawState,
} from './appearance';
export { annotationSelectionFrame, type SelectionFrame } from './selection';
export { hasLiveDrawing, scene } from './scene';
export { straightenInkStroke } from './ink';
export type { BlendMode } from '@embedpdf/engine-core/runtime';
export type {
  AnnotationView,
  ChangeSet,
  ModelAnnotation,
  ChromeGeometry,
  ChromeNode,
  HandleRole,
  Cursor,
  CreationDraftAnchor,
  RotationAnchor,
  Draft,
  Effect,
  Shape,
  Guide,
  Handle,
  HandleLayout,
  HandleSpread,
  Id,
  InkStraightenOptions,
  Model,
  Message,
  ClickCreate,
  Placement,
  PageBoxes,
  PointerInput,
  FieldValues,
  QuadRing,
  Rect,
  LineEnding,
  LineEndings,
  Paint,
  Session,
  UpdateResult,
  RecordAccent,
  RecordOutline,
  RecordPlaceholder,
  RenderItem,
  RenderNode,
  SceneFontProgram,
  SceneNode,
  SnapSettings,
  Stroke,
  Style,
  KindName,
  TextAlign,
  TextEndAnchor,
  Quad,
  TextStyle,
  Point,
} from './types';
