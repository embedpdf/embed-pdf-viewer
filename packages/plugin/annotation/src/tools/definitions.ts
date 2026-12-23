/**
 * The annotation tool registry — the one place that says which tools exist and
 * what each one authors. A tool is a named authoring preset, not a new kind: it
 * binds an `id` to a PDF `subtype`, its `defaults` (the engine fields what it
 * draws takes: a draft without its shape), a cursor, and the interaction tags
 * it turns on. Two tools can share a subtype but differ in
 * defaults (an "arrow" is a `line` with an arrowhead default), which is exactly
 * why defaults are keyed by the tool id (the `preset`), never by the subtype.
 *
 * The built-in {@link DEFAULT_TOOLS} are the standard tool set; an embedder
 * changes them or adds to them with `annotationPlugin({ tools: [...] })`. The
 * entries apply in order: one with a taken id changes that tool, a new id adds
 * a tool, and `extends` copies a tool defined before it, so a preset is one line.
 */
import type {
  AnnotationFlags,
  ClickCreate,
  FieldValues,
  InkStraightenOptions,
  KindName,
} from '@embedpdf/core-annotation';
import {
  ANNOTATION_FIELD_NAMES,
  type AnnotationDraft,
  type AnnotationSubtype,
  type BinarySource,
  type RichTextBody,
  type WidgetAppearance,
} from '@embedpdf/engine-core/runtime';
import type { ToolTouch } from '@embedpdf/plugin-interaction/contract';

import type { AfterCreateSettings } from '../contract';

/**
 * How a stamp-family tool resolves the image bytes it places — pure data, so a
 * tool table stays JSON-serializable (config can come from a file, a DB, or the
 * server). Evaluated at click time, so the user picks the spot first, then the
 * source:
 *   - `{ kind: 'bytes' }` — fixed bytes: a company rubber-stamp.
 *   - `{ kind: 'prompt' }` — ask the environment for bytes. The plugin does not
 *     know how (a file dialog is DOM); the file-picker port (`FilePickerProvider`),
 *     installed by the framework adapter, fulfils it. Resolve `null` there to cancel.
 */
export type StampSourceSpec = { kind: 'bytes'; source: BinarySource } | PromptSourceSpec;

/**
 * The ask-the-environment resolution, shared by every click-then-pick tool
 * (a stamp's `'prompt'` source, the file-attachment tool). `accept` is the
 * file-dialog filter the picker request carries — a UX hint only, the engine
 * sniffs/validates the bytes for real. Unset = any file.
 */
export interface PromptSourceSpec {
  kind: 'prompt';
  accept?: string;
}

/**
 * The tool `stamps.arm` activates — and the only tool an armed payload survives
 * onto (plus the legacy `annotation-stamp` tag, honoured for embedder configs
 * written before the tags were unified). Placement consults the armed payload
 * before the active tool's own `source` spec, so a payload must not outlive
 * its tool onto a sibling stamp preset: an `image` preset's click has to open
 * its own picker, not silently place whatever the stamp panel last armed.
 */
export const ARMED_STAMP_TOOL_ID = 'stamp';

/** Declarative result of committing a text selection while a tool is active. */
export type SelectionAuthoring =
  | { kind: 'markup' }
  | { kind: 'text-edit'; operation: 'insert' | 'replace' };

/**
 * The tool's ghost: a see-through copy of what a click would place, following
 * the pointer, drawn with the tool's current defaults exactly where and as
 * the click will make it. `true` shows it half see-through, `{ opacity }`
 * as opaque as you say (0–1; `--epdf-ghost-opacity` wins over it from CSS),
 * `false` hides it. It shows only where a click creates: a tool whose click
 * makes nothing (ink, a polygon, `clickCreate: false`) has none, and it hides
 * over an annotation or text, where the click does something else.
 * The cursor says which tool is active; the ghost says where the click lands.
 */
export type GhostPolicy = boolean | { opacity: number };

/** A resolved ghost: how opaque it paints, or `false` for none. */
export type ResolvedGhost = false | { opacity: number };

/** How opaque a ghost paints unless its tool says. */
export const GHOST_OPACITY = 0.5;

