import { appearanceLines } from './appearanceRasters';
import { pdfOf } from './pdfOf';
import type { ConformanceTestRunner } from './runMetadataConformance';
import { BANDS_PNG } from './stampFixtures';
import { toAttachmentRef } from '../dto/Attachment';
import { OUTLINE_READ_LIMITS } from '../dto/DocumentOutline';
import type { DocumentHandle } from '../engine/DocumentHandle';
import type { Engine } from '../engine/Engine';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import type { DocumentEvent } from '../events/DocumentEvent';
import type { PageBox } from '../geometry/pageSpace';
import { measureFromKnownLength } from '../measure/calibrate';
import { annotationKey } from '../identity/annotationKey';
import type { AnnotationRef } from '../identity/AnnotationRef';
import type { FormFieldRef } from '../identity/FormFieldRef';
import { toOutlineItemRef } from '../identity/OutlineItemRef';
import { toPageRef } from '../identity/PageRef';
import {
  isSkippedItem,
  type ChangeItem,
  type ChangeItemType,
  type ChangeOp,
  type ChangeResult,
  type SkippedChangeItem,
} from '../mutation/Change';

/**
 * Two pages and a form. The first page holds, from the file: a blue square
 * by Ann (object 5); Ann's note (6) with its popup (7) and Bea's reply to it
 * (8); and a merged text field and widget `name` with the value `Ann` (9).
 * The second page is empty. Both share an empty content stream (10).
 */
export const CHANGE_FIXTURE_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [9 0 R] /DA (/Helv 0 Tf 0 g) ' +
    '/DR << /Font << /Helv << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >> >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 10 0 R /Resources << >> ' +
    '/Annots [5 0 R 6 0 R 7 0 R 8 0 R 9 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 10 0 R /Resources << >> >>',
  '<< /Type /Annot /Subtype /Square /Rect [20 200 80 260] /C [0 0 1] /T (Ann) /P 3 0 R >>',
  '<< /Type /Annot /Subtype /Text /Rect [120 220 140 240] /Contents (Note) /T (Ann) ' +
    '/Popup 7 0 R /P 3 0 R >>',
  '<< /Type /Annot /Subtype /Popup /Rect [150 180 250 240] /Parent 6 0 R /P 3 0 R >>',
  '<< /Type /Annot /Subtype /Text /Rect [120 220 140 240] /Contents (Reply) /T (Bea) ' +
    '/IRT 6 0 R /P 3 0 R >>',
  '<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (Ann) /Rect [20 20 180 44] /P 3 0 R >>',
  '<< /Length 0 >>\nstream\n\nendstream',
]);

/**
 * Annotation names as other tools leave them. The first page holds a square
 * without a name (5); two squares named `dup` (6 and 7), the first with an
 * optional content group, an appearance and a key the engine doesn't know;
 * and a reply to it named `reply` (8). The second page holds a square named
 * `elsewhere` (9).
 */
export const NAMES_FIXTURE_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [11 0 R] /D << /Order [11 0 R] >> >> >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 10 0 R /Resources << >> ' +
    '/Annots [5 0 R 6 0 R 7 0 R 8 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 10 0 R /Resources << >> ' +
    '/Annots [9 0 R] >>',
  '<< /Type /Annot /Subtype /Square /Rect [20 200 80 260] /C [1 0 0] /P 3 0 R >>',
  '<< /Type /Annot /Subtype /Square /Rect [100 200 160 260] /C [1 0 0] /NM (dup) /OC 11 0 R ' +
    '/AP << /N 12 0 R >> /EPDFTest_Kept (yes) /P 3 0 R >>',
  '<< /Type /Annot /Subtype /Square /Rect [180 200 240 260] /C [1 0 0] /NM (dup) /P 3 0 R >>',
  '<< /Type /Annot /Subtype /Text /Rect [100 120 120 140] /Contents (Reply) /T (Bea) ' +
    '/IRT 6 0 R /NM (reply) /P 3 0 R >>',
  '<< /Type /Annot /Subtype /Square /Rect [20 200 80 260] /C [1 0 0] /NM (elsewhere) /P 4 0 R >>',
  '<< /Length 0 >>\nstream\n\nendstream',
  '<< /Type /OCG /Name (Review) >>',
  '<< /Type /XObject /Subtype /Form /BBox [0 0 60 60] /Length 23 >>\n' +
    'stream\n1 0 0 RG 0 0 60 60 re S\nendstream',
]);

/**
 * A text field with two widgets, and nothing that says which font draws it but the first
 * widget's own default appearance: the second can't be drawn.
 */
const UNDRAWABLE_FIELD_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] >> >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Annots [5 0 R 6 0 R] >>',
  '<< /FT /Tx /T (amount) /Kids [5 0 R 6 0 R] >>',
  '<< /Type /Annot /Subtype /Widget /Parent 4 0 R /Rect [20 20 120 40] /F 4 /P 3 0 R ' +
    '/DA (/Helv 12 Tf 0 g) >>',
  '<< /Type /Annot /Subtype /Widget /Parent 4 0 R /Rect [20 60 120 80] /F 4 /P 3 0 R >>',
]);

/** A one-page PDF to draw into a signature field. */
const SIGNATURE_ARTWORK_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 40] /Contents 4 0 R >>',
  '<< /Length 20 >>\nstream\n0 0 1 rg 0 0 120 40 re f\nendstream',
]);

const PAGE = toPageRef(3);
const EMPTY_PAGE = toPageRef(4);

/** A signature field named `signature`, with a box a mark is drawn into. */
const SIGNATURE_FIELD: ChangeOp = {
  type: 'forms.create',
  draft: {
    kind: 'signature',
    name: 'signature',
    widgets: [{ page: EMPTY_PAGE, rect: { x: 20, y: 100, width: 120, height: 40 } }],
  },
};
const PICTURE_BUTTON: ChangeOp = {
  type: 'forms.create',
  draft: {
    kind: 'pushbutton',
    name: 'initials',
    widgets: [
      { page: EMPTY_PAGE, rect: { x: 160, y: 100, width: 60, height: 40 }, layout: 'image' },
    ],
  },
};
/** A dropdown named `city`, on the empty page. */
const CITY_DROPDOWN: ChangeOp = {
  type: 'forms.create',
  draft: {
    kind: 'combobox',
    name: 'city',
    options: [
      { label: 'Oslo', value: 'oslo' },
      { label: 'Rome', value: 'rome' },
    ],
    widgets: [{ page: EMPTY_PAGE, rect: { x: 20, y: 160, width: 120, height: 24 } }],
  },
};
const at = (objectNumber: number, page = PAGE): AnnotationRef => ({
  kind: 'objectNumber',
  page,
  objectNumber,
});
const FILE_SQUARE = at(5);
const FILE_NOTE = at(6);
const FILE_POPUP = at(7);
const FILE_REPLY = at(8);
const FILE_WIDGET = at(9);
const NAME: FormFieldRef = { kind: 'fqn', name: 'name' };
/** The name field filled in, which draws its widget: it holds an appearance from then on. */
const FILLED_IN: ChangeOp = { type: 'forms.setValue', field: NAME, value: { value: 'Bea' } };
/** {@link NAMES_FIXTURE_PDF}'s annotations. */
const UNNAMED = at(5);
const DUP = at(6);
const OTHER_DUP = at(7);
const DUP_REPLY = at(8);

const BLUE = '#0000ff';
/** Two page scales: 72 points (an inch) are 2 m, and 72 points are 50 m. */
const DRAWING_SCALE = measureFromKnownLength(72, { value: 2, unit: 'm' });
const SITE_SCALE = measureFromKnownLength(72, { value: 50, unit: 'm' });
/** A calculate script: a field with one is in the form's calculation order. */
const CALCULATE = { type: 'javascript', script: 'event.value = 1;' } as const;
const box = (x: number, y = 120): PageBox => ({ x, y, width: 40, height: 30 });

/** A new outline item at `objectNumber`, last under `parent` (a number; the top level without one). */
const outlineItem = (
  objectNumber: number | undefined,
  title: string,
  parent?: number,
): ChangeOp => ({
  type: 'outline.create',
  parent: parent === undefined ? null : toOutlineItemRef(parent),
  data: { title, target: { kind: 'goto', destination: { kind: 'fit', page: PAGE } } },
  ...(objectNumber === undefined ? {} : { objectNumber }),
});

/** The bytes of a file to embed. */
const NOTES = new TextEncoder().encode('Notes for the change conformance.');
const NOTES_REF = toAttachmentRef('notes.txt');

/** `notes.txt` embedded in the document, with `bytes`. */
const embedNotes = (bytes: Uint8Array = NOTES): ChangeOp => ({
  type: 'attachments.create',
  file: { name: 'notes.txt', mimeType: 'text/plain', description: 'Meeting notes' },
  resources: { file: bytes },
});

/** A saved PDF as text, one character per byte. */
const latin1 = (bytes: Uint8Array | ArrayBuffer): string =>
  new TextDecoder('latin1').decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));

/** Object `objectNumber` in a saved PDF, as its last version writes it. */
const objectIn = (pdf: string, objectNumber: number): string | null => {
  const versions = [...pdf.matchAll(new RegExp(`(?:^|[\\r\\n])${objectNumber} 0 obj`, 'g'))];
  const last = versions[versions.length - 1];
  if (!last) return null;
  return pdf.slice(last.index, pdf.indexOf('endobj', last.index));
};

/** The `/Count` of object `objectNumber` in a saved PDF, as its last version writes it. */
const countIn = (pdf: string, objectNumber: number): number | null => {
  const count = /\/Count (-?\d+)/.exec(objectIn(pdf, objectNumber) ?? '');
  return count ? Number(count[1]) : null;
};

