/**
 * Rich text editor binding — the one contentEditable mechanics module for a
 * FreeText annotation, shared by every framework adapter (React, Angular,
 * Vue, Svelte…) so editing can never drift between them:
 *
 *   • render a rich document (runs of style deltas over a body) into the
 *     element as paragraphs of inline-styled spans
 *   • serialise the element back into runs on `input` — inline styles only,
 *     never computed styles, so the editor cannot invent properties
 *   • map the DOM selection to flat offsets over the plain projection (and
 *     back), and keep the caret through a model-driven re-render
 *   • hold re-renders during IME composition, paste as plain text, forward
 *     Cmd/Ctrl+B/I/U as commands
 *
 * The browser owns typing; this module only translates. The policy — what a
 * command does to the document, when to commit, what a family maps to —
 * belongs to the host (the annotation plugin), reached through the
 * structural {@link RichTextEditorHost}: @embedpdf/web imports no plugin,
 * per the layering law. The return shape is a Svelte action; the other
 * frameworks call the same two functions from their effects.
 *
 * Offsets: positions in the plain projection — paragraphs joined by `\n`,
 * runs concatenated, a hard break inside a run is a `\n` too. The same
 * arithmetic the core's run algebra uses.
 *
 * Known limits, by design: the browser's native undo stack does not span a
 * host-driven restyle; DOM line wrapping approximates the engine's layout,
 * the appearance stream is the truth.
 */

import { scrollToShow } from './scroll-to-show';
import { observeWebFonts } from './web-font';
import {
  firstLineShiftFor,
  lineModelFor,
  webFontMetrics,
  type WebFontMetrics,
} from './web-font-metrics';

export type RichTextEditorDecoration = 'underline' | 'line-through' | 'word';
export type RichTextEditorScript = 'normal' | 'sub' | 'super';
export type RichTextEditorAlign = 'left' | 'center' | 'right' | 'justify';

/** A run's style delta — the engine's `RichTextRunStyle`, structurally. */
export interface RichTextEditorStyle {
  family?: string;
  weight?: number;
  italic?: boolean;
  size?: number;
  color?: string;
  decoration?: RichTextEditorDecoration[];
  script?: RichTextEditorScript;
  letterSpacing?: number;
  horizontalScale?: number;
  unknown?: string;
}

export interface RichTextEditorRun {
  text: string;
  style?: RichTextEditorStyle;
}

export interface RichTextEditorParagraph {
  align?: RichTextEditorAlign;
  dir?: 'ltr' | 'rtl';
  runs: RichTextEditorRun[];
}

/** The document the editor renders and produces (the engine's input shape). */
export interface RichTextEditorDocument {
  paragraphs: RichTextEditorParagraph[];
}

export interface RichTextEditorRange {
  start: number;
  end: number;
}

export type RichTextEditorCommand = 'bold' | 'italic' | 'underline';

/** A run's face: the family, weight and italic its font is chosen by. */
export interface RichTextEditorFace {
  family: string;
  weight: number;
  italic: boolean;
}

/** What the binding needs from the plugin — structural, no plugin import. */
export interface RichTextEditorHost {
  /**
   * The element's content changed by typing: here is the serialised
   * document. Returns the document the host keeps when it isn't this one (it
   * gave the text typed at the caret a style chosen there): the element shows
   * it before the next keystroke reads the element again.
   */
  onInput(doc: RichTextEditorDocument): RichTextEditorDocument | void;
  /** The selection inside the editor moved (null: the editor has none). */
  onSelectionChange(range: RichTextEditorRange | null): void;
  /** A keyboard command the host applies to the current selection. */
  onCommand(command: RichTextEditorCommand): void;
  /**
   * The CSS family list a face is drawn with: the font program the engine
   * draws it in, when the host knows it. Asked again on every update, so a
   * span follows when the answer changes (a font list that arrived).
   */
  cssFontFamily(face: RichTextEditorFace): string;
  /**
   * The family a CSS family the editor drew with stands for (a program's
   * family, the face it is): for a span the browser made itself (a span this
   * binding draws keeps its family as data), and for the line model, which
   * draws a standard family's lines as the engine does. Without it, a family
   * reads back as it is.
   */
  familyOfCss?(cssFamily: string): string | undefined;
}

export interface RichTextEditorProps {
  document: RichTextEditorDocument;
  /** Screen px per page unit (the page scale): sizes are page points. */
  scale: number;
  /** The face of text without its own family, weight or italic: the element's. Helvetica when absent. */
  body?: RichTextEditorFace;
}

const DEFAULT_BODY: RichTextEditorFace = { family: 'Helvetica', weight: 400, italic: false };