/** A tool's ghost setting, resolved: `true` is half see-through. */
const resolveGhost = (ghost: GhostPolicy): ResolvedGhost =>
  ghost === true ? { opacity: GHOST_OPACITY } : ghost;

/** Time/geometry policy for freehand ink authoring. */
export interface InkAuthoringOptions {
  /** Group strokes made within this interval into one `/InkList`; 0 commits immediately. */
  groupStrokesMs?: number;
  /** Optional pure straight-line recognition applied to each completed stroke. */
  straighten?: InkStraightenOptions;
}

/**
 * The fields no tool's defaults may set: where the annotation goes (that comes
 * from the drawing), its identity and relationships, and what the engine
 * stamps or keeps by itself.
 */
const NOT_DEFAULTS = [
  'ref',
  'page',
  'index',
  'hasAppearance',
  'appearanceState',
  'nm',
  'rect',
  'box',
  'linePoints',
  'vertices',
  'inkList',
  'quadPoints',
  'calloutLine',
  'captionCenter',
  'measure',
  'reply',
  'popup',
  'parent',
  'groupId',
  'author',
  'createdAt',
  'modifiedAt',
  'userId',
  'createdBy',
  'modifiedBy',
  'importedBy',
  'actions',
] as const;
type NotDefault = (typeof NOT_DEFAULTS)[number];

const WIDGET_BOX_FIELDS = ['color', 'interiorColor', 'strokeWidth', 'borderStyle'] as const;
const WIDGET_TEXT_FIELDS = [
  ...WIDGET_BOX_FIELDS,
  'fontFamily',
  'fontSize',
  'fontColor',
  'textAlign',
] as const;
/** A push button's: its text, and where it shows its caption and its image (an image field's `image`). */
const WIDGET_BUTTON_FIELDS = [...WIDGET_TEXT_FIELDS, 'layout'] as const;

/** Every field of an engine kind a tool's defaults may set: any field but the ones above. */
const draftDefaults = (subtype: AnnotationSubtype): readonly string[] =>
  ANNOTATION_FIELD_NAMES[subtype].filter(
    (name) => !(NOT_DEFAULTS as readonly string[]).includes(name),
  );

/**
 * The fields each known authoring kind's defaults may set: any field a create
 * from the tool takes besides where it goes, flags and `contents` included.
 * A key outside it stops the app at startup, naming the tool and the field.
 */
export const TOOL_DEFAULT_FIELDS = {
  square: draftDefaults('square'),
  circle: draftDefaults('circle'),
  line: draftDefaults('line'),
  polygon: draftDefaults('polygon'),
  polyline: draftDefaults('polyline'),
  ink: draftDefaults('ink'),
  'free-text': draftDefaults('free-text'),
  'free-text-callout': draftDefaults('free-text'),
  highlight: draftDefaults('highlight'),
  underline: draftDefaults('underline'),
  strikeout: draftDefaults('strikeout'),
  squiggly: draftDefaults('squiggly'),
  caret: draftDefaults('caret'),
  redact: draftDefaults('redact'),
  stamp: draftDefaults('stamp'),
  link: draftDefaults('link'),
  text: draftDefaults('text'),
  'file-attachment': draftDefaults('file-attachment'),
  // Widget client kinds (the form plugin's palette tools): box styling for
  // every family, `/DA` text styling for the text-bearing ones. The engine
  // maps them onto /MK //BS //DA //Q.
  'widget-text': WIDGET_TEXT_FIELDS,
  'widget-choice': WIDGET_TEXT_FIELDS,
  'widget-button': WIDGET_BUTTON_FIELDS,
  'widget-toggle': WIDGET_BOX_FIELDS,
  'widget-radio': WIDGET_BOX_FIELDS,
  // The bare box every other widget family ingests as (a signature field's
  // widget among them): box styling only, no text to style.
  'widget-box': WIDGET_BOX_FIELDS,
} as const satisfies Record<string, readonly string[]>;