export interface ChangeConformanceOptions {
  label: string;
  makeEngine: () => Promise<Engine> | Engine;
  /**
   * Open `pdf`, {@link CHANGE_FIXTURE_PDF} when it's left out, fresh for each
   * call, with write access.
   */
  open: (engine: Engine, pdf?: Uint8Array) => Promise<DocumentHandle>;
  /**
   * Open the document `doc` is on as another user, with write access. A local
   * session has one user, so without it the test of who may undo is skipped.
   */
  openAsAnotherUser?: (engine: Engine, doc: DocumentHandle) => Promise<DocumentHandle>;
}

/** Object numbers the round trips may name, taken from the document's pool. */
type Numbers = readonly number[];

/**
 * One op type's round trip: the state `setup` builds (nothing without it),
 * then a change of `ops`, its undo, and the undo's undo.
 */
interface RoundTrip {
  readonly setup?: (numbers: Numbers) => ChangeOp[];
  readonly ops: (numbers: Numbers) => ChangeOp[];
}

/**
 * The round trips of an op that does two things, beside the one
 * {@link ROUND_TRIPS} has for its type: each has an exact reverse too.
 */
const MORE_ROUND_TRIPS: readonly (RoundTrip & { type: ChangeOp['type']; does: string })[] = [
  {
    type: 'forms.setSignatureAppearance',
    does: 'a PDF under `{ pdf }`',
    setup: () => [SIGNATURE_FIELD],
    ops: () => [
      {
        type: 'forms.setSignatureAppearance',
        field: { kind: 'fqn', name: 'signature' },
        appearance: { pdf: SIGNATURE_ARTWORK_PDF },
      },
    ],
  },
  {
    type: 'forms.setSignatureAppearance',
    does: 'no mark, which takes the mark out',
    setup: () => [
      SIGNATURE_FIELD,
      {
        type: 'forms.setSignatureAppearance',
        field: { kind: 'fqn', name: 'signature' },
        appearance: BANDS_PNG,
      },
    ],
    ops: () => [
      {
        type: 'forms.setSignatureAppearance',
        field: { kind: 'fqn', name: 'signature' },
        appearance: null,
      },
    ],
  },
  // A widget that holds an appearance already, drawn by an earlier value: each of these draws
  // it again, and its undo brings back the drawing it had.
  {
    type: 'forms.setValue',
    does: "a second value, over the first one's drawing",
    setup: () => [FILLED_IN],
    ops: () => [{ type: 'forms.setValue', field: NAME, value: { value: 'Cyrus' } }],
  },
  {
    type: 'forms.setAppearanceText',
    does: "a shown text, over a value's drawing",
    setup: () => [FILLED_IN],
    ops: () => [{ type: 'forms.setAppearanceText', field: NAME, text: 'BEA' }],
  },
  {
    type: 'forms.reset',
    does: "a field emptied, over its value's drawing",
    setup: () => [FILLED_IN],
    ops: () => [{ type: 'forms.reset', fields: [NAME] }],
  },
  {
    type: 'forms.updateWidget',
    does: "a new look, over a value's drawing",
    setup: () => [FILLED_IN],
    ops: () => [
      {
        type: 'forms.updateWidget',
        widget: FILE_WIDGET,
        patch: { interiorColor: '#ffd500', color: '#e11d48' },
      },
    ],
  },
  {
    type: 'forms.setValue',
    does: "a dropdown's second choice, over the first one's drawing",
    setup: () => [
      CITY_DROPDOWN,
      { type: 'forms.setValue', field: { kind: 'fqn', name: 'city' }, value: { value: 'oslo' } },
    ],
    ops: () => [
      { type: 'forms.setValue', field: { kind: 'fqn', name: 'city' }, value: { value: 'rome' } },
    ],
  },
  {
    type: 'forms.setButtonImage',
    does: 'no picture, which takes the picture out',
    setup: () => [
      PICTURE_BUTTON,
      { type: 'forms.setButtonImage', field: { kind: 'fqn', name: 'initials' }, image: BANDS_PNG },
    ],
    ops: () => [
      { type: 'forms.setButtonImage', field: { kind: 'fqn', name: 'initials' }, image: null },
    ],
  },
];

/**
 * A round trip for every op type. Keyed by the type, so a new op without one
 * doesn't compile: every op must have an exact reverse.
 */
const ROUND_TRIPS: { readonly [T in ChangeOp['type']]: RoundTrip } = {
  'annotations.create': {
    ops: ([square]) => [
      {
        type: 'annotations.create',
        page: EMPTY_PAGE,
        data: { subtype: 'square', box: box(20), color: '#e11d48' },
        objectNumber: square,
      },
    ],
  },
  'annotations.update': {
    ops: () => [{ type: 'annotations.update', ref: FILE_SQUARE, patch: { color: '#e11d48' } }],
  },
  'annotations.delete': {
    // The note goes with its popup and its reply.
    ops: () => [{ type: 'annotations.delete', ref: FILE_NOTE }],
  },
  'annotations.reorder': {
    ops: () => [
      {
        type: 'annotations.reorder',
        page: PAGE,
        refs: [FILE_SQUARE],
        position: { after: FILE_REPLY },
      },
    ],
  },
  'annotations.copy': {
    // The square and the note, each copied beside itself, under the numbers given.
    ops: ([square, note]) => [
      {
        type: 'annotations.copy',
        refs: [FILE_SQUARE, FILE_NOTE],
        offset: { x: 12, y: 12 },
        objectNumbers: [square!, note!],
      },
    ],
  },
  'forms.setValue': {
    ops: () => [{ type: 'forms.setValue', field: NAME, value: { value: 'Bea' } }],
  },
  'forms.setDisplay': {
    ops: () => [{ type: 'forms.setDisplay', field: NAME, display: 'hidden' }],
  },
  'forms.setAppearanceText': {
    ops: () => [{ type: 'forms.setAppearanceText', field: NAME, text: 'ANN' }],
  },
  'forms.reset': {
    ops: () => [{ type: 'forms.reset', fields: [NAME] }],
  },
  'forms.create': {
    ops: () => [
      {
        type: 'forms.create',
        draft: {
          kind: 'text',
          name: 'email',
          // A calculate script also puts it in the calculation order.
          actions: { calculate: CALCULATE },
          widgets: [{ page: EMPTY_PAGE, rect: { x: 20, y: 20, width: 140, height: 24 } }],
        },
      },
    ],
  },
  'forms.copy': {
    // The name field, copied beside itself, under the numbers given.
    ops: ([field, widget]) => [
      {
        type: 'forms.copy',
        fields: [NAME],
        offset: { x: 12, y: 12 },
        objectNumbers: [field!, widget!],
      },
    ],
  },
  'forms.repeat': {
    // The name field on a second page: it is merged with its widget, so the new widget splits it.
    ops: () => [{ type: 'forms.repeat', field: NAME, pages: [EMPTY_PAGE] }],
  },
  'forms.update': {
    ops: () => [
      {
        type: 'forms.update',
        field: NAME,
        patch: {
          required: true,
          name: 'fullName',
          actions: { format: { type: 'javascript', script: 'event.value = "x";' } },
        },
      },
    ],
  },
  'forms.delete': {
    ops: () => [{ type: 'forms.delete', field: NAME }],
  },
  'forms.addWidget': {
    // The field is merged with its widget, so the new widget splits it.
    ops: () => [
      {
        type: 'forms.addWidget',
        field: NAME,
        placement: { page: EMPTY_PAGE, rect: { x: 20, y: 60, width: 160, height: 24 } },
      },
    ],
  },
  'forms.removeWidget': {
    setup: ([widget]) => [
      {
        type: 'forms.addWidget',
        field: NAME,
        placement: { page: EMPTY_PAGE, rect: { x: 20, y: 60, width: 160, height: 24 } },
        objectNumber: widget,
      },
    ],
    ops: ([widget]) => [
      { type: 'forms.removeWidget', field: NAME, widget: at(widget!, EMPTY_PAGE) },
    ],
  },
  'forms.deleteWidget': {
    // One of a field's two widgets goes; the undo brings it back into the field.
    setup: ([field, left, right]) => [
      {
        type: 'forms.create',
        draft: {
          kind: 'text',
          name: 'email',
          widgets: [
            { page: PAGE, rect: { x: 20, y: 60, width: 140, height: 24 } },
            { page: PAGE, rect: { x: 20, y: 100, width: 140, height: 24 } },
          ],
        },
        objectNumber: field,
        widgetObjectNumbers: [left!, right!],
      },
    ],
    ops: ([, , right]) => [{ type: 'forms.deleteWidget', widget: at(right!) }],
  },
  'forms.reorderCalculations': {
    // Two calculated fields: the file's goes after the new one.
    setup: ([field]) => [
      { type: 'forms.update', field: NAME, patch: { actions: { calculate: CALCULATE } } },
      {
        type: 'forms.create',
        draft: { kind: 'text', name: 'total', actions: { calculate: CALCULATE } },
        objectNumber: field,
      },
    ],
    ops: ([field]) => [
      {
        type: 'forms.reorderCalculations',
        fields: [NAME],
        position: { after: { kind: 'objectNumber', objectNumber: field! } },
      },
    ],
  },
  'forms.reorderWidgets': {
    // The file's widget goes on top of two new ones.
    setup: ([field, left, right]) => [
      {
        type: 'forms.create',
        draft: {
          kind: 'text',
          name: 'email',
          widgets: [
            { page: PAGE, rect: { x: 20, y: 60, width: 140, height: 24 } },
            { page: PAGE, rect: { x: 20, y: 100, width: 140, height: 24 } },
          ],
        },
        objectNumber: field,
        widgetObjectNumbers: [left!, right!],
      },
    ],
    ops: ([, , right]) => [
      {
        type: 'forms.reorderWidgets',
        page: PAGE,
        widgets: [FILE_WIDGET],
        position: { after: at(right!) },
      },
    ],
  },
  'forms.updateWidget': {
    ops: () => [
      {
        type: 'forms.updateWidget',
        widget: FILE_WIDGET,
        patch: { rect: { x: 20, y: 250, width: 200, height: 30 }, color: '#e11d48' },
      },
    ],
  },
  'forms.setSignatureAppearance': {
    setup: () => [SIGNATURE_FIELD],
    ops: () => [
      {
        type: 'forms.setSignatureAppearance',
        field: { kind: 'fqn', name: 'signature' },
        appearance: BANDS_PNG,
      },
    ],
  },
  'forms.setButtonImage': {
    setup: () => [PICTURE_BUTTON],
    ops: () => [
      { type: 'forms.setButtonImage', field: { kind: 'fqn', name: 'initials' }, image: BANDS_PNG },
    ],
  },
  'metadata.update': {
    ops: () => [{ type: 'metadata.update', patch: { title: 'Changed', subject: 'Undo' } }],
  },
  'metadata.updateCustom': {
    ops: () => [{ type: 'metadata.updateCustom', patch: { project: 'apply' } }],
  },
  'outline.create': {
    // The file has no outline: the first item makes one.
    ops: ([item]) => [outlineItem(item, 'Chapter')],
  },
  'outline.update': {
    setup: ([item]) => [outlineItem(item, 'Chapter')],
    ops: ([item]) => [
      {
        type: 'outline.update',
        ref: toOutlineItemRef(item!),
        patch: {
          title: 'Renamed',
          color: '#e11d48',
          bold: true,
          target: { kind: 'uri', uri: 'https://example.com/' },
        },
      },
    ],
  },
  'outline.move': {
    // The child goes from the first item to the end of the second, a leaf.
    setup: ([first, second, child]) => [
      outlineItem(first, 'First'),
      outlineItem(second, 'Second'),
      outlineItem(child, 'Child', first),
    ],
    ops: ([, second, child]) => [
      {
        type: 'outline.move',
        refs: [toOutlineItemRef(child!)],
        parent: toOutlineItemRef(second!),
        position: 'end',
      },
    ],
  },
  'outline.delete': {
    // An open item goes with its child; the undo brings both back, open.
    setup: ([parent, child]) => [
      outlineItem(parent, 'Parent'),
      outlineItem(child, 'Child', parent),
      { type: 'outline.update', ref: toOutlineItemRef(parent!), patch: { open: true } },
    ],
    ops: ([parent]) => [{ type: 'outline.delete', ref: toOutlineItemRef(parent!) }],
  },
  'pages.rotate': {
    ops: () => [{ type: 'pages.rotate', pages: [PAGE, EMPTY_PAGE], rotation: 90 }],
  },
  'pages.setScale': {
    // One page had a scale of its own and the other none: the undo puts each back.
    setup: () => [{ type: 'pages.setScale', pages: [PAGE], measure: DRAWING_SCALE }],
    ops: () => [{ type: 'pages.setScale', pages: [PAGE, EMPTY_PAGE], measure: SITE_SCALE }],
  },
  'pages.reorder': {
    ops: () => [{ type: 'pages.reorder', pages: [EMPTY_PAGE], position: 'start' }],
  },
  'pages.delete': {
    // The page goes with its annotations and the form's widget; the undo brings them back.
    ops: () => [{ type: 'pages.delete', pages: [PAGE] }],
  },
  'pages.insertBlank': {
    ops: ([page]) => [
      {
        type: 'pages.insertBlank',
        spec: { size: { width: 300, height: 300 } },
        position: { after: PAGE },
        objectNumbers: [page!],
      },
    ],
  },
  'pages.insert': {
    // The redo brings back the same pages, under the same refs.
    ops: () => [{ type: 'pages.insert', source: SIGNATURE_ARTWORK_PDF, position: 'start' }],
  },
  'pages.copy': {
    // The copy brings the page's annotations and its widget as a field of its own.
    ops: ([page]) => [
      { type: 'pages.copy', pages: [PAGE], position: 'end', objectNumbers: [page!] },
    ],
  },
  'attachments.create': {
    // The redo brings back the same file, with its dates.
    ops: () => [embedNotes()],
  },
  'attachments.delete': {
    setup: () => [embedNotes()],
    ops: () => [{ type: 'attachments.delete', ref: NOTES_REF }],
  },
};