export interface RichTextEditorBinding {
  update(props: RichTextEditorProps): void;
  /** The current selection as flat offsets, or null when not in the editor. */
  selection(): RichTextEditorRange | null;
  /** Place the selection (after the host restyled the document). */
  select(range: RichTextEditorRange): void;
  detach(): void;
}

// ---- Minimal DOM shapes (so the pure parts test with fake nodes) ---------------

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

export interface EditorStyle {
  marginTop?: string;
  lineHeight?: string;
  fontWeight: string;
  fontStyle: string;
  textDecoration: string;
  textDecorationLine?: string;
  color: string;
  fontSize: string;
  fontFamily: string;
  verticalAlign: string;
  letterSpacing: string;
  textAlign: string;
  direction: string;
}

export interface EditorNode {
  nodeType: number;
  nodeName: string;
  /** An element's `data-*` attributes: a drawn span keeps its run's family in `family`. */
  dataset?: Record<string, string | undefined>;
  nodeValue?: string | null;
  childNodes: ArrayLike<EditorNode>;
  parentNode?: EditorNode | null;
  style?: EditorStyle;
}

export interface EditorElement extends EditorNode {
  style: EditorStyle;
  appendChild(node: EditorNode): unknown;
}

export interface EditorDocumentFactory {
  createElement(tag: string): EditorElement;
  createTextNode(text: string): EditorNode;
}

export interface EditorRoot extends EditorNode {
  ownerDocument: EditorDocumentFactory | null;
  appendChild(node: EditorNode): unknown;
  replaceChildren?(...nodes: EditorNode[]): void;
  removeChild?(node: EditorNode): unknown;
  firstChild?: EditorNode | null;
}

function isBlock(node: EditorNode): boolean {
  if (node.nodeType !== ELEMENT_NODE) return false;
  const name = node.nodeName.toUpperCase();
  return name === 'DIV' || name === 'P';
}

function isBreak(node: EditorNode): boolean {
  return node.nodeType === ELEMENT_NODE && node.nodeName.toUpperCase() === 'BR';
}

function lastChild(node: EditorNode): EditorNode | undefined {
  return node.childNodes[node.childNodes.length - 1];
}

/**
 * A `<br>` that nothing follows inside its block (or the root) is the
 * browser's caret placeholder, not content — even wrapped in a span, as
 * Chrome does for a new styled line. Every other break is a hard line break.
 */
function isTrailingBreak(node: EditorNode, root: EditorNode): boolean {
  for (let current: EditorNode = node; ; ) {
    const parent = current.parentNode;
    if (!parent) return false;
    if (lastChild(parent) !== current) return false;
    if (parent === root || isBlock(parent)) return true;
    current = parent;
  }
}

function contains(root: EditorNode, node: EditorNode | null | undefined): boolean {
  for (let current = node; current; current = current.parentNode) if (current === root) return true;
  return false;
}

// ---- Style ↔ CSS ---------------------------------------------------------------

const HEX = /^#([0-9a-f]{6})$/i;
const RGB = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i;

function cssColorToHex(css: string): string | undefined {
  const trimmed = css.trim();
  if (HEX.test(trimmed)) return trimmed.toUpperCase();
  const match = RGB.exec(trimmed);
  if (!match) return undefined;
  const hex = (channel: string) =>
    Math.max(0, Math.min(255, Number(channel)))
      .toString(16)
      .padStart(2, '0');
  return `#${hex(match[1]!)}${hex(match[2]!)}${hex(match[3]!)}`.toUpperCase();
}