export type ToolAuthoringKind = keyof typeof TOOL_DEFAULT_FIELDS;
/** The draft a kind's creates are: a callout is a free text; a form tool's kind is a widget's appearance. */
type ToolDraftOf<K extends ToolAuthoringKind> = K extends `widget-${string}`
  ? Partial<
      Pick<WidgetAppearance, (typeof TOOL_DEFAULT_FIELDS)[K][number] & keyof WidgetAppearance>
    >
  : Omit<
      Partial<
        Extract<AnnotationDraft, { subtype: K extends 'free-text-callout' ? 'free-text' : K }>
      >,
      NotDefault | 'subtype' | 'richText'
    >;
/** A tool's rich text is its body: the formatting what it types starts with. */
type ToolRichText = {
  richText?: { body: Partial<RichTextBody> };
};
/**
 * The defaults a tool of kind `K` takes: any field of what it draws, flags
 * included, except where it goes (`box`, `rect`, points), which the drawing
 * gives.
 */
export type ToolDefaultsFor<K extends ToolAuthoringKind> = ToolDraftOf<K> &
  (K extends 'free-text' | 'free-text-callout' ? ToolRichText : unknown);

/**
 * A tool definition — the public config vocabulary. Every field except `id` is
 * optional: the common cases are "configure a built-in" (`{ id, defaults }`) and
 * "add a preset" (`{ id, extends, defaults }`).
 */
export interface AnnotationToolDefinition<K extends ToolAuthoringKind = ToolAuthoringKind> {
  /** Stable tool id — the value passed to `activateTool` and the `defaults` key. */
  id: string;
  /** Start from a copy of a tool defined before this entry: a built-in, an
   *  earlier entry, or a tool registered while the app runs. The copy takes
   *  everything but its `meta`, and own fields win. A later change to that
   *  tool doesn't reach this one. */
  extends?: string;
  /** The routing kind this tool authors — the core's client kind (the geometry
   *  it draws + the props key). Usually the PDF subtype, but not always:
   *  `free-text-callout` routes the callout gesture onto a free-text
   *  annotation, and `widget-text`/`widget-choice`/`widget-toggle`/`widget-radio` are client
   *  views of the one PDF `widget` subtype (a form tool's commit goes through
   *  `doc.forms`, never this plugin — see the form plugin's tool table).
   *  Defaults to the inherited kind, or the id when neither is given. */
  subtype?: KindName;
  /** The kind whose editable fields a style panel shows for this tool.
   *  Defaults to `subtype`. */
  fieldsKind?: string;
  /** Advanced: the `defaults` key this tool reads/writes. Defaults to the id, and
   *  that is almost always right — override it only to alias a shared defaults bag
   *  (the built-in insert-caret tool points its preset at the `caret` key). */
  preset?: string;
  /** The engine fields what the tool draws takes, besides its shape: a draft
   *  without its shape, merged over any inherited defaults (each value whole).
   *  The engine's defaults fill in what they leave out. */
  defaults?: ToolDefaultsFor<K>;
  /**
   * `/F` annotation flags seeded on everything this tool creates, merged over
   * the drawn default (`print` set — Acrobat parity) and any inherited seed.
   * A note tool passes `{ noZoom: true, noRotate: true }` so its icons stay
   * screen-sized and upright (the spec's rule for Text annotations).
   */
  flags?: Partial<AnnotationFlags>;
  /** The pointer cursor while this tool is active. Defaults inherited / `crosshair`. */
  cursor?: string;
  /** Interaction capability tags this tool enables (which handlers wake up). */
  enables?: string[];
  /**
   * How the click-to-place payload resolves. Stamps take the full spec
   * ({@link StampSourceSpec}: fixed bytes or prompt); file attachments are
   * prompt-only ({@link PromptSourceSpec} — the file always comes from the
   * environment). Other kinds carry no payload.
   */
  source?: K extends 'stamp'
    ? StampSourceSpec
    : K extends 'file-attachment'
      ? PromptSourceSpec
      : never;
  /** What a committed text selection authors. Omit for pointer/click tools. */
  selection?: SelectionAuthoring;
  /** Ink-only stroke grouping and straightening policy. */
  ink?: K extends 'ink' ? InkAuthoringOptions : never;
  /**
   * Place annotations upright: counter-rotate what this tool creates against the
   * page's total display rotation (document /Rotate + any stage view rotation),
   * so it reads horizontally exactly as the author saw it — Adobe's behaviour
   * for stamps and text on rotated pages. WYSIWYG at authoring time: the
   * rotation is baked into the annotation, so a save keeps what the author saw
   * (other viewers apply only /Rotate — document that when view rotation is in
   * play). A drawing without a reading direction bakes no turn: a clicked
   * square or circle swaps its sides instead, so it shows its `clickCreate`
   * size as the author sees the page, and a clicked line points the way its
   * `clickCreate` says there; a drag, and a callout's leader, follow the
   * pointer. Default: on for the built-in `stamp`, `free-text`, `note`,
   * `attachment`, `square`, `circle` and `line` tools, off elsewhere.
   */
  upright?: boolean;
  /**
   * What a bare click creates ({@link ClickCreate}): a default-size shape
   * centred on the point, a default-length line centred on it, free text's
   * type-here box hanging from it — page-clamped, in PDF pt. `false` =
   * drag-only. Defaults: on for the built-in square/circle/line/free-text,
   * off elsewhere.
   */
  clickCreate?: ClickCreate | false;
  /**
   * The tool's ghost ({@link GhostPolicy}). Defaults: inherited, else off;
   * on for the built-in click-to-place tools (stamp, note, attachment).
   */
  ghost?: GhostPolicy;
  /**
   * What happens after this tool creates an annotation: select it, keep the
   * tool, start typing in a text box or a note. Wins over the `afterCreate`
   * setting for every tool; what it leaves out comes from there.
   */
  afterCreate?: Partial<AfterCreateSettings>;
  /** Your own data, such as a label and an icon for a toolbar that builds itself
   *  from the tool table. The plugin keeps it and never reads it, and a tool
   *  made with `extends` starts without it. */
  meta?: Record<string, unknown>;
}