/**
 * `doc.apply`, one user action as one change:
 *
 * - The ops apply in order, all or none, as one write: one `opId`, one burst
 *   of events sharing it. Later ops name what earlier ones create, by the
 *   numbers the creates were given.
 * - `{ undoOf }` reverses a change as the engine recorded it, op by op in
 *   reverse order, where the document still shows what the change set; what
 *   it leaves alone is reported as `skipped`. Every op type round-trips:
 *   undo gives exactly the state before, the undo's undo the state after.
 * - A deleted annotation comes back as the same objects, with the layer's
 *   edits, its popup and its replies. A popup comes back with its link to
 *   the note it shows, or not at all: when that note changed since, the
 *   step is left alone.
 * - `expect` refuses a change whose assumption doesn't hold.
 * - Every answer is kept under its `opId`, refusals included: asking again
 *   answers the same, and a different change under it is refused.
 * - A redaction apply ends undo for the changes before it.
 */
export function runChangeConformance(
  runner: ConformanceTestRunner,
  options: ChangeConformanceOptions,
): void {
  const { describe, test, beforeAll, afterAll, expect } = runner;

  describe(`change conformance: ${options.label}`, () => {
    let engine: Engine;

    beforeAll(async () => {
      engine = await options.makeEngine();
    });

    afterAll(async () => {
      if (engine) await engine.destroy();
    });

    const withDocument = async (body: (doc: DocumentHandle) => Promise<void>, pdf?: Uint8Array) => {
      const doc = await options.open(engine, pdf);
      try {
        await body(doc);
      } finally {
        await doc.close();
      }
    };

    const take = async (doc: DocumentHandle, count: number): Promise<number[]> => {
      await doc.objectNumbers.reserve(count);
      return Array.from({ length: count }, () => doc.objectNumbers.take()!);
    };

    /** Everything a change can write, as the document reads it. */
    const factsOf = async (doc: DocumentHandle) => {
      const pages = await doc.pages.list();
      const [annotations, form, metadata, custom, outline, attachments] = await Promise.all([
        Promise.all(pages.pages.map((page) => doc.page(page.ref).annotations.list())),
        doc.forms.list(),
        doc.metadata.get(),
        doc.metadata.custom.get(),
        doc.outline.get(),
        doc.attachments.list(),
      ]);
      return {
        pages,
        annotations: annotations.map((list) => list.annotations),
        fields: form.fields,
        widgets: form.widgets,
        calculationOrder: form.calculationOrder,
        metadata: { title: metadata.title, subject: metadata.subject },
        custom,
        outline,
        attachments: attachments.attachments,
      };
    };

    /**
     * How every page's annotations and form fields look, as the engine draws them: a line for
     * each appearance (`appearanceLines`). The facts say what a field holds; this says what its
     * widget shows.
     */
    const looksOf = async (doc: DocumentHandle) => {
      const { pages } = await doc.pages.list();
      return Promise.all(
        pages.map(async ({ ref }) => {
          const page = doc.page(ref);
          const [annotations, form] = await Promise.all([
            appearanceLines(page, 'annotations'),
            appearanceLines(page, 'forms'),
          ]);
          return { annotations, form };
        }),
      );
    };

    /**
     * A document's state, for a round trip: what it holds and what it draws. A field's value
     * back under the drawing of the value it had after would read right and look wrong.
     */
    const stateOf = async (doc: DocumentHandle) => ({
      facts: await factsOf(doc),
      looks: await looksOf(doc),
    });

    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

    const colorOf = async (doc: DocumentHandle, ref: AnnotationRef) => {
      const { annotations } = await doc.page(PAGE).annotations.list();
      const found = annotations.find(
        (annotation) =>
          annotation.ref.kind === 'objectNumber' &&
          ref.kind === 'objectNumber' &&
          annotation.ref.objectNumber === ref.objectNumber,
      );
      return found && 'color' in found ? found.color : undefined;
    };

    /** The name `ref` reads. */
    const nmOf = async (doc: DocumentHandle, ref: AnnotationRef) => {
      const { annotations } = await doc.page(ref.page).annotations.list();
      return annotations.find((annotation) => annotationKey(annotation.ref) === annotationKey(ref))
        ?.nm;
    };

    const recordEvents = (doc: DocumentHandle) => {
      const events: DocumentEvent[] = [];
      const stop = doc.events.subscribe((event) => events.push(event));
      return { events, stop };
    };

    const txOf = (event: DocumentEvent) =>
      'origin' in event ? event.origin.transaction : undefined;

    /** The item of `type` a result holds, applied or left alone. */
    const itemOfType = <T extends ChangeItemType>(
      result: ChangeResult,
      type: T,
    ): Extract<ChangeItem, { type: T }> | SkippedChangeItem => {
      const item = result.items.find((candidate) =>
        isSkippedItem(candidate) ? candidate.op === type : candidate.type === type,
      );
      if (!item) throw new Error(`no ${type} item`);
      return item as Extract<ChangeItem, { type: T }> | SkippedChangeItem;
    };

    /** The applied item of `type` a result holds. */
    const appliedOfType = <T extends ChangeItemType>(
      result: ChangeResult,
      type: T,
    ): Extract<ChangeItem, { type: T }> => {
      const item = itemOfType(result, type);
      if (isSkippedItem(item)) throw new Error(`${type} was left alone`);
      return item as Extract<ChangeItem, { type: T }>;
    };

    const roundTrips: [string, ChangeOp['type'], RoundTrip][] = [
      ...(Object.entries(ROUND_TRIPS) as [ChangeOp['type'], RoundTrip][]).map(
        ([type, trip]): [string, ChangeOp['type'], RoundTrip] => [type, type, trip],
      ),
      ...MORE_ROUND_TRIPS.map((trip): [string, ChangeOp['type'], RoundTrip] => [
        `${trip.type}, ${trip.does}`,
        trip.type,
        trip,
      ]),
    ];
    for (const [name, type, trip] of roundTrips) {
      test(`${name}: undo gives the state before, the undo's undo the state after`, async () => {
        await withDocument(async (doc) => {
          const numbers = await take(doc, 4);
          if (trip.setup) await doc.apply({ ops: trip.setup(numbers) });
          const before = await stateOf(doc);

          const applied = await doc.apply({ ops: trip.ops(numbers) });
          expect(applied.meta.undoable).toBe(true);
          expect(applied.items.map((item) => item.type)).toEqual([type]);
          const after = await stateOf(doc);
          expect(same(after, before)).toBe(false);

          const undo = await doc.apply({ undoOf: applied.meta.opId });
          expect(undo.meta.undoable).toBe(true);
          expect(undo.items.some((item) => isSkippedItem(item) || 'skipped' in item)).toBe(false);
          expect(await stateOf(doc)).toEqual(before);

          await doc.apply({ undoOf: undo.meta.opId });
          expect(await stateOf(doc)).toEqual(after);
        });
      });
    }

    test('ops apply in order as one write; a later op names an earlier create', async () => {
      await withDocument(async (doc) => {
        const [square] = await take(doc, 1);
        const recorded = recordEvents(doc);
        const result = await doc.apply(
          {
            ops: [
              {
                type: 'annotations.create',
                page: EMPTY_PAGE,
                data: { subtype: 'square', box: box(20) },
                objectNumber: square,
              },
              {
                type: 'annotations.update',
                ref: at(square!, EMPTY_PAGE),
                patch: { color: '#e11d48' },
              },
              { type: 'forms.setValue', field: NAME, value: { value: 'Bea' } },
            ],
          },
          { opId: 'change-conformance-order' },
        );
        recorded.stop();

        expect(result.meta.opId).toBe('change-conformance-order');
        expect(result.meta.undoable).toBe(true);
        expect(result.items.map((item) => item.type)).toEqual([
          'annotations.create',
          'annotations.update',
          'forms.setValue',
        ]);
        const update = appliedOfType(result, 'annotations.update');
        expect(update.annotation.ref).toEqual(at(square!, EMPTY_PAGE));
        expect('color' in update.annotation && update.annotation.color).toBe('#e11d48');

        // One burst: each op's events in op order, all carrying the change's opId.
        expect(recorded.events.map((event) => event.type)).toEqual([
          'annotations.created',
          'annotations.updated',
          'forms.valueSet',
        ]);
        expect(recorded.events.map(txOf)).toEqual([
          { id: 'change-conformance-order', index: 0, count: 3 },
          { id: 'change-conformance-order', index: 1, count: 3 },
          { id: 'change-conformance-order', index: 2, count: 3 },
        ]);
      });
    });

    test('a reply can answer a note created earlier in the same change', async () => {
      await withDocument(async (doc) => {
        const [note, reply] = await take(doc, 2);
        const result = await doc.apply({
          ops: [
            {
              type: 'annotations.create',
              page: EMPTY_PAGE,
              data: { subtype: 'text', rect: box(20), contents: 'Question' },
              objectNumber: note,
            },
            {
              type: 'annotations.create',
              page: EMPTY_PAGE,
              data: {
                subtype: 'text',
                rect: box(20),
                contents: 'Answer',
                reply: { to: at(note!, EMPTY_PAGE) },
              },
              objectNumber: reply,
            },
          ],
        });
        const created = result.items.filter((item) => item.type === 'annotations.create');
        const answer = created[1];
        if (!answer || isSkippedItem(answer) || answer.type !== 'annotations.create') {
          throw new Error('expected a create');
        }
        expect(answer.annotation.reply?.to).toEqual(at(note!, EMPTY_PAGE));
      });
    });

    test('a failing op leaves nothing: no write, no events', async () => {
      await withDocument(async (doc) => {
        const [square] = await take(doc, 1);
        const before = await factsOf(doc);
        const recorded = recordEvents(doc);
        await expect(
          doc.apply({
            ops: [
              {
                type: 'annotations.create',
                page: PAGE,
                data: { subtype: 'square', box: box(20) },
                objectNumber: square,
              },
              { type: 'annotations.update', ref: at(4000), patch: { color: '#e11d48' } },
            ],
          }),
        ).rejects.toMatchObject({ code: EngineErrorCode.NotFound });
        recorded.stop();
        expect(recorded.events).toHaveLength(0);
        expect(await factsOf(doc)).toEqual(before);
      });
    });

    test('an empty change writes nothing and is not undoable', async () => {
      await withDocument(async (doc) => {
        const recorded = recordEvents(doc);
        const result = await doc.apply({ ops: [] });
        recorded.stop();
        expect(result.items).toEqual([]);
        expect(result.meta.undoable).toBe(false);
        expect(recorded.events).toHaveLength(0);
      });
    });

    test('two writes to one field undo in reverse order, back to the first value', async () => {
      await withDocument(async (doc) => {
        const [square] = await take(doc, 1);
        const before = await factsOf(doc);
        const result = await doc.apply({
          ops: [
            { type: 'annotations.update', ref: FILE_SQUARE, patch: { color: '#00ff00' } },
            { type: 'annotations.update', ref: FILE_SQUARE, patch: { color: '#ffff00' } },
            {
              type: 'annotations.create',
              page: PAGE,
              data: { subtype: 'square', box: box(140) },
              objectNumber: square,
            },
            { type: 'annotations.update', ref: at(square!), patch: { color: '#e11d48' } },
          ],
        });
        await doc.apply({ undoOf: result.meta.opId });
        // The square's create is undone after its update, so the guarded
        // delete sees it as it was created.
        expect(await factsOf(doc)).toEqual(before);
      });
    });

    test("undo leaves a colleague's later change alone and reports it", async () => {
      await withDocument(async (doc) => {
        const mine = await doc.apply({
          ops: [
            {
              type: 'annotations.update',
              ref: FILE_SQUARE,
              patch: { color: '#e11d48', contents: 'Mine' },
            },
          ],
        });
        await doc.apply({
          ops: [{ type: 'annotations.update', ref: FILE_SQUARE, patch: { color: '#00ff00' } }],
        });
        const undo = await doc.apply({ undoOf: mine.meta.opId });
        const update = appliedOfType(undo, 'annotations.update');
        expect(update.skipped).toEqual(['color']);
        expect(await colorOf(doc, FILE_SQUARE)).toBe('#00ff00');
        const { annotations } = await doc.page(PAGE).annotations.list();
        const square = annotations.find(
          (annotation) =>
            annotation.ref.kind === 'objectNumber' && annotation.ref.objectNumber === 5,
        )!;
        expect(square.contents).toBe(null);
      });
    });

    test('undo goes by value: a field set back to what the change set is undone', async () => {
      await withDocument(async (doc) => {
        const mine = await doc.apply({
          ops: [{ type: 'annotations.update', ref: FILE_SQUARE, patch: { color: '#e11d48' } }],
        });
        await doc.apply({
          ops: [{ type: 'annotations.update', ref: FILE_SQUARE, patch: { color: BLUE } }],
        });
        await doc.apply({
          ops: [{ type: 'annotations.update', ref: FILE_SQUARE, patch: { color: '#e11d48' } }],
        });
        const undo = await doc.apply({ undoOf: mine.meta.opId });
        expect(appliedOfType(undo, 'annotations.update').skipped).toBe(undefined);
        expect(await colorOf(doc, FILE_SQUARE)).toBe(BLUE);
      });
    });

    test('a new name is checked against the page as the ops before it left it', async () => {
      await withDocument(async (doc) => {
        await doc.apply({
          ops: [
            { type: 'annotations.update', ref: FILE_SQUARE, patch: { nm: 'a' } },
            { type: 'annotations.update', ref: FILE_NOTE, patch: { nm: 'b' } },
          ],
        });
        const before = await factsOf(doc);
        // Swapped directly, the first op meets 'b' still on the note.
        await expect(
          doc.apply({
            ops: [
              { type: 'annotations.update', ref: FILE_SQUARE, patch: { nm: 'b' } },
              { type: 'annotations.update', ref: FILE_NOTE, patch: { nm: 'a' } },
            ],
          }),
        ).rejects.toMatchObject({ code: EngineErrorCode.InvalidArg });
        expect(await factsOf(doc)).toEqual(before);
        // Through a free name, each name is free when its op runs.
        await doc.apply({
          ops: [
            { type: 'annotations.update', ref: FILE_SQUARE, patch: { nm: 'free' } },
            { type: 'annotations.update', ref: FILE_NOTE, patch: { nm: 'a' } },
            { type: 'annotations.update', ref: FILE_SQUARE, patch: { nm: 'b' } },
          ],
        });
        expect(await nmOf(doc, FILE_SQUARE)).toBe('b');
        expect(await nmOf(doc, FILE_NOTE)).toBe('a');
      });
    });

    test('undo puts back the name a rename replaced, even one another annotation took since', async () => {
      // Whether someone also wrote the square, which makes the undo go by value.
      for (const squareWrittenSince of [false, true]) {
        await withDocument(async (doc) => {
          await doc.apply({
            ops: [{ type: 'annotations.update', ref: FILE_SQUARE, patch: { nm: 'x' } }],
          });
          const mine = await doc.apply({
            ops: [{ type: 'annotations.update', ref: FILE_SQUARE, patch: { nm: 'y' } }],
          });
          await doc.apply({
            ops: [
              { type: 'annotations.update', ref: FILE_NOTE, patch: { nm: 'x' } },
              ...(squareWrittenSince
                ? [
                    {
                      type: 'annotations.update' as const,
                      ref: FILE_SQUARE,
                      patch: { contents: 'Theirs' },
                    },
                  ]
                : []),
            ],
          });
          const undo = await doc.apply({ undoOf: mine.meta.opId });
          expect(appliedOfType(undo, 'annotations.update').skipped).toBe(undefined);
          expect(await nmOf(doc, FILE_SQUARE)).toBe('x');
          expect(await nmOf(doc, FILE_NOTE)).toBe('x');
        });
      }
    });

    test('names missing or shared on a page are set in place; another page is no conflict', async () => {
      await withDocument(async (doc) => {
        const result = await doc.apply({
          ops: [
            { type: 'annotations.update', ref: UNNAMED, patch: { nm: 'repaired-missing' } },
            { type: 'annotations.update', ref: OTHER_DUP, patch: { nm: 'elsewhere' } },
          ],
        });
        expect(result.items.map((item) => item.type)).toEqual([
          'annotations.update',
          'annotations.update',
        ]);
        expect(await nmOf(doc, UNNAMED)).toBe('repaired-missing');
        expect(await nmOf(doc, OTHER_DUP)).toBe('elsewhere');
        expect(await nmOf(doc, DUP)).toBe('dup');
      }, NAMES_FIXTURE_PDF);
    });

    test('a name another annotation on the page has is refused, and the change writes nothing', async () => {
      await withDocument(async (doc) => {
        const before = await factsOf(doc);
        await expect(
          doc.apply({
            ops: [
              { type: 'annotations.update', ref: OTHER_DUP, patch: { nm: 'free' } },
              { type: 'annotations.update', ref: UNNAMED, patch: { nm: 'dup' } },
            ],
          }),
        ).rejects.toMatchObject({ code: EngineErrorCode.InvalidArg });
        expect(await factsOf(doc)).toEqual(before);
      }, NAMES_FIXTURE_PDF);
    });

    test('a rename writes /NM on the same object: its reply, appearance and other keys stay', async () => {
      await withDocument(async (doc) => {
        const result = await doc.apply({
          ops: [{ type: 'annotations.update', ref: DUP, patch: { nm: 'repaired' } }],
        });
        const update = appliedOfType(result, 'annotations.update');
        expect(update.annotation.ref).toEqual(DUP);
        expect(update.annotation.nm).toBe('repaired');
        expect(update.appearance.changed).toBe(false);
        const { annotations } = await doc.page(PAGE).annotations.list();
        const reply = annotations.find(
          (annotation) => annotationKey(annotation.ref) === annotationKey(DUP_REPLY),
        );
        expect(reply?.reply?.to).toEqual(DUP);
        const square = objectIn(latin1(await doc.download()), 6) ?? '';
        expect(square).toContain('/OC 11 0 R');
        expect(square).toContain('/AP');
        expect(square).toContain('/EPDFTest_Kept');
      }, NAMES_FIXTURE_PDF);
    });

    test('a name sent back as it reads is no change, even a shared one; null removes it', async () => {
      await withDocument(async (doc) => {
        await doc.apply({
          ops: [
            { type: 'annotations.update', ref: DUP, patch: { nm: 'dup', contents: 'Checked' } },
            { type: 'annotations.update', ref: OTHER_DUP, patch: { nm: null } },
          ],
        });
        expect(await nmOf(doc, DUP)).toBe('dup');
        expect(await nmOf(doc, OTHER_DUP)).toBe(null);
      }, NAMES_FIXTURE_PDF);
    });

    test('the undo of a repaired name brings the shared name back', async () => {
      await withDocument(async (doc) => {
        const before = await factsOf(doc);
        const repair = await doc.apply({
          ops: [{ type: 'annotations.update', ref: OTHER_DUP, patch: { nm: 'repaired' } }],
        });
        await doc.apply({ undoOf: repair.meta.opId });
        expect(await factsOf(doc)).toEqual(before);
        expect(await nmOf(doc, OTHER_DUP)).toBe('dup');
      }, NAMES_FIXTURE_PDF);
    });

    test("undo of a field's properties puts back each one still holding what it set", async () => {
      await withDocument(async (doc) => {
        const mine = await doc.apply({
          ops: [{ type: 'forms.update', field: NAME, patch: { required: true, noExport: true } }],
        });
        // A colleague fills the field in, which writes its dictionary, and
        // changes one of the same properties.
        await doc.apply({
          ops: [{ type: 'forms.setValue', field: NAME, value: { value: 'Bea' } }],
        });
        await doc.apply({
          ops: [{ type: 'forms.update', field: NAME, patch: { noExport: false } }],
        });

        const undo = await doc.apply({ undoOf: mine.meta.opId });
        expect(appliedOfType(undo, 'forms.update').skipped).toEqual(['noExport']);
        const undone = await doc.forms.get(NAME);
        expect(undone.required).toBe(false);
        expect(undone.noExport).toBe(false);
        expect(undone.kind === 'text' && undone.value).toBe('Bea');

        // The undo's undo makes it required again, and leaves the rest.
        await doc.apply({ undoOf: undo.meta.opId });
        const redone = await doc.forms.get(NAME);
        expect(redone.required).toBe(true);
        expect(redone.noExport).toBe(false);
        expect(redone.kind === 'text' && redone.value).toBe('Bea');
      });
    });

    test('expect refuses the whole change with ChangeConflict', async () => {
      await withDocument(async (doc) => {
        const before = await factsOf(doc);
        await expect(
          doc.apply({
            ops: [
              { type: 'forms.setValue', field: NAME, value: { value: 'Bea' } },
              {
                type: 'annotations.update',
                ref: FILE_SQUARE,
                patch: { color: '#e11d48' },
                expect: { color: '#ff0000' },
              },
            ],
          }),
        ).rejects.toMatchObject({
          code: EngineErrorCode.ChangeConflict,
          details: { opIndex: 1, fields: ['color'] },
        });
        expect(await factsOf(doc)).toEqual(before);
      });
    });

    test('the undo of a create is skipped when someone replied to it', async () => {
      await withDocument(async (doc) => {
        const [note, reply] = await take(doc, 2);
        const mine = await doc.apply({
          ops: [
            {
              type: 'annotations.create',
              page: EMPTY_PAGE,
              data: { subtype: 'text', rect: box(20), contents: 'Question' },
              objectNumber: note,
            },
          ],
        });
        await doc.apply({
          ops: [
            {
              type: 'annotations.create',
              page: EMPTY_PAGE,
              data: {
                subtype: 'text',
                rect: box(20),
                contents: 'Answer',
                reply: { to: at(note!, EMPTY_PAGE) },
              },
              objectNumber: reply,
            },
          ],
        });
        const undo = await doc.apply({ undoOf: mine.meta.opId });
        expect(isSkippedItem(itemOfType(undo, 'annotations.delete'))).toBe(true);
        const { annotations } = await doc.page(EMPTY_PAGE).annotations.list();
        expect(annotations).toHaveLength(2);
      });
    });

    test('a restore brings back the same objects with their owner, popup and reply', async () => {
      await withDocument(async (doc) => {
        const deleted = await doc.apply({ ops: [{ type: 'annotations.delete', ref: FILE_NOTE }] });
        const recorded = recordEvents(doc);
        const undo = await doc.apply({ undoOf: deleted.meta.opId });
        recorded.stop();

        const restore = appliedOfType(undo, 'annotations.restore');
        expect(restore.annotations.map((annotation) => annotation.ref)).toEqual([
          FILE_NOTE,
          FILE_POPUP,
          FILE_REPLY,
        ]);
        const [note, , reply] = restore.annotations;
        expect(note!.author).toBe('Ann');
        expect(note!.popup).toEqual(FILE_POPUP);
        expect(reply!.author).toBe('Bea');
        expect(reply!.reply?.to).toEqual(FILE_NOTE);
        // Back in their places in the stacking order, between the square and the widget.
        const { annotations } = await doc.page(PAGE).annotations.list();
        expect(annotations.map((annotation) => annotation.ref)).toEqual([
          FILE_SQUARE,
          FILE_NOTE,
          FILE_POPUP,
          FILE_REPLY,
        ]);

        expect(recorded.events.map((event) => event.type)).toEqual(['annotations.restored']);
        expect(txOf(recorded.events[0]!)).toEqual({ id: undo.meta.opId, index: 0, count: 1 });
      });
    });

    test('an edited annotation from the file comes back with its edits', async () => {
      await withDocument(async (doc) => {
        await doc.apply({
          ops: [{ type: 'annotations.update', ref: FILE_SQUARE, patch: { color: '#e11d48' } }],
        });
        const deleted = await doc.apply({
          ops: [{ type: 'annotations.delete', ref: FILE_SQUARE }],
        });
        await doc.apply({ undoOf: deleted.meta.opId });
        expect(await colorOf(doc, FILE_SQUARE)).toBe('#e11d48');
      });
    });

    /** The popups on the first page, and the one Ann's note links to. */
    const popupsOf = async (doc: DocumentHandle) => {
      const { annotations } = await doc.page(PAGE).annotations.list();
      const note = annotations.find(
        (annotation) => annotationKey(annotation.ref) === annotationKey(FILE_NOTE),
      );
      return {
        popups: annotations
          .filter((annotation) => annotation.subtype === 'popup')
          .map((annotation) => annotation.ref),
        linked: note && 'popup' in note ? note.popup : undefined,
      };
    };
    const popupOp = (objectNumber: number): ChangeOp => ({
      type: 'annotations.create',
      page: PAGE,
      data: { subtype: 'popup', rect: box(150, 180), parent: FILE_NOTE },
      objectNumber,
    });
    const noteChange: ChangeOp = {
      type: 'annotations.update',
      ref: FILE_NOTE,
      patch: { contents: 'Changed' },
    };

    test('a popup comes back linked to its note when the note is as the delete left it', async () => {
      await withDocument(async (doc) => {
        const before = await stateOf(doc);
        const deleted = await doc.apply({ ops: [{ type: 'annotations.delete', ref: FILE_POPUP }] });
        expect(await popupsOf(doc)).toEqual({ popups: [], linked: null });

        const undo = await doc.apply({ undoOf: deleted.meta.opId });
        expect(appliedOfType(undo, 'annotations.restore').annotations.map((a) => a.ref)).toEqual([
          FILE_POPUP,
        ]);
        expect(await popupsOf(doc)).toEqual({ popups: [FILE_POPUP], linked: FILE_POPUP });
        expect(await stateOf(doc)).toEqual(before);
      });
    });

    test('a popup links back to its note after an edit to the note is undone', async () => {
      await withDocument(async (doc) => {
        const deleted = await doc.apply({ ops: [{ type: 'annotations.delete', ref: FILE_POPUP }] });
        const edited = await doc.apply({ ops: [noteChange] });
        await doc.apply({ undoOf: edited.meta.opId });
        const restored = await doc.apply({ undoOf: deleted.meta.opId });
        appliedOfType(restored, 'annotations.restore');
        expect(await popupsOf(doc)).toEqual({ popups: [FILE_POPUP], linked: FILE_POPUP });
      });
    });

    test('a hidden field becomes visible after undoing its widget color and then its display', async () => {
      await withDocument(async (doc) => {
        const before = (await doc.forms.list()).widgets;
        const hidden = await doc.apply({
          ops: [{ type: 'forms.setDisplay', field: NAME, display: 'hidden' }],
        });
        const colored = await doc.apply({
          ops: [{ type: 'forms.updateWidget', widget: FILE_WIDGET, patch: { color: '#e11d48' } }],
        });
        await doc.apply({ undoOf: colored.meta.opId });
        const restored = await doc.apply({ undoOf: hidden.meta.opId });
        appliedOfType(restored, 'forms.setDisplay');
        expect((await doc.forms.list()).widgets).toEqual(before);
      });
    });

    test('a field that can not be drawn takes a value and the text it shows, and gives both back', async () => {
      await withDocument(async (doc) => {
        const field = { kind: 'fqn', name: 'amount' } as const;
        const valueOf = async () => {
          const read = await doc.forms.get(field);
          return read.kind === 'text' ? read.value : null;
        };
        const before = await valueOf();
        const filled = await doc.apply({
          ops: [
            { type: 'forms.setValue', field, value: { value: '10' } },
            { type: 'forms.setAppearanceText', field, text: '10.00' },
          ],
        });
        appliedOfType(filled, 'forms.setValue');
        appliedOfType(filled, 'forms.setAppearanceText');
        expect(await valueOf()).toBe('10');
        // The text alone: the widget it could draw has another look, which its undo takes back.
        const shown = await doc.apply({
          ops: [{ type: 'forms.setAppearanceText', field, text: 'ten' }],
        });
        expect(shown.meta.undoable).toBe(true);
        appliedOfType(await doc.apply({ undoOf: shown.meta.opId }), 'forms.setAppearanceText');
        appliedOfType(await doc.apply({ undoOf: filled.meta.opId }), 'forms.setValue');
        expect(await valueOf()).toBe(before);
      }, UNDRAWABLE_FIELD_PDF);
    });

    test('the undo of a popup delete is skipped when its note changed since: nothing is written', async () => {
      // The note changed, or has another popup by then: either way, linking
      // the popup again would write over what the note holds now.
      for (const since of ['changed', 'another popup'] as const) {
        await withDocument(async (doc) => {
          const [other] = await take(doc, 1);
          const deleted = await doc.apply({
            ops: [{ type: 'annotations.delete', ref: FILE_POPUP }],
          });
          await doc.apply({ ops: [since === 'changed' ? noteChange : popupOp(other!)] });
          const before = await stateOf(doc);
          const recorded = recordEvents(doc);

          const undo = await doc.apply({ undoOf: deleted.meta.opId });
          recorded.stop();
          expect(isSkippedItem(itemOfType(undo, 'annotations.restore'))).toBe(true);
          expect(recorded.events.filter((event) => event.type.startsWith('annotations.'))).toEqual(
            [],
          );
          expect(await stateOf(doc)).toEqual(before);
          expect(await popupsOf(doc)).toEqual(
            since === 'changed'
              ? { popups: [], linked: null }
              : { popups: [at(other!)], linked: at(other!) },
          );
        });
      }
    });

    test("the redo of a popup's create is skipped when its note changed since; as the undo left it, the popup comes back linked", async () => {
      for (const changed of [true, false]) {
        await withDocument(async (doc) => {
          const [popup] = await take(doc, 1);
          await doc.apply({ ops: [{ type: 'annotations.delete', ref: FILE_POPUP }] });
          const created = await doc.apply({ ops: [popupOp(popup!)] });
          const afterCreate = await stateOf(doc);
          const undo = await doc.apply({ undoOf: created.meta.opId });
          if (changed) await doc.apply({ ops: [noteChange] });
          const before = await stateOf(doc);

          const redo = await doc.apply({ undoOf: undo.meta.opId });
          const restore = itemOfType(redo, 'annotations.restore');
          expect(isSkippedItem(restore)).toBe(changed);
          if (changed) {
            expect(await stateOf(doc)).toEqual(before);
            expect(await popupsOf(doc)).toEqual({ popups: [], linked: null });
          } else {
            expect(await stateOf(doc)).toEqual(afterCreate);
            expect(await popupsOf(doc)).toEqual({ popups: [at(popup!)], linked: at(popup!) });
          }
        });
      }
    });

    const pageOrderOf = async (doc: DocumentHandle) =>
      (await doc.pages.list()).pages.map((page) => page.ref);
    const blankPage = (objectNumber: number): ChangeOp => ({
      type: 'pages.insertBlank',
      spec: { size: { width: 300, height: 300 } },
      objectNumbers: [objectNumber],
    });

    test('the undo of a page insert is skipped when someone annotated the page since', async () => {
      await withDocument(async (doc) => {
        const [page, square] = await take(doc, 2);
        const inserted = await doc.apply({ ops: [blankPage(page!)] });
        const added = toPageRef(page!);
        await doc.apply({
          ops: [
            {
              type: 'annotations.create',
              page: added,
              data: { subtype: 'square', box: box(20) },
              objectNumber: square,
            },
          ],
        });
        const undo = await doc.apply({ undoOf: inserted.meta.opId });
        expect(isSkippedItem(itemOfType(undo, 'pages.delete'))).toBe(true);
        expect(await pageOrderOf(doc)).toEqual([PAGE, EMPTY_PAGE, added]);
      });
    });

    test('the undo of a page insert still applies after pages moved around it', async () => {
      await withDocument(async (doc) => {
        const [page] = await take(doc, 1);
        const inserted = await doc.apply({ ops: [blankPage(page!)] });
        await doc.apply({ ops: [{ type: 'pages.reorder', pages: [EMPTY_PAGE], position: 'end' }] });
        const undo = await doc.apply({ undoOf: inserted.meta.opId });
        expect(appliedOfType(undo, 'pages.delete').pages).toEqual([toPageRef(page!)]);
        expect(await pageOrderOf(doc)).toEqual([PAGE, EMPTY_PAGE]);
      });
    });

    test('the undo of a page move leaves a page someone moved since', async () => {
      await withDocument(async (doc) => {
        const moved = await doc.apply({
          ops: [{ type: 'pages.reorder', pages: [EMPTY_PAGE], position: 'start' }],
        });
        await doc.apply({ ops: [{ type: 'pages.reorder', pages: [EMPTY_PAGE], position: 'end' }] });
        const undo = await doc.apply({ undoOf: moved.meta.opId });
        expect(isSkippedItem(itemOfType(undo, 'pages.reorder'))).toBe(true);
        expect(await pageOrderOf(doc)).toEqual([PAGE, EMPTY_PAGE]);
      });
    });

    test('the undo of a page rotate leaves a page someone turned since', async () => {
      await withDocument(async (doc) => {
        const turned = await doc.apply({
          ops: [{ type: 'pages.rotate', pages: [PAGE, EMPTY_PAGE], rotation: 90 }],
        });
        await doc.apply({ ops: [{ type: 'pages.rotate', pages: [EMPTY_PAGE], rotation: 180 }] });
        const undo = await doc.apply({ undoOf: turned.meta.opId });
        expect(appliedOfType(undo, 'pages.rotate').pages).toEqual([PAGE]);
        const { pages } = await doc.pages.list();
        expect(pages.map((page) => page.rotation)).toEqual([0, 180]);
      });
    });

    test("reading a page's drawings after its delete was undone leaves the undo's undo to delete it", async () => {
      await withDocument(async (doc) => {
        const deleted = await doc.apply({ ops: [{ type: 'pages.delete', pages: [PAGE] }] });
        const undo = await doc.apply({ undoOf: deleted.meta.opId });
        expect(await pageOrderOf(doc)).toEqual([PAGE, EMPTY_PAGE]);

        // Nothing drew the page before, and its square, notes and field hold no appearance:
        // each is drawn from memory here for the first time. That is a read, so the page is
        // still as the undo left it.
        const [drawn] = await looksOf(doc);
        expect(drawn!.annotations.length > 0 && drawn!.form.length > 0).toBe(true);

        const redo = await doc.apply({ undoOf: undo.meta.opId });
        expect(redo.items.map((item) => item.type)).toEqual(['pages.delete']);
        expect(await pageOrderOf(doc)).toEqual([EMPTY_PAGE]);
      });
    });

    test('redo deletes a restored page after a second edit to its note is undone', async () => {
      await withDocument(async (doc) => {
        // The page digest must already include the note when the page is deleted.
        await doc.page(PAGE).annotations.update(FILE_NOTE, { contents: 'First edit' });
        const deleted = await doc.apply({ ops: [{ type: 'pages.delete', pages: [PAGE] }] });
        const restored = await doc.apply({ undoOf: deleted.meta.opId });
        const edited = await doc.apply({ ops: [noteChange] });
        await doc.apply({ undoOf: edited.meta.opId });
        const redo = await doc.apply({ undoOf: restored.meta.opId });
        expect(appliedOfType(redo, 'pages.delete').pages).toEqual([PAGE]);
        expect(await pageOrderOf(doc)).toEqual([EMPTY_PAGE]);
      });
    });

    test('a deleted page comes back at its place, with its name', async () => {
      await withDocument(async (doc) => {
        await doc.pages.setName({ name: 'Appendix', page: EMPTY_PAGE });
        await doc.apply({
          ops: [{ type: 'pages.reorder', pages: [EMPTY_PAGE], position: 'start' }],
        });
        const deleted = await doc.apply({ ops: [{ type: 'pages.delete', pages: [EMPTY_PAGE] }] });
        expect((await doc.pages.list()).namedPages).toEqual([]);

        const recorded = recordEvents(doc);
        const undo = await doc.apply({ undoOf: deleted.meta.opId });
        recorded.stop();
        expect(appliedOfType(undo, 'pages.restore').pages).toEqual([EMPTY_PAGE]);
        expect(await pageOrderOf(doc)).toEqual([EMPTY_PAGE, PAGE]);
        expect((await doc.pages.list()).namedPages).toEqual([
          { name: 'Appendix', target: { kind: 'page', page: EMPTY_PAGE } },
        ]);
        expect(recorded.events.map((event) => event.type)).toEqual(['pages.restored']);
      });
    });

    test('an op meets the pages as the ops before it in the change left them', async () => {
      await withDocument(async (doc) => {
        // An annotation changed, then its page deleted, in one change.
        const deleted = await doc.apply({
          ops: [
            { type: 'annotations.update', ref: FILE_SQUARE, patch: { color: '#e11d48' } },
            { type: 'pages.delete', pages: [PAGE] },
          ],
        });
        expect(deleted.items.map((item) => item.type)).toEqual([
          'annotations.update',
          'pages.delete',
        ]);
        expect(await pageOrderOf(doc)).toEqual([EMPTY_PAGE]);

        // A page made, then annotated, in one change.
        const [page, square] = await take(doc, 2);
        const added = toPageRef(page!);
        await doc.apply({
          ops: [
            blankPage(page!),
            {
              type: 'annotations.create',
              page: added,
              data: { subtype: 'square', box: box(20) },
              objectNumber: square,
            },
          ],
        });
        const { annotations } = await doc.page(added).annotations.list();
        expect(annotations.map((annotation) => annotation.ref)).toEqual([at(square!, added)]);
      });
    });

    test('the undo of a page insert applies after the page was turned and turned back', async () => {
      await withDocument(async (doc) => {
        const inserted = await doc.apply({
          ops: [{ type: 'pages.insert', source: SIGNATURE_ARTWORK_PDF, position: 'end' }],
        });
        const [added] = appliedOfType(inserted, 'pages.insert').insertedPages;
        const turned = await doc.apply({
          ops: [{ type: 'pages.rotate', pages: [added!], rotation: 90 }],
        });
        await doc.apply({ undoOf: turned.meta.opId });
        const undo = await doc.apply({ undoOf: inserted.meta.opId });
        expect(appliedOfType(undo, 'pages.delete').pages).toEqual([added]);
        expect(await pageOrderOf(doc)).toEqual([PAGE, EMPTY_PAGE]);
      });
    });

    test('the undo of a page insert is skipped when someone turned the page since', async () => {
      await withDocument(async (doc) => {
        const inserted = await doc.apply({
          ops: [{ type: 'pages.insert', source: SIGNATURE_ARTWORK_PDF, position: 'end' }],
        });
        const [added] = appliedOfType(inserted, 'pages.insert').insertedPages;
        await doc.apply({ ops: [{ type: 'pages.rotate', pages: [added!], rotation: 90 }] });
        const undo = await doc.apply({ undoOf: inserted.meta.opId });
        expect(isSkippedItem(itemOfType(undo, 'pages.delete'))).toBe(true);
        expect(await pageOrderOf(doc)).toEqual([PAGE, EMPTY_PAGE, added]);
      });
    });

    test('a page op naming no pages is refused', async () => {
      await withDocument(async (doc) => {
        for (const op of [
          { type: 'pages.rotate', pages: [], rotation: 90 },
          { type: 'pages.delete', pages: [] },
          { type: 'pages.reorder', pages: [], position: 'start' },
        ] as ChangeOp[]) {
          await expect(doc.apply({ ops: [op] })).rejects.toMatchObject({
            code: EngineErrorCode.InvalidArg,
          });
        }
        expect(await pageOrderOf(doc)).toEqual([PAGE, EMPTY_PAGE]);
      });
    });

    test('the undo of opening an item counts the items above it again', async () => {
      await withDocument(async (doc) => {
        const [parent, child, grandchild] = await take(doc, 3);
        await doc.apply({
          ops: [
            outlineItem(parent, 'Parent'),
            outlineItem(child, 'Child', parent),
            outlineItem(grandchild, 'Grandchild', child),
            { type: 'outline.update', ref: toOutlineItemRef(parent!), patch: { open: true } },
          ],
        });
        const opened = await doc.apply({
          ops: [{ type: 'outline.update', ref: toOutlineItemRef(child!), patch: { open: true } }],
        });
        expect(countIn(latin1(await doc.download()), parent!)).toBe(2);
        await doc.apply({ undoOf: opened.meta.opId });
        // Open, the parent shows its child; closed, the child hides the grandchild.
        expect(countIn(latin1(await doc.download()), parent!)).toBe(1);
      });
    });

    test('the undo of a delete or a move that emptied an open item opens it again', async () => {
      await withDocument(async (doc) => {
        const [parent, child] = await take(doc, 2);
        await doc.apply({
          ops: [
            outlineItem(parent, 'Parent'),
            outlineItem(child, 'Child', parent),
            { type: 'outline.update', ref: toOutlineItemRef(parent!), patch: { open: true } },
          ],
        });
        const openOf = async (item: number) =>
          (await doc.outline.get()).items.find((read) => read.ref.objectNumber === item)?.open;

        const deleted = await doc.apply({
          ops: [{ type: 'outline.delete', ref: toOutlineItemRef(child!) }],
        });
        expect(await openOf(parent!)).toBe(false);
        const undoDelete = await doc.apply({ undoOf: deleted.meta.opId });
        expect(undoDelete.items.map((item) => item.type)).toEqual([
          'outline.restore',
          'outline.update',
        ]);
        expect(await openOf(parent!)).toBe(true);

        const moved = await doc.apply({
          ops: [
            {
              type: 'outline.move',
              refs: [toOutlineItemRef(child!)],
              parent: null,
              position: 'end',
            },
          ],
        });
        expect(await openOf(parent!)).toBe(false);
        await doc.apply({ undoOf: moved.meta.opId });
        expect(await openOf(parent!)).toBe(true);
      });
    });

    test('the undo of an item made applies after the page it goes to was deleted', async () => {
      await withDocument(async (doc) => {
        const [item] = await take(doc, 1);
        const created = await doc.apply({
          ops: [
            {
              type: 'outline.create',
              parent: null,
              data: {
                title: 'Appendix',
                target: { kind: 'goto', destination: { kind: 'fit', page: EMPTY_PAGE } },
              },
              objectNumber: item,
            },
          ],
        });
        await doc.apply({ ops: [{ type: 'pages.delete', pages: [EMPTY_PAGE] }] });
        const undo = await doc.apply({ undoOf: created.meta.opId });
        expect(appliedOfType(undo, 'outline.delete')).toBeTruthy();
        expect((await doc.outline.get()).items).toEqual([]);
      });
    });

    test('the undo of a new target leaves it when the old one goes to a page that is gone', async () => {
      await withDocument(async (doc) => {
        const [item] = await take(doc, 1);
        const ref = toOutlineItemRef(item!);
        await doc.apply({ ops: [outlineItem(item, 'Chapter')] });
        const retargeted = await doc.apply({
          ops: [
            {
              type: 'outline.update',
              ref,
              patch: { target: { kind: 'goto', destination: { kind: 'fit', page: EMPTY_PAGE } } },
            },
          ],
        });
        // Renamed since, so the undo goes field by field; the old target's page goes.
        await doc.apply({ ops: [{ type: 'outline.update', ref, patch: { title: 'Renamed' } }] });
        await doc.apply({ ops: [{ type: 'pages.delete', pages: [PAGE] }] });
        const undo = await doc.apply({ undoOf: retargeted.meta.opId });
        expect(isSkippedItem(itemOfType(undo, 'outline.update'))).toBe(true);
        const [read] = (await doc.outline.get()).items;
        expect(read?.target).toEqual({
          kind: 'goto',
          destination: { kind: 'fit', page: EMPTY_PAGE },
        });
      });
    });

    test('no item is made under the deepest item a read shows', async () => {
      await withDocument(async (doc) => {
        const numbers = await take(doc, OUTLINE_READ_LIMITS.depth);
        await doc.apply({
          ops: numbers.map((item, level) =>
            outlineItem(item, `Level ${level}`, level ? numbers[level - 1] : undefined),
          ),
        });
        const deepest = toOutlineItemRef(numbers[numbers.length - 1]!);
        await expect(
          doc.apply({
            ops: [{ type: 'outline.create', parent: deepest, data: { title: 'Deeper' } }],
          }),
        ).rejects.toMatchObject({ code: EngineErrorCode.InvalidArg });
        const { items } = await doc.outline.get();
        expect(items).toHaveLength(OUTLINE_READ_LIMITS.depth);
      });
    });

    test('a deleted file comes back with its bytes, its description and its dates', async () => {
      await withDocument(async (doc) => {
        await doc.apply({ ops: [embedNotes()] });
        const [embedded] = (await doc.attachments.list()).attachments;
        const deleted = await doc.apply({
          ops: [{ type: 'attachments.delete', ref: NOTES_REF }],
        });
        expect((await doc.attachments.list()).attachments).toEqual([]);

        const recorded = recordEvents(doc);
        const undo = await doc.apply({ undoOf: deleted.meta.opId });
        recorded.stop();
        expect(appliedOfType(undo, 'attachments.restore').attachment).toEqual(embedded);
        expect((await doc.attachments.list()).attachments).toEqual([embedded]);
        expect(await doc.attachments.download(NOTES_REF)).toEqual(NOTES);
        expect(recorded.events.map((event) => event.type)).toEqual(['attachments.restored']);
      });
    });

    test('the undo of a file added is skipped when someone added another under its name', async () => {
      await withDocument(async (doc) => {
        const added = await doc.apply({ ops: [embedNotes()] });
        const other = new TextEncoder().encode('Other notes.');
        await doc.apply({ ops: [{ type: 'attachments.delete', ref: NOTES_REF }] });
        await doc.apply({ ops: [embedNotes(other)] });

        const undo = await doc.apply({ undoOf: added.meta.opId });
        expect(isSkippedItem(itemOfType(undo, 'attachments.delete'))).toBe(true);
        expect(await doc.attachments.download(NOTES_REF)).toEqual(other);
      });
    });

    test('the undo of a file removed is skipped when another file has its name', async () => {
      await withDocument(async (doc) => {
        await doc.apply({ ops: [embedNotes()] });
        const deleted = await doc.apply({
          ops: [{ type: 'attachments.delete', ref: NOTES_REF }],
        });
        const other = new TextEncoder().encode('Other notes.');
        await doc.apply({ ops: [embedNotes(other)] });

        const undo = await doc.apply({ undoOf: deleted.meta.opId });
        expect(isSkippedItem(itemOfType(undo, 'attachments.restore'))).toBe(true);
        expect((await doc.attachments.list()).attachments).toHaveLength(1);
        expect(await doc.attachments.download(NOTES_REF)).toEqual(other);
      });
    });

    test('a file whose name another file has is refused, and the change writes nothing', async () => {
      await withDocument(async (doc) => {
        await doc.apply({ ops: [embedNotes()] });
        const before = await factsOf(doc);
        await expect(
          doc.apply({
            ops: [{ type: 'metadata.update', patch: { title: 'Changed' } }, embedNotes()],
          }),
        ).rejects.toMatchObject({ code: EngineErrorCode.InvalidArg });
        expect(await factsOf(doc)).toEqual(before);
      });
    });

    test('undoing a change twice is harmless', async () => {
      await withDocument(async (doc) => {
        const before = await factsOf(doc);
        const mine = await doc.apply({
          ops: [{ type: 'forms.setValue', field: NAME, value: { value: 'Bea' } }],
        });
        await doc.apply({ undoOf: mine.meta.opId });
        const again = await doc.apply({ undoOf: mine.meta.opId });
        expect(again.items.every(isSkippedItem)).toBe(true);
        expect(await factsOf(doc)).toEqual(before);
      });
    });

    test('only the user who made a change may undo it', async () => {
      if (!options.openAsAnotherUser) return;
      await withDocument(async (doc) => {
        const mine = await doc.apply({
          ops: [{ type: 'annotations.update', ref: FILE_SQUARE, patch: { color: '#e11d48' } }],
        });
        const other = await options.openAsAnotherUser!(engine, doc);
        try {
          await expect(other.apply({ undoOf: mine.meta.opId })).rejects.toMatchObject({
            code: EngineErrorCode.Forbidden,
          });
        } finally {
          await other.close();
        }
        expect(await colorOf(doc, FILE_SQUARE)).toBe('#e11d48');
      });
    });

    test('a redaction apply ends undo for the changes before it', async () => {
      await withDocument(async (doc) => {
        const before = await doc.apply({
          ops: [{ type: 'annotations.update', ref: FILE_SQUARE, patch: { color: '#e11d48' } }],
        });
        await doc.page(EMPTY_PAGE).annotations.create({ subtype: 'redact', rect: box(20) });
        const redaction = await doc.redaction.apply({ pages: [EMPTY_PAGE] });
        expect(redaction.meta.undoable).toBe(false);

        await expect(doc.apply({ undoOf: before.meta.opId })).rejects.toMatchObject({
          code: EngineErrorCode.UndoUnavailable,
          details: { reason: 'final-change' },
        });
        // Plain edits stay possible, and undoable.
        const after = await doc.apply({
          ops: [{ type: 'annotations.update', ref: FILE_SQUARE, patch: { color: BLUE } }],
        });
        expect(after.meta.undoable).toBe(true);
      });
    });

    test('a refused change asked again answers its refusal, even when it would now apply', async () => {
      await withDocument(async (doc) => {
        const refused = {
          ops: [
            {
              type: 'annotations.update',
              ref: FILE_SQUARE,
              patch: { color: '#00ff00' },
              expect: { color: '#e11d48' },
            },
          ],
        } satisfies { ops: ChangeOp[] };
        const options = { opId: 'change-conformance-refused' };
        await expect(doc.apply(refused, options)).rejects.toMatchObject({
          code: EngineErrorCode.ChangeConflict,
        });
        await doc.apply({
          ops: [{ type: 'annotations.update', ref: FILE_SQUARE, patch: { color: '#e11d48' } }],
        });
        await expect(doc.apply(refused, options)).rejects.toMatchObject({
          code: EngineErrorCode.ChangeConflict,
        });
        expect(await colorOf(doc, FILE_SQUARE)).toBe('#e11d48');
      });
    });

    test('asking again answers the first result and publishes nothing new', async () => {
      await withDocument(async (doc) => {
        const change = {
          ops: [{ type: 'forms.setValue', field: NAME, value: { value: 'Bea' } }],
        } satisfies { ops: ChangeOp[] };
        const options = { opId: 'change-conformance-retry' };
        const recorded = recordEvents(doc);
        const first = await doc.apply(change, options);
        const second = await doc.apply(change, options);
        recorded.stop();
        expect(second).toEqual(first);
        expect(recorded.events).toHaveLength(1);
      });
    });

    test('a different change under a used opId is IdempotencyKeyReused', async () => {
      await withDocument(async (doc) => {
        const options = { opId: 'change-conformance-reused' };
        await doc.apply(
          { ops: [{ type: 'forms.setValue', field: NAME, value: { value: 'Bea' } }] },
          options,
        );
        await expect(
          doc.apply(
            { ops: [{ type: 'forms.setValue', field: NAME, value: { value: 'Cy' } }] },
            options,
          ),
        ).rejects.toMatchObject({ code: EngineErrorCode.IdempotencyKeyReused });
      });
    });

    test('a single verb is a one-op change: its opId undoes it', async () => {
      await withDocument(async (doc) => {
        const before = await factsOf(doc);
        const updated = await doc.page(PAGE).annotations.update(FILE_SQUARE, { color: '#e11d48' });
        expect(updated.meta.undoable).toBe(true);
        await doc.apply({ undoOf: updated.meta.opId });
        expect(await factsOf(doc)).toEqual(before);
      });
    });

    test('adding and removing a file are one-op changes: their opIds undo them', async () => {
      await withDocument(async (doc) => {
        const before = await factsOf(doc);
        const picked = new File([NOTES], 'notes.txt', { type: 'text/plain' });
        const created = await doc.attachments.create({ data: picked });
        expect(created.attachment.ref).toEqual(NOTES_REF);
        expect(created.meta.undoable).toBe(true);
        const withFile = await factsOf(doc);

        const deleted = await doc.attachments.delete(NOTES_REF);
        expect(deleted.meta.undoable).toBe(true);
        await doc.apply({ undoOf: deleted.meta.opId });
        expect(await factsOf(doc)).toEqual(withFile);

        await doc.apply({ undoOf: created.meta.opId });
        expect(await factsOf(doc)).toEqual(before);
      });
    });
  });
}