function firstFamily(css: string): string | undefined {
  const first = css
    .split(',')[0]
    ?.trim()
    .replace(/^["']|["']$/g, '');
  return first ? first : undefined;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The inline style declarations a span carries, as a style delta. Only what
 *  the span itself sets: an unset property means "inherit", never a value. A
 *  CSS family reads back through `familyOfCss`, by default as it is. */
export function styleDeltaOf(
  style: EditorStyle | undefined,
  scale: number,
  familyOfCss: (cssFamily: string) => string | undefined = (cssFamily) => cssFamily,
): RichTextEditorStyle {
  const delta: RichTextEditorStyle = {};
  if (!style) return delta;
  const weight = style.fontWeight;
  if (weight) {
    const parsed = weight === 'bold' ? 700 : weight === 'normal' ? 400 : Number(weight);
    if (Number.isFinite(parsed) && parsed > 0) delta.weight = parsed;
  }
  if (style.fontStyle) delta.italic = style.fontStyle === 'italic' || style.fontStyle === 'oblique';
  const decoration = style.textDecorationLine || style.textDecoration;
  if (decoration) {
    delta.decoration = decoration
      .split(/\s+/)
      .filter(
        (keyword): keyword is 'underline' | 'line-through' =>
          keyword === 'underline' || keyword === 'line-through',
      );
  }
  if (style.color) {
    const hex = cssColorToHex(style.color);
    if (hex) delta.color = hex;
  }
  const script = style.verticalAlign;
  if (script === 'sub' || script === 'super') delta.script = script;
  if (style.fontSize && !delta.script) {
    const px = parseFloat(style.fontSize);
    if (Number.isFinite(px) && scale > 0) delta.size = round2(px / scale);
  }
  if (style.fontFamily) {
    const css = firstFamily(style.fontFamily);
    const family = css ? familyOfCss(css) : undefined;
    if (family) delta.family = family;
  }
  if (style.letterSpacing) {
    const px = parseFloat(style.letterSpacing);
    if (Number.isFinite(px) && scale > 0) delta.letterSpacing = round2(px / scale);
  }
  return delta;
}

/** The face a run draws in: its own family, weight and italic over the body's. */
function faceOf(delta: RichTextEditorStyle, body: RichTextEditorFace): RichTextEditorFace {
  return {
    family: delta.family ?? body.family,
    weight: delta.weight ?? body.weight,
    italic: delta.italic ?? body.italic,
  };
}

/** Whether a run names its own face: then it draws in that face's family list, not the element's. */
const namesFace = (delta: RichTextEditorStyle): boolean =>
  delta.family !== undefined || delta.weight !== undefined || delta.italic !== undefined;

function applyStyleDelta(
  style: EditorStyle,
  delta: RichTextEditorStyle,
  scale: number,
  fonts: { body: RichTextEditorFace; cssFontFamily: (face: RichTextEditorFace) => string },
): void {
  if (delta.weight !== undefined) style.fontWeight = String(delta.weight);
  if (delta.italic !== undefined) style.fontStyle = delta.italic ? 'italic' : 'normal';
  if (delta.decoration !== undefined) {
    const lines = delta.decoration.map((decoration) =>
      decoration === 'word' ? 'underline' : decoration,
    );
    style.textDecoration = lines.length ? [...new Set(lines)].join(' ') : 'none';
  }
  if (delta.color !== undefined) style.color = delta.color;
  if (delta.script !== undefined && delta.script !== 'normal') {
    // The engine's sub/superscript ratio; the size itself stays inherited.
    style.verticalAlign = delta.script;
    style.fontSize = '0.66em';
  } else if (delta.size !== undefined) {
    style.fontSize = `${delta.size * scale}px`;
  }
  if (namesFace(delta)) style.fontFamily = fonts.cssFontFamily(faceOf(delta, fonts.body));
  if (delta.letterSpacing !== undefined) style.letterSpacing = `${delta.letterSpacing * scale}px`;
}

function mergeDelta(base: RichTextEditorStyle, over: RichTextEditorStyle): RichTextEditorStyle {
  return { ...base, ...over };
}

function sameDelta(
  left: RichTextEditorStyle | undefined,
  right: RichTextEditorStyle | undefined,
): boolean {
  const da = (left ?? {}) as Record<string, unknown>;
  const db = (right ?? {}) as Record<string, unknown>;
  const keys = new Set([...Object.keys(da), ...Object.keys(db)]);
  for (const key of keys) {
    const va = da[key];
    const vb = db[key];
    if (Array.isArray(va) || Array.isArray(vb)) {
      const sa = [...((va as string[] | undefined) ?? [])].sort().join(' ');
      const sb = [...((vb as string[] | undefined) ?? [])].sort().join(' ');
      if (sa !== sb) return false;
    } else if (va !== vb) {
      return false;
    }
  }
  return true;
}

// ---- Render -------------------------------------------------------------------

/** Render a document into the element: one block per paragraph, one span per
 *  styled run, `<br>` for a hard break, a placeholder `<br>` at the end of a
 *  block that is empty or ends on a break so the caret has a home. A span
 *  keeps its run's own family as data (`data-family`, empty for none), so it
 *  reads back as written whatever CSS draws it. */
export function renderRichText(
  root: EditorRoot,
  doc: RichTextEditorDocument,
  options: {
    scale: number;
    cssFontFamily: (face: RichTextEditorFace) => string;
    body?: RichTextEditorFace;
  },
): void {
  const fonts = { body: options.body ?? DEFAULT_BODY, cssFontFamily: options.cssFontFamily };
  const factory = root.ownerDocument;
  if (!factory) return;
  const blocks: EditorElement[] = [];
  const paragraphs = doc.paragraphs.length ? doc.paragraphs : [{ runs: [{ text: '' }] }];
  for (const paragraph of paragraphs) {
    const block = factory.createElement('div');
    if (paragraph.align) block.style.textAlign = paragraph.align;
    if (paragraph.dir) block.style.direction = paragraph.dir;
    let endsWithBreak = false;
    for (const run of paragraph.runs) {
      // A styled run keeps its hard breaks inside its span, so the break
      // inherits the run's style and serialises back into the same run.
      let container: EditorElement = block;
      if (run.style && Object.keys(run.style).length) {
        container = factory.createElement('span');
        applyStyleDelta(container.style, run.style, options.scale, fonts);
        // Empty for a run without its own family: its CSS family is the face's, not a family.
        if (container.dataset) container.dataset.family = run.style.family ?? '';
        block.appendChild(container);
      }
      const pieces = run.text.split(/\r\n|\r|\n/);
      for (let i = 0; i < pieces.length; i++) {
        if (i > 0) {
          container.appendChild(factory.createElement('br'));
          endsWithBreak = true;
        }
        const piece = pieces[i]!;
        if (!piece) continue;
        container.appendChild(factory.createTextNode(piece));
        endsWithBreak = false;
      }
    }
    if (endsWithBreak || !lastChild(block)) block.appendChild(factory.createElement('br'));
    blocks.push(block);
  }
  if (root.replaceChildren) {
    root.replaceChildren(...blocks);
  } else {
    while (root.firstChild && root.removeChild) root.removeChild(root.firstChild);
    for (const block of blocks) root.appendChild(block);
  }
}

/** Keep the baseline adjustment on the first block after Enter clones it. */
export function applyFirstLineShift(root: EditorNode, shift: number | undefined): void {
  for (let i = 0; i < root.childNodes.length; i++) {
    const node = root.childNodes[i]!;
    if (!node.style) continue;
    node.style.marginTop = i === 0 && shift ? `${-shift}px` : '';
  }
}

/**
 * Draw every span that names its own face in that face's family list again,
 * without touching the text, the selection or a composition: the face is
 * what the span carries (its family as data, its weight and style inline),
 * over its ancestors' and the body's.
 */
export function restyleFaces(
  root: EditorNode,
  body: RichTextEditorFace,
  cssFontFamily: (face: RichTextEditorFace) => string,
): void {
  const visit = (node: EditorNode, inherited: RichTextEditorFace): void => {
    if (node.nodeType !== ELEMENT_NODE) return;
    let face = inherited;
    if (node !== root && node.style) {
      const own = ownFaceOf(node);
      if (namesFace(own)) {
        face = faceOf(own, inherited);
        const family = cssFontFamily(face);
        if (node.style.fontFamily !== family) node.style.fontFamily = family;
      }
    }
    for (let i = 0; i < node.childNodes.length; i++) visit(node.childNodes[i]!, face);
  };
  visit(root, body);
}

/** The face an element itself names: its family as data, its weight and style inline or by tag. */
function ownFaceOf(node: EditorNode): RichTextEditorStyle {
  const own: RichTextEditorStyle = {};
  const name = node.nodeName.toUpperCase();
  if (name === 'B' || name === 'STRONG') own.weight = 700;
  if (name === 'I' || name === 'EM') own.italic = true;
  const delta = styleDeltaOf(node.style, 1, () => undefined);
  if (delta.weight !== undefined) own.weight = delta.weight;
  if (delta.italic !== undefined) own.italic = delta.italic;
  const family = node.dataset?.family;
  if (family) own.family = family;
  return own;
}

// ---- Serialise ----------------------------------------------------------------

interface Walk {
  root: EditorNode;
  scale: number;
  familyOfCss: ((cssFamily: string) => string | undefined) | undefined;
  paragraphs: RichTextEditorParagraph[];
  current: RichTextEditorParagraph | null;
}

function pushText(walk: Walk, text: string, style: RichTextEditorStyle): void {
  if (!walk.current) {
    walk.current = { runs: [] };
    walk.paragraphs.push(walk.current);
  }
  const runs = walk.current.runs;
  const delta = Object.keys(style).length ? style : undefined;
  const last = runs[runs.length - 1];
  if (last && sameDelta(last.style, delta)) {
    last.text += text;
  } else {
    runs.push(delta ? { text, style: delta } : { text });
  }
}

function walkNode(node: EditorNode, inherited: RichTextEditorStyle, walk: Walk): void {
  if (node.nodeType === TEXT_NODE) {
    const text = (node.nodeValue ?? '').replace(/\r\n|\r/g, '\n');
    if (text) pushText(walk, text, inherited);
    return;
  }
  if (node.nodeType !== ELEMENT_NODE) return;
  if (isBreak(node)) {
    if (!isTrailingBreak(node, walk.root)) pushText(walk, '\n', inherited);
    return;
  }
  const name = node.nodeName.toUpperCase();
  let style = inherited;
  if (name === 'B' || name === 'STRONG') style = mergeDelta(style, { weight: 700 });
  if (name === 'I' || name === 'EM') style = mergeDelta(style, { italic: true });
  if (name === 'U') style = mergeDelta(style, { decoration: ['underline'] });
  if (name === 'SUB') style = mergeDelta(style, { script: 'sub' });
  if (name === 'SUP') style = mergeDelta(style, { script: 'super' });
  // A span this binding drew says its family itself; CSS only for one the browser made.
  const family = node.dataset?.family;
  const drawn = family !== undefined;
  style = mergeDelta(
    style,
    styleDeltaOf(node.style, walk.scale, drawn ? () => undefined : walk.familyOfCss),
  );
  if (family) style = mergeDelta(style, { family });

  if (isBlock(node)) {
    // A block starts a paragraph: the top-level ones by design, nested ones
    // because the browser wrapped a line during an edit.
    const paragraph: RichTextEditorParagraph = { runs: [] };
    const align = node.style?.textAlign;
    if (align === 'left' || align === 'center' || align === 'right' || align === 'justify') {
      paragraph.align = align;
    }
    if (node.style?.direction === 'rtl') paragraph.dir = 'rtl';
    walk.paragraphs.push(paragraph);
    walk.current = paragraph;
    for (let i = 0; i < node.childNodes.length; i++) walkNode(node.childNodes[i]!, style, walk);
    walk.current = null; // inline content after a block starts a new paragraph
    return;
  }
  for (let i = 0; i < node.childNodes.length; i++) walkNode(node.childNodes[i]!, style, walk);
}

/** The element's content as a document. Inline styles, the family a drawn
 *  span keeps as data, and the semantic b/i/u/sub/sup tags a browser may
 *  insert only. */
export function serializeRichText(
  root: EditorNode,
  scale: number,
  familyOfCss?: (cssFamily: string) => string | undefined,
): RichTextEditorDocument {
  const walk: Walk = { root, scale, familyOfCss, paragraphs: [], current: null };
  for (let i = 0; i < root.childNodes.length; i++) walkNode(root.childNodes[i]!, {}, walk);
  for (const paragraph of walk.paragraphs) {
    if (paragraph.runs.length === 0) paragraph.runs.push({ text: '' });
  }
  if (walk.paragraphs.length === 0) walk.paragraphs.push({ runs: [{ text: '' }] });
  return { paragraphs: walk.paragraphs };
}

// ---- Offsets ------------------------------------------------------------------

export interface EditorPosition {
  node: EditorNode;
  offset: number;
}

interface OffsetEvent {
  kind: 'enter' | 'exit' | 'text' | 'break';
  node: EditorNode;
  /** Flat offset where this node's content starts (text/break) or where the
   *  element begins/ends. */
  at: number;
  length: number;
}

/** The element in document order, each node with its flat offset — counted
 *  like the projection: text length, 1 per hard break, 1 between blocks. */
function collectOffsets(root: EditorNode): OffsetEvent[] {
  const events: OffsetEvent[] = [];
  let offset = 0;
  let blocks = 0;
  const visit = (node: EditorNode): void => {
    if (node.nodeType === TEXT_NODE) {
      const length = (node.nodeValue ?? '').length;
      events.push({ kind: 'text', node, at: offset, length });
      offset += length;
      return;
    }
    if (node.nodeType !== ELEMENT_NODE) return;
    if (isBreak(node)) {
      if (isTrailingBreak(node, root)) return;
      events.push({ kind: 'break', node, at: offset, length: 1 });
      offset += 1;
      return;
    }
    if (isBlock(node)) {
      if (blocks > 0) offset += 1; // the paragraph separator
      blocks++;
    }
    events.push({ kind: 'enter', node, at: offset, length: 0 });
    for (let i = 0; i < node.childNodes.length; i++) visit(node.childNodes[i]!);
    events.push({ kind: 'exit', node, at: offset, length: 0 });
  };
  for (let i = 0; i < root.childNodes.length; i++) visit(root.childNodes[i]!);
  return events;
}

/** The flat offset of a DOM position (a node and an offset within it). */
export function offsetOfPosition(root: EditorNode, position: EditorPosition): number {
  if (!contains(root, position.node)) return 0;
  const events = collectOffsets(root);
  if (position.node.nodeType === TEXT_NODE) {
    const event = events.find((event) => event.kind === 'text' && event.node === position.node);
    return event ? event.at + Math.min(position.offset, event.length) : 0;
  }
  if (isBreak(position.node)) {
    const event = events.find((event) => event.kind === 'break' && event.node === position.node);
    if (event) return event.at + (position.offset > 0 ? 1 : 0);
    const exit = events.find(
      (event) => event.kind === 'exit' && event.node === position.node.parentNode,
    );
    return exit ? exit.at : 0;
  }
  // An element position: before its Nth child, or past its last child.
  const child = position.node.childNodes[position.offset];
  if (child) {
    const event = events.find(
      (event) => event.node === child || (event.kind !== 'exit' && contains(child, event.node)),
    );
    if (event) return event.at;
  }
  if (position.node === root) {
    const last = events[events.length - 1];
    return last ? last.at + last.length : 0;
  }
  const exit = events.find((event) => event.kind === 'exit' && event.node === position.node);
  return exit ? exit.at : 0;
}

function indexIn(parent: EditorNode, node: EditorNode): number {
  for (let i = 0; i < parent.childNodes.length; i++) if (parent.childNodes[i] === node) return i;
  return 0;
}

/** The DOM position of a flat offset: inside a text node when one covers it,
 *  else the empty block / the slot after a hard break the offset names. */
export function positionOfOffset(root: EditorNode, offset: number): EditorPosition | null {
  const events = collectOffsets(root);
  const text = events.find(
    (event) => event.kind === 'text' && offset >= event.at && offset <= event.at + event.length,
  );
  if (text) return { node: text.node, offset: offset - text.at };
  const block = events.find(
    (event) => event.kind === 'enter' && isBlock(event.node) && event.at === offset,
  );
  if (block) return { node: block.node, offset: 0 };
  const after = events.find((event) => event.kind === 'break' && event.at + 1 === offset);
  if (after && after.node.parentNode) {
    return { node: after.node.parentNode, offset: indexIn(after.node.parentNode, after.node) + 1 };
  }
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.kind === 'text') return { node: event.node, offset: event.length };
  }
  const first = root.childNodes[0];
  return first ? { node: first, offset: 0 } : null;
}

// ---- The binding --------------------------------------------------------------

/** What the binding reads off a live DOM range (a `Range` or a `StaticRange`). */
interface RangeLike {
  startContainer: Node;
  startOffset: number;
  endContainer: Node;
  endOffset: number;
}

/** The selection's range as the shadow tree sees it: the standard
 *  `getComposedRanges` (options form, then the earlier positional form). */
function composedRange(selection: Selection, shadowRoot: ShadowRoot): RangeLike | null {
  const composable = selection as Selection & {
    getComposedRanges?: (...args: unknown[]) => RangeLike[];
  };
  if (typeof composable.getComposedRanges !== 'function') return null;
  for (const args of [[{ shadowRoots: [shadowRoot] }], [shadowRoot]]) {
    try {
      const ranges = composable.getComposedRanges(...args);
      if (ranges.length) return ranges[0]!;
    } catch {
      // an engine with the other signature
    }
  }
  return null;
}

function documentsEqual(left: RichTextEditorDocument, right: RichTextEditorDocument): boolean {
  if (left.paragraphs.length !== right.paragraphs.length) return false;
  for (let i = 0; i < left.paragraphs.length; i++) {
    const pa = left.paragraphs[i]!;
    const pb = right.paragraphs[i]!;
    if ((pa.align ?? 'left') !== (pb.align ?? 'left') || (pa.dir ?? 'ltr') !== (pb.dir ?? 'ltr')) {
      return false;
    }
    if (pa.runs.length !== pb.runs.length) return false;
    for (let j = 0; j < pa.runs.length; j++) {
      const ra = pa.runs[j]!;
      const rb = pb.runs[j]!;
      if (ra.text !== rb.text || !sameDelta(ra.style, rb.style)) return false;
    }
  }
  return true;
}

/** Bind one contentEditable element. Returns the Svelte-action-shaped handle. */
export function attachRichTextEditor(
  element: HTMLElement,
  host: RichTextEditorHost,
  initial: RichTextEditorProps,
): RichTextEditorBinding {
  const root = element as unknown as EditorRoot;
  const doc = element.ownerDocument;
  const previousOverflowAnchor = element.style.overflowAnchor;
  // Inside a shadow tree (a custom-element viewer) the document's own
  // `activeElement` and selection are retargeted to the host: focus and the
  // selection have to be read from the shadow root instead.
  const rootNode = element.getRootNode() as Document | ShadowRoot;
  const activeElement = (): Element | null => rootNode.activeElement;
  const liveRange = (): RangeLike | null => {
    const selection = doc.getSelection();
    if (!selection) return null;
    if (rootNode !== doc) {
      const composed = composedRange(selection, rootNode as ShadowRoot);
      if (composed) return composed;
      const shadowSel = (
        rootNode as ShadowRoot & { getSelection?(): Selection | null }
      ).getSelection?.();
      if (shadowSel && shadowSel.rangeCount > 0) return shadowSel.getRangeAt(0);
    }
    return selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  };
  let props = initial;
  let rendered: RichTextEditorDocument | null = null;
  let composing = false;
  // What the element reported (or showed, as the host kept it) that the host
  // hasn't drawn back yet, oldest first. Keystrokes can come faster than the
  // host draws: an update carrying one of these is late, and the element
  // already shows something newer.
  let unanswered: RichTextEditorDocument[] = [];
  const UNANSWERED_KEPT = 64;

  const currentSelection = (): RichTextEditorRange | null => {
    const range = liveRange();
    if (!range) return null;
    const anchor = range.startContainer as unknown as EditorNode;
    const focus = range.endContainer as unknown as EditorNode;
    if (!contains(root, anchor) || !contains(root, focus)) return null;
    const start = offsetOfPosition(root, { node: anchor, offset: range.startOffset });
    const end = offsetOfPosition(root, { node: focus, offset: range.endOffset });
    return { start: Math.min(start, end), end: Math.max(start, end) };
  };

  /** Where the caret is drawn in the window. */
  const caretRect = (): DOMRect | null => {
    const selection = liveRange();
    if (!selection || !contains(root, selection.endContainer as unknown as EditorNode)) return null;
    const { endContainer: node, endOffset: offset } = selection;
    const caret = doc.createRange();
    caret.setStart(node, offset);
    // An empty line has no text to measure: its `<br>` stands where the caret is.
    const placeholder = node.childNodes[offset];
    return (
      caret.getClientRects()[0] ??
      (placeholder as Partial<Element> | undefined)?.getBoundingClientRect?.() ??
      null
    );
  };

  const select = (range: RichTextEditorRange) => {
    const selection = doc.getSelection();
    if (!selection) return;
    const start = positionOfOffset(root, range.start);
    const end = positionOfOffset(root, range.end);
    if (!start || !end) return;
    // `setBaseAndExtent` places a selection inside a shadow tree in every
    // engine; a Range added from outside is retargeted to the host in some.
    if (typeof selection.setBaseAndExtent === 'function') {
      selection.setBaseAndExtent(
        start.node as unknown as Node,
        start.offset,
        end.node as unknown as Node,
        end.offset,
      );
      return;
    }
    const domRange = doc.createRange();
    domRange.setStart(start.node as unknown as Node, start.offset);
    domRange.setEnd(end.node as unknown as Node, end.offset);
    selection.removeAllRanges();
    selection.addRange(domRange);
  };

  // Read resolved faces in the element's own document (including iframe
  // fonts). Refresh styles without replacing nodes, selection or composition.
  const refreshLineModel = () => {
    const bodyStyle = doc.defaultView?.getComputedStyle(element) ?? element.style;
    const body = {
      family: bodyStyle.fontFamily || 'Helvetica',
      weight: bodyStyle.fontWeight || '400',
      style: bodyStyle.fontStyle || 'normal',
    };
    const size = parseFloat(bodyStyle.fontSize || '16') || 16;
    // Deduplicate measurements only within this synchronous refresh. They
    // must be measured again after fonts or their descriptors change.
    const measured = new Map<string, WebFontMetrics | null>();
    const familyOf = (cssFamily: string) => host.familyOfCss?.(cssFamily) ?? cssFamily;
    const measureFor = (face: typeof body) => (family: string) => {
      const key = JSON.stringify([family, face.weight, face.style]);
      if (!measured.has(key)) measured.set(key, webFontMetrics(family, doc, face));
      return measured.get(key)!;
    };
    // Read all computed styles before writing line heights to avoid forcing
    // a style recalculation for each run. Native editing may nest spans.
    const runs = Array.from(element.querySelectorAll<HTMLElement>('span, b, strong, i, em')).map(
      (node) => {
        const style = doc.defaultView?.getComputedStyle(node) ?? node.style;
        const face = {
          family: style.fontFamily || body.family,
          weight: style.fontWeight || body.weight,
          style: style.fontStyle || body.style,
        };
        return {
          node,
          lineHeight: lineModelFor(face.family, measureFor(face), familyOf).lineHeight,
        };
      },
    );
    const measure = measureFor(body);
    const lineHeight = lineModelFor(body.family, measure, familyOf).lineHeight;
    const shift = firstLineShiftFor(body.family, size, measure, familyOf);
    // Splitting a line can move the text the browser anchors the website to.
    // On a turned page a line's width becomes a vertical scroll of the website.
    element.style.overflowAnchor = 'none';
    element.style.lineHeight = String(lineHeight);
    for (const run of runs) run.node.style.lineHeight = String(run.lineHeight);
    applyFirstLineShift(root, shift);
  };

  const render = (document: RichTextEditorDocument, keepSelection: boolean) => {
    const selection = keepSelection ? currentSelection() : null;
    renderRichText(root, document, {
      scale: props.scale,
      cssFontFamily: (face) => host.cssFontFamily(face),
      body: props.body,
    });
    refreshLineModel();
    rendered = document;
    if (selection) select(selection);
  };

  const serialiseAndReport = () => {
    // Enter splits a block by cloning its style attribute, so the first
    // block's shift would ride onto the new paragraph: keep it on the first
    // block alone, whatever the browser produced.
    refreshLineModel();
    const document = serializeRichText(
      root,
      props.scale,
      host.familyOfCss && ((cssFamily) => host.familyOfCss!(cssFamily) ?? cssFamily),
    );
    rendered = document;
    const kept = host.onInput(document);
    if (kept && !documentsEqual(kept, document)) render(kept, true);
    unanswered.push(rendered);
    if (unanswered.length > UNANSWERED_KEPT) unanswered.shift();
  };

  const onInput = () => {
    if (!composing) serialiseAndReport();
  };
  const onCompositionStart = () => {
    composing = true;
  };
  const onCompositionEnd = () => {
    composing = false;
    serialiseAndReport();
    onSelectionChange();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    const command: RichTextEditorCommand | null =
      key === 'b' ? 'bold' : key === 'i' ? 'italic' : key === 'u' ? 'underline' : null;
    if (!command) return;
    event.preventDefault();
    // The command is for the selection as it is now: the browser may not have
    // reported the last caret move yet (its `selectionchange` is a later task).
    onSelectionChange();
    host.onCommand(command);
  };
  const onPaste = (event: ClipboardEvent) => {
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain') ?? '';
    // execCommand keeps the browser's own undo stack and caret handling for
    // the insertion; the resulting `input` event serialises as usual.
    doc.execCommand('insertText', false, text);
    // Chrome scrolls to the caret for what someone types, not for a command from code.
    const caret = caretRect();
    if (caret) scrollToShow(element, () => caretRect() ?? caret);
  };
  // A composition reports its text and the caret after it once, when it ends:
  // the caret moving through it is no move of the host's (a style chosen at
  // the caret waits for the composed text).
  const onSelectionChange = () => {
    if (composing || activeElement() !== element) return;
    host.onSelectionChange(currentSelection());
  };

  element.addEventListener('input', onInput);
  element.addEventListener('compositionstart', onCompositionStart);
  element.addEventListener('compositionend', onCompositionEnd);
  element.addEventListener('keydown', onKeyDown);
  element.addEventListener('paste', onPaste);
  doc.addEventListener('selectionchange', onSelectionChange);

  render(initial.document, false);
  const stopObservingFonts = observeWebFonts(doc, refreshLineModel);

  return {
    update(next: RichTextEditorProps) {
      const scaleChanged = next.scale !== props.scale;
      props = next;
      // Our own input echoes back through the host unchanged, maybe late: no
      // re-render, the caret stays where the browser put it. Anything else (a
      // restyle, a remote edit) re-renders and restores the caret, and so
      // does a scale change, with the newest text.
      if (composing) return;
      const echo = unanswered.findIndex((document) => documentsEqual(next.document, document));
      if (echo >= 0) unanswered = unanswered.slice(echo + 1);
      const changed = echo < 0 && (!rendered || !documentsEqual(next.document, rendered));
      if (changed || scaleChanged) {
        if (changed) unanswered = [];
        render(changed ? next.document : rendered!, activeElement() === element);
        return;
      }
      // The fonts may have changed under an unchanged document (a body
      // restyle, a font list that arrived): the spans' families and the line
      // model follow without touching the DOM text.
      restyleFaces(root, props.body ?? DEFAULT_BODY, (face) => host.cssFontFamily(face));
      refreshLineModel();
    },
    selection: currentSelection,
    select,
    detach() {
      stopObservingFonts();
      element.style.overflowAnchor = previousOverflowAnchor;
      element.removeEventListener('input', onInput);
      element.removeEventListener('compositionstart', onCompositionStart);
      element.removeEventListener('compositionend', onCompositionEnd);
      element.removeEventListener('keydown', onKeyDown);
      element.removeEventListener('paste', onPaste);
      doc.removeEventListener('selectionchange', onSelectionChange);
    },
  };
}