export interface BuiltinToolKindMap {
  square: 'square';
  circle: 'circle';
  line: 'line';
  distance: 'line';
  perimeter: 'polyline';
  area: 'polygon';
  calibrate: 'line';
  polygon: 'polygon';
  polyline: 'polyline';
  ink: 'ink';
  'ink-highlight': 'ink';
  'free-text': 'free-text';
  'free-text-callout': 'free-text-callout';
  highlight: 'highlight';
  underline: 'underline';
  strikeout: 'strikeout';
  squiggly: 'squiggly';
  'insert-text': 'caret';
  'replace-text': 'strikeout';
  redact: 'redact';
  stamp: 'stamp';
  note: 'text';
  attachment: 'file-attachment';
  link: 'link';
}

type DirectToolDef = {
  [K in ToolAuthoringKind]: Omit<AnnotationToolDefinition<K>, 'subtype'> & { subtype: K };
}[ToolAuthoringKind];
// A key a shape doesn't take is `?: undefined`, not `?: never`: without `strictNullChecks` (plain
// JavaScript, a non-strict app) a missing `never` key can't tell the shapes apart, so the union is
// read as one, `id: 'highlight'` widens to `string` and no shape takes it.
type BuiltinToolOverride = {
  [I in keyof BuiltinToolKindMap]: Omit<
    AnnotationToolDefinition<BuiltinToolKindMap[I]>,
    'id' | 'extends' | 'subtype'
  > & {
    id: I;
    extends?: undefined;
    subtype?: undefined;
  };
}[keyof BuiltinToolKindMap];
type ExtendedBuiltinToolDef = {
  [I in keyof BuiltinToolKindMap]: Omit<
    AnnotationToolDefinition<BuiltinToolKindMap[I]>,
    'extends' | 'subtype'
  > & {
    extends: I;
    subtype?: undefined;
  };
}[keyof BuiltinToolKindMap];

/** Public tool input: known overrides, known-base presets, or an explicit subtype. */
export type AnnotationToolInput = DirectToolDef | BuiltinToolOverride | ExtendedBuiltinToolDef;

/** A fully-resolved tool — what the plugin, handlers, and registration loop read. */
export interface ResolvedTool {
  id: string;
  /** Routing token for the draw core + the created annotation's PDF subtype. */
  subtype: KindName;
  /** The `defaults` key (always the tool id) — keeps same-subtype tools apart. */
  preset: string;
  /** The kind whose properties the style panel shows (`propertiesOf(kindNamed(…))`). */
  fieldsKind: string;
  cursor: string;
  enables: ReadonlySet<string>;
  defaults?: FieldValues;
  /** `/F` seed for created annotations (see {@link AnnotationToolDefinition.flags}). */
  flags?: Partial<AnnotationFlags>;
  source?: StampSourceSpec;
  selection?: SelectionAuthoring;
  ink?: InkAuthoringOptions;
  /** Counter-rotate creations against the page's display rotation (see
   *  {@link AnnotationToolDefinition.upright}). */
  upright: boolean;
  /** What a bare click creates, or `false` for drag-only. */
  clickCreate: ClickCreate | false;
  /** The tool's ghost ({@link GhostPolicy}): how opaque it paints, or `false` for none. */
  ghost: ResolvedGhost;
  /** Its own `afterCreate` (see {@link AnnotationToolDefinition.afterCreate}), over the setting. */
  afterCreate?: Partial<AfterCreateSettings>;
  /** A line gesture is captured, not created ({@link CAPTURE_TOOLS}). */
  capture: boolean;
  meta?: Record<string, unknown>;
}

/**
 * The tools whose line gesture is captured instead of created: the measurement
 * plugin turns the calibrate tool's two points into a scale. A tool that
 * extends one captures too.
 */
const CAPTURE_TOOLS: ReadonlySet<string> = new Set(['calibrate']);

// ── field groups shared by the built-ins (keeps the table readable) ──────────
const DRAW_TAGS = ['annotation-draw', 'annotation-edit'];
/** This viewer's drawing red: shapes, lines and text boxes start in it. */
const HOUSE_RED = '#e5484d';
const MARKUP_TAGS = ['text-select', 'annotation-edit'];

/**
 * What one finger does while this annotation tool is active (`Tool.touch`):
 * drag-create tools (shape/ink draw and text-markup select) take it as `'draw'`
 * (a finger draws or marks, two fingers navigate: the drawing-app convention).
 * Click-to-place tools (stamp, note) are `'tap'`: a tap places, and drags keep
 * scrolling. Derived from the gesture tags, so custom registered tools inherit
 * the right behavior. Only annotation-owned tools run through this: the
 * built-in `pointer` tool also enables `text-select`, but the hub registers it.
 */
export const toolTouchOf = (enables: ReadonlySet<string>): ToolTouch =>
  enables.has('annotation-draw') || enables.has('text-select') ? 'draw' : 'tap';

/**
 * The built-in tools, as data (shapes + lines + ink
 * + free text in the draw channel, text markup + caret behind text selection, and
 * the click-to-place stamp). Order is display-neutral; the toolbar owns layout.
 */
export const DEFAULT_TOOLS: AnnotationToolInput[] = [
  // shapes / lines / ink / free text — the `annotation-draw` gesture.
  // Draw tools carry click-create defaults (a bare click places a
  // default-size annotation). Their ghost is off: they are drag-first, so the
  // size usually comes from the drag, and `ghost: true` turns it on.
  {
    id: 'square',
    subtype: 'square',
    cursor: 'crosshair',
    enables: DRAW_TAGS,
    defaults: { color: HOUSE_RED, strokeWidth: 6 },
    // A click shows 80 wide and 60 tall as the page is seen, turned or not.
    clickCreate: { width: 80, height: 60 },
    upright: true,
  },
  {
    id: 'circle',
    subtype: 'circle',
    cursor: 'crosshair',
    enables: DRAW_TAGS,
    defaults: { color: HOUSE_RED, strokeWidth: 6 },
    // A click shows 80 wide and 60 tall as the page is seen, turned or not.
    clickCreate: { width: 80, height: 60 },
    upright: true,
  },
  {
    id: 'line',
    subtype: 'line',
    cursor: 'crosshair',
    enables: DRAW_TAGS,
    defaults: { color: HOUSE_RED, strokeWidth: 6 },
    // A click lays it centred on the point, pointing right as the page shows.
    clickCreate: { length: 80 },
    upright: true,
  },
  {
    id: 'distance',
    extends: 'line',
    clickCreate: false,
    defaults: {
      intent: 'line-dimension',
      strokeWidth: 1,
      lineEndings: { start: 'closed-arrow', end: 'closed-arrow' },
      captionEnabled: true,
      captionPosition: 'inline',
      leader: { length: 12, extension: 5, offset: 0 },
    },
  },
  {
    id: 'calibrate',
    extends: 'line',
    enables: ['annotation-draw'],
    defaults: { strokeWidth: 1 },
    clickCreate: false,
  },
  {
    id: 'polygon',
    subtype: 'polygon',
    cursor: 'crosshair',
    enables: DRAW_TAGS,
    defaults: { color: HOUSE_RED, strokeWidth: 6 },
  },
  {
    id: 'polyline',
    subtype: 'polyline',
    cursor: 'crosshair',
    enables: DRAW_TAGS,
    defaults: { color: HOUSE_RED, strokeWidth: 6 },
  },
  {
    id: 'perimeter',
    extends: 'polyline',
    defaults: {
      intent: 'polyline-dimension',
      strokeWidth: 1,
      lineEndings: { start: 'none', end: 'none' },
      captionEnabled: true,
    },
  },
  {
    id: 'area',
    extends: 'polygon',
    defaults: { intent: 'polygon-dimension', strokeWidth: 1, captionEnabled: true },
  },
  {
    id: 'ink',
    subtype: 'ink',
    cursor: 'crosshair',
    enables: DRAW_TAGS,
    defaults: { color: '#ef4444', strokeWidth: 6, blendMode: 'normal' },
    ink: { groupStrokesMs: 800 },
  },
  {
    id: 'ink-highlight',
    extends: 'ink',
    defaults: { intent: 'ink-highlight', color: '#ffcd45', strokeWidth: 14, blendMode: 'multiply' },
    ink: {
      straighten: { deviationThreshold: 0.15, axisSnapDegrees: 15 },
    },
  },
  {
    id: 'free-text',
    subtype: 'free-text',
    cursor: 'crosshair',
    enables: DRAW_TAGS,
    defaults: { color: HOUSE_RED, strokeWidth: 2, fontColor: '#ef4444' },
    upright: true,
    // Top-left anchored: the box hangs where you'll type (the kind's reading
    // feel); shapes default to `center`. Anchoring is explicit policy data.
    clickCreate: { width: 180, height: 40, anchor: 'top-left' },
  },
  {
    // Authors the `free-text-callout` kind: a `free-text` annotation with a
    // leader and a box. Its leader defaults to an open arrowhead.
    // `upright` applies to the text box only: on a rotated page it commits
    // counter-rotated (readable), while the leader tip/knee stay page-space
    // anchors — see the core's `calloutPointer`.
    id: 'free-text-callout',
    subtype: 'free-text-callout',
    cursor: 'crosshair',
    enables: DRAW_TAGS,
    defaults: { color: HOUSE_RED, strokeWidth: 6, lineEnding: 'open-arrow' },
    upright: true,
  },
  // text markup — the `text-select` gesture (inert without a selection plugin).
  // Base cursor is the plain arrow: the I-beam appears only where the action is
  // possible, via the selection handler's over-text claim (which an app can
  // replace with the tool's icon: the hub's `setToolCursor`).
  {
    id: 'highlight',
    subtype: 'highlight',
    cursor: 'default',
    enables: MARKUP_TAGS,
    defaults: { color: '#ffe16a', blendMode: 'multiply' },
    selection: { kind: 'markup' },
  },
  // Redaction marking — the composed tool: over text it rides the selection
  // gesture (per-line quad marks, like a highlight); anywhere else it drag-
  // draws an area mark. One tool, both modes; the destructive apply lives in
  // plugin-redaction.
  {
    id: 'redact',
    subtype: 'redact',
    cursor: 'crosshair',
    enables: ['text-select', 'annotation-draw', 'annotation-edit'],
    defaults: {
      color: '#e44234',
      interiorColor: '#000000',
      fontSize: 14,
      fontColor: '#ffffff',
      opacity: 1,
    },
    selection: { kind: 'markup' },
  },
  {
    id: 'underline',
    subtype: 'underline',
    cursor: 'default',
    enables: MARKUP_TAGS,
    defaults: { color: '#ef4444' },
    selection: { kind: 'markup' },
  },
  {
    id: 'strikeout',
    subtype: 'strikeout',
    cursor: 'default',
    enables: MARKUP_TAGS,
    defaults: { color: '#ef4444' },
    selection: { kind: 'markup' },
  },
  {
    id: 'squiggly',
    subtype: 'squiggly',
    cursor: 'default',
    enables: MARKUP_TAGS,
    defaults: { color: '#ef4444' },
    selection: { kind: 'markup' },
  },
  {
    // The insert-caret tool authors a `caret` from a text selection. Its defaults
    // live under the `caret` preset — the key `createCaret` resolves.
    id: 'insert-text',
    subtype: 'caret',
    fieldsKind: 'caret',
    preset: 'caret',
    cursor: 'default',
    enables: MARKUP_TAGS,
    defaults: { color: '#ef4444' },
    selection: { kind: 'text-edit', operation: 'insert' },
  },
  {
    id: 'replace-text',
    subtype: 'strikeout',
    fieldsKind: 'strikeout',
    cursor: 'default',
    enables: MARKUP_TAGS,
    defaults: { color: '#ef4444' },
    selection: { kind: 'text-edit', operation: 'replace' },
  },
  // stamp — click-to-place; 'prompt' asks the environment through the one
  // file-picker port (the React adapter wires a file dialog by default; an
  // embedder can pass fixed bytes instead). `accept` narrows the dialog to
  // what the engine's stamp sniffer takes anyway.
  {
    id: ARMED_STAMP_TOOL_ID,
    subtype: 'stamp',
    cursor: 'copy',
    enables: ['annotation-place', 'annotation-edit'],
    source: { kind: 'prompt', accept: 'image/png,image/jpeg,application/pdf' },
    upright: true,
    ghost: true,
  },
  // link — drag an invisible hit rectangle; the target is set afterwards
  // through the selection editor (create-then-edit), unless a preset carries
  // a fixed one (`{ id: 'docs-link', extends: 'link', defaults: { target: … } }`).
  // While this tool is active the navigation plane stands down (no `link-nav`),
  // so existing links become plain editable rects.
  {
    id: 'link',
    subtype: 'link',
    cursor: 'crosshair',
    enables: DRAW_TAGS,
  },
  // sticky note ("comment") — click-to-place, no payload: each click drops a
  // fixed 20×20 icon (engine-baked /AP from /C + /Name), screen-sized and
  // upright per the spec's Text-icon rule (the noZoom/noRotate seed). Its
  // ghost is the icon under the pointer, so the cursor is a plain plus.
  {
    id: 'note',
    subtype: 'text',
    cursor: 'crosshair',
    enables: ['annotation-place', 'annotation-edit'],
    defaults: { icon: 'comment', color: '#facc15' },
    flags: { noZoom: true, noRotate: true },
    upright: true,
    ghost: true,
  },
  // file attachment — click-to-place with the spot-first-file-second rule:
  // the click opens the installed file-picker port (a file dialog by
  // default; `accept` unset = any file — attaching any format is the point);
  // the picked file embeds at the clicked point. Like the note's, its ghost
  // is the icon under the pointer, so the cursor is a plain plus.
  {
    id: 'attachment',
    subtype: 'file-attachment',
    cursor: 'crosshair',
    enables: ['annotation-place', 'annotation-edit'],
    source: { kind: 'prompt' },
    defaults: { icon: 'paperclip', color: '#facc15' },
    flags: { noZoom: true, noRotate: true },
    upright: true,
    ghost: true,
  },
];

/** Merge two tools' defaults, `right` over `left`, each value whole. */
function mergeDefaults(left?: FieldValues, right?: FieldValues): FieldValues | undefined {
  return left && right ? { ...left, ...right } : (right ?? left);
}

/**
 * A tool from `definition`, starting from `base` when it has one: the base's
 * kind, behavior and defaults, with the definition's own fields over them. The
 * base's `meta` stays behind, since it says which button the base is.
 */
function toolFrom(definition: AnnotationToolDefinition, base?: ResolvedTool): ResolvedTool {
  const subtype = (definition.subtype ?? base?.subtype ?? definition.id) as KindName;
  return {
    id: definition.id,
    subtype,
    preset: definition.preset ?? definition.id,
    fieldsKind: definition.fieldsKind ?? base?.fieldsKind ?? subtype,
    cursor: definition.cursor ?? base?.cursor ?? 'crosshair',
    enables: new Set(definition.enables ?? (base ? [...base.enables] : [])),
    defaults: mergeDefaults(base?.defaults, definition.defaults),
    flags: base?.flags || definition.flags ? { ...base?.flags, ...definition.flags } : undefined,
    source: definition.source ?? base?.source,
    selection: definition.selection ?? base?.selection,
    ink: base?.ink || definition.ink ? { ...base?.ink, ...definition.ink } : undefined,
    upright: definition.upright ?? base?.upright ?? false,
    clickCreate: definition.clickCreate ?? base?.clickCreate ?? false,
    ghost: resolveGhost(definition.ghost ?? base?.ghost ?? false),
    afterCreate:
      base?.afterCreate || definition.afterCreate
        ? { ...base?.afterCreate, ...definition.afterCreate }
        : undefined,
    capture: CAPTURE_TOOLS.has(definition.id) || (base?.capture ?? false),
    meta: definition.meta,
  };
}

/** `tool` with a change for its id merged over it: the same tool, `meta` included. */
function changeTool(tool: ResolvedTool, change: AnnotationToolDefinition): ResolvedTool {
  return {
    ...toolFrom({ ...change, preset: change.preset ?? tool.preset }, tool),
    meta: tool.meta || change.meta ? { ...tool.meta, ...change.meta } : undefined,
  };
}

function validateDefaults(tool: ResolvedTool): void {
  if (!tool.defaults) return;
  const allowed = TOOL_DEFAULT_FIELDS[tool.subtype as ToolAuthoringKind];
  // Unknown/custom routing kinds remain extensible; known built-ins are strict.
  if (!allowed) return;
  const keys = new Set<string>(allowed);
  for (const key of Object.keys(tool.defaults)) {
    if (!keys.has(key)) {
      throw new Error(
        `[annotation] tool '${tool.id}' does not support default '${key}' for '${tool.subtype}'`,
      );
    }
  }
}

/**
 * Apply one tool entry to `tools` and return the tool it leaves under its id.
 * An entry with `extends` makes a tool from a copy of that tool as it is now,
 * in place of any tool with its id; an entry whose id is taken changes that
 * tool; any other entry adds one. A copy is a copy: a later change to the tool
 * it came from doesn't reach it.
 */
export function applyTool(
  tools: Map<string, ResolvedTool>,
  entry: AnnotationToolInput,
): ResolvedTool {
  let tool: ResolvedTool;
  if (entry.extends) {
    const base = tools.get(entry.extends);
    if (!base) {
      throw new Error(
        `[annotation] tool '${entry.id}' extends '${entry.extends}', which isn't defined before it`,
      );
    }
    tool = toolFrom(entry, base);
  } else {
    const current = tools.get(entry.id);
    tool = current ? changeTool(current, entry) : toolFrom(entry);
  }
  validateDefaults(tool);
  tools.set(tool.id, tool);
  return tool;
}

/**
 * The tool table: {@link DEFAULT_TOOLS}, then `entries`, each applied in order
 * by {@link applyTool}. So a change to a built-in reaches only that built-in, and
 * an entry's `extends` sees the tool as the entries before it left it.
 */
export function buildToolRegistry(
  entries: readonly AnnotationToolInput[] = [],
): Map<string, ResolvedTool> {
  const tools = new Map<string, ResolvedTool>();
  for (const entry of [...DEFAULT_TOOLS, ...entries]) applyTool(tools, entry);
  return tools;
}
