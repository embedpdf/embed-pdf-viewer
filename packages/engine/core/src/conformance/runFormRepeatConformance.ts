import { pdfOf } from './pdfOf';
import type { ConformanceTestRunner } from './runMetadataConformance';
import type { WidgetAnnotation } from '../annotation/kinds/widget';
import type { DocumentHandle } from '../engine/DocumentHandle';
import type { Engine } from '../engine/Engine';
import type { DocumentEvent } from '../events/DocumentEvent';
import type { FormField } from '../forms/field';
import { annotationKey } from '../identity/annotationKey';
import type { AnnotationRef } from '../identity/AnnotationRef';
import { toPageRef, type PageRef } from '../identity/PageRef';

/**
 * Four pages and no form: two of 300 × 300 (3 and 4), one of 300 × 300 shown
 * turned 90° (`/Rotate 90`, page 5), and one of 200 × 150 (6).
 */
export const REPEAT_PAGES_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R] /Count 4 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 7 0 R /Resources << >> >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 7 0 R /Resources << >> >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Rotate 90 /Contents 7 0 R ' +
    '/Resources << >> >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 150] /Contents 7 0 R /Resources << >> >>',
  '<< /Length 0 >>\nstream\n\nendstream',
]);

/**
 * Three pages of 300 × 300 that each hold a link, kept three ways: none on
 * page 3, on page 4 in a list of annotations that is an object of its own
 * (`/Annots 7 0 R`), on page 5 in a list in the page (`/Annots [8 0 R]`).
 */
const LINKED_PAGES_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 6 0 R /Resources << >> >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 6 0 R /Resources << >> ' +
    '/Annots 7 0 R >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 6 0 R /Resources << >> ' +
    '/Annots [9 0 R] >>',
  '<< /Length 0 >>\nstream\n\nendstream',
  '[8 0 R]',
  '<< /Type /Annot /Subtype /Link /Rect [10 10 60 30] /Border [0 0 0] ' +
    '/A << /S /URI /URI (https://example.com/a) >> >>',
  '<< /Type /Annot /Subtype /Link /Rect [10 10 60 30] /Border [0 0 0] ' +
    '/A << /S /URI /URI (https://example.com/b) >> >>',
]);

/**
 * Two pages of 300 × 300. Page 3 keeps its annotations in a list that is an
 * object of its own (5), holding a text field stored as one object with its
 * widget (6, `name`, value `Ann`).
 */
const MERGED_FIELD_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R] >> >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> /Annots 5 0 R >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> >>',
  '[6 0 R]',
  '<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (Ann) /Rect [40 240 140 260] ' +
    '/P 3 0 R /F 4 >>',
]);

/**
 * Two pages of 300 × 300, and a radio group `choice` on page 3 whose buttons'
 * on-states are 0 and 1 and whose values a list in the field names (`/Opt`):
 * `pick-a` and `pick-b`.
 */
const LISTED_RADIO_PDF = listedRadioPdf('(pick-a) (pick-b)');

/**
 * Two pages of 300 × 300, and a radio group `choice` (5) on page 3 whose
 * buttons' on-states are 0 and 1 and whose values a list in the field
 * (`/Opt`) names as `entries` give them.
 */
function listedRadioPdf(entries: string): Uint8Array {
  return pdfOf([
    '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R] >> >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> /Annots [6 0 R 7 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> >>',
    `<< /FT /Btn /Ff 49152 /T (choice) /Opt [${entries}] /V /Off /Kids [6 0 R 7 0 R] >>`,
    '<< /Type /Annot /Subtype /Widget /Parent 5 0 R /Rect [40 240 56 256] /P 3 0 R /F 4 /AS /Off ' +
      '/AP << /N << /0 8 0 R /Off 8 0 R >> >> >>',
    '<< /Type /Annot /Subtype /Widget /Parent 5 0 R /Rect [40 200 56 216] /P 3 0 R /F 4 /AS /Off ' +
      '/AP << /N << /1 8 0 R /Off 8 0 R >> >> >>',
    '<< /Length 0 >>\nstream\n\nendstream',
  ]);
}

/**
 * Two pages of 300 × 300, and on page 3 a checkbox `agree` (5) and a
 * one-button radio group `plan` (6), each with the on-state `Yes` and a list
 * of values in the field that names it as such (`/Opt [(Yes)]`).
 */
const LISTED_YES_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R 6 0 R] >> >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> /Annots [7 0 R 8 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> >>',
  '<< /FT /Btn /T (agree) /Opt [(Yes)] /V /Off /Kids [7 0 R] >>',
  '<< /FT /Btn /Ff 49152 /T (plan) /Opt [(Yes)] /V /Off /Kids [8 0 R] >>',
  '<< /Type /Annot /Subtype /Widget /Parent 5 0 R /Rect [40 240 56 256] /P 3 0 R /F 4 /AS /Off ' +
    '/AP << /N << /Yes 9 0 R /Off 9 0 R >> >> >>',
  '<< /Type /Annot /Subtype /Widget /Parent 6 0 R /Rect [40 200 56 216] /P 3 0 R /F 4 /AS /Off ' +
    '/AP << /N << /Yes 9 0 R /Off 9 0 R >> >> >>',
  '<< /Length 0 >>\nstream\n\nendstream',
]);

/**
 * Two pages of 300 × 300, and a text field `name` (7) whose list of widgets
 * is an object of its own (`/Kids 8 0 R`), holding one widget (9) on page 3.
 */
const LISTED_KIDS_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [7 0 R] >> >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> /Annots [9 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> >>',
  '<< /Length 0 >>\nstream\n\nendstream',
  '<< /Length 0 >>\nstream\n\nendstream',
  '<< /FT /Tx /T (name) /V (Ann) /Kids 8 0 R >>',
  '[9 0 R]',
  '<< /Type /Annot /Subtype /Widget /Parent 7 0 R /Rect [40 240 140 260] /P 3 0 R /F 4 >>',
]);

/** Two pages of 300 × 300; page 3 holds two fields stored as one object with their widget: `name` (5) and `other` (6). */
const TWO_MERGED_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R 6 0 R] >> >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> /Annots [5 0 R 6 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> >>',
  '<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /Rect [40 240 140 260] /P 3 0 R /F 4 >>',
  '<< /Type /Annot /Subtype /Widget /FT /Tx /T (other) /Rect [40 200 140 220] /P 3 0 R /F 4 >>',
]);

/**
 * The last version a saved file holds of the array object `objectNumber`, by
 * the numbers it refers to, and those of them the file has no object for.
 * Read from the file's text: an array kept in a compressed object stream
 * fails the read instead of passing it.
 */
function savedArrayOf(
  bytes: Uint8Array,
  objectNumber: number,
): { refs: number[]; missing: number[] } {
  const text = new TextDecoder('latin1').decode(bytes);
  const present = new Set([...text.matchAll(/(\d+) 0 obj/g)].map((match) => Number(match[1])));
  const versions = [
    ...text.matchAll(new RegExp(`(?:^|\\s)${objectNumber} 0 obj\\s*\\[([^\\]]*)\\]`, 'g')),
  ];
  const last = versions[versions.length - 1];
  if (!last) throw new Error(`the saved file has no array object ${objectNumber} in its text`);
  const refs = [...last[1]!.matchAll(/(\d+) 0 R/g)].map((match) => Number(match[1]));
  return { refs, missing: refs.filter((ref) => !present.has(ref)) };
}

/**
 * The entries of the list of values (`/Opt`) in the last version a saved
 * file holds of the field dictionary `objectNumber`, each as written between
 * its brackets or parentheses; `null` when that dictionary has none.
 */
function savedValuesListOf(bytes: Uint8Array, objectNumber: number): string[] | null {
  const text = new TextDecoder('latin1').decode(bytes);
  const versions = [
    ...text.matchAll(new RegExp(`(?:^|\\s)${objectNumber} 0 obj([\\s\\S]*?)endobj`, 'g')),
  ];
  const last = versions[versions.length - 1];
  if (!last) throw new Error(`the saved file has no object ${objectNumber} in its text`);
  const list = /\/Opt\s*\[([^\]]*)\]/.exec(last[1]!);
  if (!list) return null;
  return [...list[1]!.matchAll(/\(((?:[^()\\]|\\.)*)\)|<([0-9A-Fa-f\s]*)>/g)].map(
    (entry) => entry[1] ?? entry[2]!,
  );
}

const FIRST = toPageRef(3);
const SECOND = toPageRef(4);
const TURNED = toPageRef(5);
const SMALL = toPageRef(6);

export interface FormRepeatConformanceOptions {
  label: string;
  /** Build a fresh engine for this suite. The suite tears it down at the end. */
  makeEngine: () => Promise<Engine> | Engine;
  /** Open `pdf`, fresh for each call, with write access. */
  open: (engine: Engine, pdf: Uint8Array) => Promise<DocumentHandle>;
}

/**
 * A field on more pages (`doc.forms.repeat`), on both engines. One call is
 * one op: a field with a value gets one more widget on each page, an image
 * field becomes a field on each, each copy stands where its page shows the
 * original and reads the same way, and all of it is one `forms.widgetAdded`
 * for the field (or a `forms.created` for each field made), one undo and one
 * redo. A call that is
 * refused writes nothing.
 */
export function runFormRepeatConformance(
  runner: ConformanceTestRunner,
  options: FormRepeatConformanceOptions,
): void {
  const { describe, test, beforeAll, afterAll, expect } = runner;

  describe(`form repeat conformance: ${options.label}`, () => {
    let engine: Engine;

    beforeAll(async () => {
      engine = await options.makeEngine();
    });

    afterAll(async () => {
      if (engine) await engine.destroy();
    });

    const withDocument = async (
      run: (doc: DocumentHandle) => Promise<void>,
      pdf: Uint8Array = REPEAT_PAGES_PDF,
    ): Promise<void> => {
      const doc = await options.open(engine, pdf.slice());
      try {
        await run(doc);
      } finally {
        await doc.close();
      }
    };

    const take = async (doc: DocumentHandle, count: number): Promise<number[]> => {
      await doc.objectNumbers.reserve(count);
      return Array.from({ length: count }, () => doc.objectNumbers.take()!);
    };
    const box = (x: number, y: number, width = 100, height = 20) => ({ x, y, width, height });
    /** The rows of a field's widgets, in the field's order. */
    const rowsOf = async (doc: DocumentHandle, field: FormField): Promise<WidgetAnnotation[]> => {
      const { widgets } = await doc.forms.list();
      const byKey = new Map(widgets.map((row) => [annotationKey(row.ref), row]));
      return field.widgets.map((widget) => byKey.get(annotationKey(widget.ref!))!);
    };
    const widgetAt = (page: PageRef, objectNumber: number): AnnotationRef => ({
      kind: 'objectNumber',
      page,
      objectNumber,
    });
    const namesOf = async (doc: DocumentHandle): Promise<string[]> =>
      (await doc.forms.list()).fields.map((field) => field.name);
    const listen = (doc: DocumentHandle): DocumentEvent[] => {
      const events: DocumentEvent[] = [];
      doc.events.subscribe((event) => events.push(event));
      return events;
    };

    test('a field with a value gets one more widget on every page, as one op, one event and one undo', async () => {
      await withDocument(async (doc) => {
        const { field } = await doc.forms.create({
          kind: 'text',
          name: 'reference',
          widgets: [{ page: FIRST, rect: box(40, 60), color: '#1d4ed8' }],
        });
        await doc.forms.setValue(field.ref, { value: 'REF-7' });
        const before = await doc.forms.list();
        const numbers = await take(doc, 3);
        const events = listen(doc);

        const result = await doc.forms.repeat(field.ref, {
          pages: 'all',
          objectNumbers: numbers,
          opId: 'repeat-1',
        });

        expect(result.as).toBe('boxes');
        expect(result.meta).toMatchObject({ opId: 'repeat-1', undoable: true });
        expect(result.dropped).toEqual([]);
        // The field as it is now, and only the new widgets' rows.
        const after = await doc.forms.get(field.ref);
        expect(result.fields).toEqual([after]);
        expect(after.kind === 'text' && after.value).toBe('REF-7');
        expect(after.widgets.map((widget) => widget.page)).toEqual([FIRST, SECOND, TURNED, SMALL]);
        const rows = await rowsOf(doc, after);
        expect(result.widgets).toEqual(rows.slice(1));
        expect(rows.slice(1).map((row) => row.ref)).toEqual([
          widgetAt(SECOND, numbers[0]!),
          widgetAt(TURNED, numbers[1]!),
          widgetAt(SMALL, numbers[2]!),
        ]);
        expect(rows[1]).toMatchObject({ rect: box(40, 60), color: '#1d4ed8' });
        // On the page shown turned 90: where the reader sees the first one, read upright.
        expect(rows[2]).toMatchObject({
          rect: { x: 60, y: 160, width: 20, height: 100 },
          rotation: 270,
          color: '#1d4ed8',
        });
        expect(rows[3]).toMatchObject({ rect: box(40, 60) });

        // One event for the field, with the new rows.
        expect(events.map((event) => event.type)).toEqual(['forms.widgetAdded']);
        const [event] = events;
        expect(event).toMatchObject({ field: after, widgets: rows.slice(1) });
        expect(event && 'origin' in event && event.origin.transaction).toEqual({
          id: 'repeat-1',
          index: 0,
          count: 1,
        });

        // One undo takes every copy away, and says so in one event that names them.
        events.length = 0;
        const undo = await doc.apply({ undoOf: 'repeat-1' });
        expect(await doc.forms.list()).toEqual(before);
        expect(undo.items).toHaveLength(1);
        expect(undo.items[0]).toMatchObject({
          type: 'forms.repeat',
          as: 'boxes',
          undone: true,
          widgets: [],
        });
        expect(events.map((each) => each.type)).toEqual(['forms.widgetRemoved']);
        expect(
          events[0] && 'meta' in events[0] && 'changedWidgets' in events[0].meta
            ? events[0].meta.changedWidgets.map((widget) => widget.objectNumber)
            : null,
        ).toEqual(numbers);

        // A redo brings them back, under the same numbers, and says they were added.
        events.length = 0;
        const redo = await doc.apply({ undoOf: undo.meta.opId });
        expect(redo.items[0]).toMatchObject({ type: 'forms.repeat', widgets: rows.slice(1) });
        expect('undone' in redo.items[0]!).toBe(false);
        expect(events.map((each) => each.type)).toEqual(['forms.widgetAdded']);
        expect(await rowsOf(doc, await doc.forms.get(field.ref))).toEqual(rows);

        // Every page shows it now: repeating again changes nothing.
        events.length = 0;
        const again = await doc.forms.repeat(field.ref, { pages: 'all' });
        expect(again).toMatchObject({ as: 'boxes', fields: [], widgets: [] });
        expect(events).toHaveLength(0);
        expect((await doc.forms.get(field.ref)).widgets).toHaveLength(4);
      });
    });

    test('an image field becomes a field on each page, moved where its page is shown turned', async () => {
      await withDocument(async (doc) => {
        const { field } = await doc.forms.create({
          kind: 'pushbutton',
          name: 'initials',
          takesImage: true,
          required: true,
          purpose: 'initials',
          placeholder: 'Initial here',
          widgets: [{ page: FIRST, rect: box(220, 260, 60, 30) }],
        });
        const before = await doc.forms.list();
        const numbers = await take(doc, 4);
        const events = listen(doc);

        const result = await doc.forms.repeat(field.ref, {
          pages: [FIRST, SECOND, TURNED],
          objectNumbers: numbers,
        });

        // Left to itself, a mark is made on each page: fields. The field's own page gets none.
        expect(result.as).toBe('fields');
        expect(await namesOf(doc)).toEqual(['initials', 'initials_2', 'initials_3']);
        const { fields } = await doc.forms.list();
        expect(result.fields).toEqual(fields.slice(1));
        for (const copy of fields.slice(1)) {
          expect(copy).toMatchObject({
            kind: 'pushbutton',
            takesImage: true,
            hasImage: false,
            required: true,
            purpose: 'initials',
            placeholder: 'Initial here',
          });
          expect(copy.widgets).toHaveLength(1);
        }
        expect(fields[1]!.ref).toEqual({ kind: 'objectNumber', objectNumber: numbers[0]! });
        expect(fields[2]!.ref).toEqual({ kind: 'objectNumber', objectNumber: numbers[2]! });
        const second = (await rowsOf(doc, fields[1]!))[0]!;
        const turned = (await rowsOf(doc, fields[2]!))[0]!;
        expect(second).toMatchObject({
          ref: widgetAt(SECOND, numbers[1]!),
          rect: box(220, 260, 60, 30),
        });
        expect(turned).toMatchObject({
          ref: widgetAt(TURNED, numbers[3]!),
          rect: { x: 260, y: 20, width: 30, height: 60 },
          rotation: 270,
        });
        expect(result.widgets).toEqual([second, turned]);

        // One `forms.created` for each field, as a copy fires, in one transaction.
        expect(events.map((event) => event.type)).toEqual(['forms.created', 'forms.created']);
        events.forEach((event, index) => {
          expect('origin' in event && event.origin.transaction).toEqual({
            id: result.meta.opId,
            index,
            count: 2,
          });
        });

        // One undo takes both fields away, as one step: its one item names the fields that
        // went, and each has its `forms.deleted`.
        events.length = 0;
        const undo = await doc.apply({ undoOf: result.meta.opId });
        expect(await doc.forms.list()).toEqual(before);
        expect(undo.items).toHaveLength(1);
        expect(undo.items[0]).toMatchObject({
          type: 'forms.repeat',
          as: 'fields',
          undone: true,
          fields: fields.slice(1),
          widgets: [],
        });
        expect(events.map((event) => event.type)).toEqual(['forms.deleted', 'forms.deleted']);
        expect(events.map((event) => 'deleted' in event && event.deleted)).toEqual([
          fields[1]!.ref,
          fields[2]!.ref,
        ]);

        // A redo brings back the same fields, under the same numbers.
        events.length = 0;
        const redo = await doc.apply({ undoOf: undo.meta.opId });
        expect(redo.items).toHaveLength(1);
        expect((await doc.forms.list()).fields).toEqual(fields);
        expect(events.map((event) => event.type)).toEqual(['forms.created', 'forms.created']);
        await doc.apply({ undoOf: redo.meta.opId });
        expect(await doc.forms.list()).toEqual(before);
      });
    });

    test('`as` says what a page gets, whatever the field holds', async () => {
      await withDocument(async (doc) => {
        const { field: reference } = await doc.forms.create({
          kind: 'text',
          name: 'reference',
          widgets: [{ page: FIRST, rect: box(40, 60) }],
        });
        await doc.forms.setValue(reference.ref, { value: 'REF-7' });
        const asFields = await doc.forms.repeat(reference.ref, { pages: [SECOND], as: 'fields' });
        expect(asFields.as).toBe('fields');
        // A new field has its original's settings, and no value.
        expect(asFields.fields).toHaveLength(1);
        expect(asFields.fields[0]).toMatchObject({ kind: 'text', name: 'reference_2', value: '' });
        expect((await doc.forms.get(reference.ref)).widgets).toHaveLength(1);

        const { field: initials } = await doc.forms.create({
          kind: 'pushbutton',
          name: 'initials',
          takesImage: true,
          widgets: [{ page: FIRST, rect: box(220, 260, 60, 30) }],
        });
        const asBoxes = await doc.forms.repeat(initials.ref, { pages: [SECOND], as: 'boxes' });
        expect(asBoxes.as).toBe('boxes');
        // One image field in two places: the new place takes the picture too.
        expect(asBoxes.fields[0]).toMatchObject({ name: 'initials', takesImage: true });
        expect(asBoxes.fields[0]!.widgets.map((widget) => widget.page)).toEqual([FIRST, SECOND]);
        expect(await namesOf(doc)).toEqual(['reference', 'reference_2', 'initials']);
      });
    });

    test('what is repeated is what the first page shows, kept on a smaller page', async () => {
      await withDocument(async (doc) => {
        // A header and a footer on the first page, and a third widget on the second.
        const { field } = await doc.forms.create({
          kind: 'text',
          name: 'reference',
          widgets: [
            { page: FIRST, rect: box(40, 20) },
            { page: FIRST, rect: box(190, 270) },
            { page: SECOND, rect: box(10, 10) },
          ],
        });
        // A create writes no flags: the footer is hidden after.
        await doc.forms.updateWidget(field.widgets[1]!.ref!, { hidden: true });
        const result = await doc.forms.repeat(field.ref, { pages: 'all' });

        // The second page shows the field already: only the other two get it.
        const after = await doc.forms.get(field.ref);
        expect(after.widgets.map((widget) => widget.page)).toEqual([
          FIRST,
          FIRST,
          SECOND,
          TURNED,
          TURNED,
          SMALL,
          SMALL,
        ]);
        expect(result.widgets).toHaveLength(4);
        const rows = await rowsOf(doc, after);
        // On the smaller page the footer would stand past the edge: it is moved in.
        expect(rows[5]).toMatchObject({ rect: box(40, 20), hidden: false });
        expect(rows[6]).toMatchObject({ rect: box(100, 130), hidden: true });
      });
    });

    test('a checkbox and a radio group show one value on every page', async () => {
      await withDocument(async (doc) => {
        const { field: agree } = await doc.forms.create({
          kind: 'checkbox',
          name: 'agree',
          widgets: [{ page: FIRST, rect: box(40, 20, 16, 16) }],
        });
        await doc.forms.setValue(agree.ref, { checked: true });
        await doc.forms.repeat(agree.ref, { pages: [SECOND, SMALL] });
        const checked = await doc.forms.get(agree.ref);
        expect(checked.widgets.map((widget) => 'checked' in widget && widget.checked)).toEqual([
          true,
          true,
          true,
        ]);

        const { field } = await doc.forms.create({
          kind: 'radio',
          name: 'plan',
          widgets: [
            { page: FIRST, rect: box(40, 60, 16, 16), exportValue: 'monthly' },
            { page: FIRST, rect: box(40, 90, 16, 16), exportValue: 'yearly' },
          ],
        });
        const before = await doc.forms.list();
        const result = await doc.forms.repeat(field.ref, { pages: [SECOND] });
        // The group is told to switch the buttons of one value together, in the same op.
        expect(result.fields[0]).toMatchObject({ kind: 'radio', radiosInUnison: true });

        // One undo takes the buttons away and puts the group back as it was.
        const undo = await doc.apply({ undoOf: result.meta.opId });
        expect(await doc.forms.list()).toEqual(before);
        await doc.apply({ undoOf: undo.meta.opId });

        await doc.forms.setValue(field.ref, { value: 'yearly' });
        const chosen = await doc.forms.get(field.ref);
        expect(chosen).toMatchObject({ kind: 'radio', radiosInUnison: true, value: 'yearly' });
        expect(
          chosen.widgets.map((widget) => ('checked' in widget ? widget.checked : null)),
        ).toEqual([false, true, false, true]);
      });
    });

    test('one undo takes the widgets off every page, however the file keeps a page’s annotations', async () => {
      await withDocument(async (doc) => {
        const { field } = await doc.forms.create({
          kind: 'text',
          name: 'reference',
          widgets: [{ page: FIRST, rect: box(40, 60) }],
        });
        const linksOf = async (): Promise<number[]> =>
          Promise.all(
            [SECOND, TURNED].map(
              async (page) => (await doc.page(page).annotations.list()).annotations.length,
            ),
          );
        const before = await doc.forms.list();
        expect(await linksOf()).toEqual([1, 1]);

        const result = await doc.forms.repeat(field.ref, { pages: 'all' });
        expect(result.widgets.map((row) => row.page)).toEqual([SECOND, TURNED]);
        const repeated = await doc.forms.list();

        // The widgets leave both pages, and each page's link stays.
        const undo = await doc.apply({ undoOf: result.meta.opId });
        expect(await doc.forms.list()).toEqual(before);
        expect(await linksOf()).toEqual([1, 1]);
        // A redo puts them back as they were, and the undo of that takes them away again.
        const redo = await doc.apply({ undoOf: undo.meta.opId });
        expect(await doc.forms.list()).toEqual(repeated);
        await doc.apply({ undoOf: redo.meta.opId });
        expect(await doc.forms.list()).toEqual(before);
        expect(await linksOf()).toEqual([1, 1]);
      }, LINKED_PAGES_PDF);
    });

    test('a field stored as one object with its widget is split, and one undo puts it back on its page', async () => {
      for (const via of ['repeat', 'addWidget'] as const) {
        await withDocument(async (doc) => {
          const field = { kind: 'fqn', name: 'name' } as const;
          const before = await doc.forms.list();
          const opId =
            via === 'repeat'
              ? (await doc.forms.repeat(field, { pages: [SECOND] })).meta.opId
              : (
                  await doc.apply({
                    ops: [
                      {
                        type: 'forms.addWidget',
                        field,
                        placement: { page: SECOND, rect: box(40, 40) },
                      },
                    ],
                  })
                ).meta.opId;
          const grown = await doc.forms.list();
          // The field's own widget has a number of its own now, on its page.
          expect(grown.fields[0]!.widgets).toHaveLength(2);
          expect(grown.fields[0]!.widgets.some((widget) => widget.objectNumber === 6)).toBe(false);
          expect(grown.fields[0]).toMatchObject({ value: 'Ann' });

          // The page keeps its annotations in a list of its own: the undo puts the field back
          // in its widget's place there, and the redo splits it again.
          const undo = await doc.apply({ undoOf: opId });
          expect(await doc.forms.list()).toEqual(before);
          const redo = await doc.apply({ undoOf: undo.meta.opId });
          expect(await doc.forms.list()).toEqual(grown);
          await doc.apply({ undoOf: redo.meta.opId });
          expect(await doc.forms.list()).toEqual(before);
        }, MERGED_FIELD_PDF);
      }
    });

    test("an undo takes the new widgets out of the field's own list, wherever the file keeps it", async () => {
      for (const via of ['repeat', 'addWidget'] as const) {
        await withDocument(async (doc) => {
          const field = { kind: 'fqn', name: 'name' } as const;
          const before = await doc.forms.list();
          let grown = before;
          // Three rounds of add and undo, then a redo: the saved list never names a widget the
          // file doesn't have.
          for (let round = 0; round < 3; round++) {
            const opId =
              via === 'repeat'
                ? (await doc.forms.repeat(field, { pages: [SECOND] })).meta.opId
                : (
                    await doc.apply({
                      ops: [
                        {
                          type: 'forms.addWidget',
                          field,
                          placement: { page: SECOND, rect: box(40, 40) },
                        },
                      ],
                    })
                  ).meta.opId;
            grown = await doc.forms.list();
            const undo = await doc.apply({ undoOf: opId });
            expect(await doc.forms.list()).toEqual(before);
            expect(savedArrayOf(await doc.download(), 8)).toEqual({ refs: [9], missing: [] });
            if (round < 2) continue;
            const redo = await doc.apply({ undoOf: undo.meta.opId });
            expect(await doc.forms.list()).toEqual(grown);
            const added = grown.fields[0]!.widgets[1]!.objectNumber;
            expect(savedArrayOf(await doc.download(), 8)).toEqual({
              refs: [9, added],
              missing: [],
            });
            await doc.apply({ undoOf: redo.meta.opId });
            expect(await doc.forms.list()).toEqual(before);
          }
        }, LISTED_KIDS_PDF);
      }
    });

    test('an undo leaves a field whose own list of widgets changed since', async () => {
      await withDocument(async (doc) => {
        const field = { kind: 'fqn', name: 'name' } as const;
        const result = await doc.forms.repeat(field, { pages: [SECOND] });
        const added = result.widgets[0]!.ref;
        // The field's first widget is deleted since: only the field's list of widgets, an object
        // of its own here, shows it.
        await doc.forms.deleteWidget({ kind: 'objectNumber', page: FIRST, objectNumber: 9 });
        const kept = await doc.forms.list();
        const undo = await doc.apply({ undoOf: result.meta.opId });
        expect(undo.items.map((item) => item.type)).toEqual(['skipped']);
        expect(await doc.forms.list()).toEqual(kept);
        expect((await doc.forms.get(field)).widgets.map((widget) => widget.ref)).toEqual([added]);
      }, LISTED_KIDS_PDF);
    });

    test('an undo puts a split field back where its widget stands now', async () => {
      await withDocument(async (doc) => {
        const field = { kind: 'fqn', name: 'name' } as const;
        const onFirst = async (): Promise<number[]> =>
          (await doc.forms.list()).widgets
            .filter((row) => row.page.objectNumber === FIRST.objectNumber)
            .map((row) => (row.ref.kind === 'objectNumber' ? row.ref.objectNumber : -1));
        expect(await onFirst()).toEqual([5, 6]);
        const result = await doc.forms.repeat(field, { pages: [SECOND] });
        const split = (await doc.forms.get(field)).widgets.find(
          (widget) => widget.page?.objectNumber === FIRST.objectNumber,
        )!;
        // Moved behind the other field after the repeat: the undo keeps that order.
        await doc.forms.reorderWidgets([split.ref!], 'end');
        expect(await onFirst()).toEqual([6, split.objectNumber]);
        const undo = await doc.apply({ undoOf: result.meta.opId });
        expect(await onFirst()).toEqual([6, 5]);
        // Moved back in front again: the redo splits it where it stands then.
        await doc.forms.reorderWidgets(
          [{ kind: 'objectNumber', page: FIRST, objectNumber: 5 }],
          'start',
        );
        await doc.apply({ undoOf: undo.meta.opId });
        expect(await onFirst()).toEqual([split.objectNumber, 6]);
      }, TWO_MERGED_PDF);
    });

    test('a group whose values a list names repeats with its values', async () => {
      await withDocument(async (doc) => {
        const field = { kind: 'fqn', name: 'choice' } as const;
        /** Each button's value, on-state, whether it is on, and its page. */
        const buttons = async () =>
          (await doc.forms.get(field)).widgets.map((widget) => ({
            value: 'exportValue' in widget ? widget.exportValue : null,
            onState: 'onState' in widget ? widget.onState : null,
            checked: 'checked' in widget ? widget.checked : null,
            page: widget.page?.objectNumber ?? null,
          }));
        const before = await doc.forms.list();
        const opIds: string[] = [];
        expect(await buttons()).toEqual([
          { value: 'pick-a', onState: '0', checked: false, page: 3 },
          { value: 'pick-b', onState: '1', checked: false, page: 3 },
        ]);

        // As boxes each copy has its source's value and on-state, and the group switches in
        // unison: every button of a value goes on together.
        const repeated = await doc.forms.repeat(field, { pages: [SECOND] });
        opIds.push(repeated.meta.opId);
        expect(await doc.forms.get(field)).toMatchObject({ radiosInUnison: true });
        expect(await buttons()).toEqual([
          { value: 'pick-a', onState: '0', checked: false, page: 3 },
          { value: 'pick-b', onState: '1', checked: false, page: 3 },
          { value: 'pick-a', onState: '0', checked: false, page: 4 },
          { value: 'pick-b', onState: '1', checked: false, page: 4 },
        ]);
        opIds.push((await doc.forms.setValue(field, { value: 'pick-b' })).meta.opId);
        expect((await buttons()).map((button) => button.checked)).toEqual([
          false,
          true,
          false,
          true,
        ]);
        opIds.push((await doc.forms.setValue(field, { value: 'pick-a' })).meta.opId);
        expect((await buttons()).map((button) => button.checked)).toEqual([
          true,
          false,
          true,
          false,
        ]);

        // One by one: a value the group has takes that value's on-state, a new one the lowest
        // number free.
        const added = await doc.forms.addWidget(field, {
          page: SECOND,
          rect: box(40, 40, 16, 16),
          exportValue: 'pick-c',
        });
        opIds.push(added.meta.opId);
        const again = await doc.forms.addWidget(field, {
          page: SECOND,
          rect: box(80, 40, 16, 16),
          exportValue: 'pick-b',
        });
        opIds.push(again.meta.opId);
        expect((await buttons()).slice(4)).toEqual([
          { value: 'pick-c', onState: '2', checked: false, page: 4 },
          { value: 'pick-b', onState: '1', checked: false, page: 4 },
        ]);

        // A button that leaves takes its value with it: the ones after it keep theirs.
        opIds.push((await doc.forms.deleteWidget(repeated.widgets[0]!.ref)).meta.opId);
        expect((await buttons()).map((button) => button.value)).toEqual([
          'pick-a',
          'pick-b',
          'pick-b',
          'pick-c',
          'pick-b',
        ]);
        opIds.push((await doc.forms.setValue(field, { value: 'pick-c' })).meta.opId);
        const picked = await doc.forms.get(field);
        expect(picked.widgets.map((widget) => 'checked' in widget && widget.checked)).toEqual([
          false,
          false,
          false,
          true,
          false,
        ]);
        expect(picked.widgets[3]!.objectNumber).toBe(added.field.widgets[4]!.objectNumber);

        // Each change undone, last first, the group is as it was.
        for (const opId of opIds.reverse()) await doc.apply({ undoOf: opId });
        expect(await doc.forms.list()).toEqual(before);

        // As fields each page gets a group of its own, with the values the source shows.
        const { fields } = await doc.forms.repeat(field, { pages: [SECOND], as: 'fields' });
        await doc.forms.setValue(fields[0]!.ref, { value: 'pick-b' });
        const copy = await doc.forms.get(fields[0]!.ref);
        expect(
          copy.widgets.map((widget) => ({
            value: 'exportValue' in widget ? widget.exportValue : null,
            checked: 'checked' in widget ? widget.checked : null,
          })),
        ).toEqual([
          { value: 'pick-a', checked: false },
          { value: 'pick-b', checked: true },
        ]);
      }, LISTED_RADIO_PDF);
    });

    test('a group whose values a list names undoes and redoes with its values', async () => {
      await withDocument(async (doc) => {
        const field = { kind: 'fqn', name: 'choice' } as const;
        const values = async () =>
          (await doc.forms.get(field)).widgets.map((widget) =>
            'exportValue' in widget ? `${widget.exportValue}/${widget.onState}` : null,
          );
        const listOf = async () => savedValuesListOf(await doc.download(), 5);
        const before = await doc.forms.list();
        expect(before.fields[0]).toMatchObject({ kind: 'radio', hasValuesList: true });
        expect(await listOf()).toEqual(['pick-a', 'pick-b']);

        // A repeat: its undo takes the copies' entries back out of the list, its redo puts them back.
        const repeated = await doc.forms.repeat(field, { pages: [SECOND] });
        const grown = await doc.forms.list();
        const fourList = ['pick-a', 'pick-b', 'pick-a', 'pick-b'];
        expect(await listOf()).toEqual(fourList);
        const undo = await doc.apply({ undoOf: repeated.meta.opId });
        expect(await doc.forms.list()).toEqual(before);
        expect(await listOf()).toEqual(['pick-a', 'pick-b']);
        await doc.apply({ undoOf: undo.meta.opId });
        expect(await doc.forms.list()).toEqual(grown);
        expect(await listOf()).toEqual(fourList);
        expect(await values()).toEqual(['pick-a/0', 'pick-b/1', 'pick-a/0', 'pick-b/1']);

        // One more button of a new value: the same, through addWidget's own undo and redo.
        const added = await doc.forms.addWidget(field, {
          page: SECOND,
          rect: box(80, 40, 16, 16),
          exportValue: 'pick-c',
        });
        const withC = await doc.forms.list();
        expect(await listOf()).toEqual([...fourList, 'pick-c']);
        const undoC = await doc.apply({ undoOf: added.meta.opId });
        expect(await doc.forms.list()).toEqual(grown);
        expect(await listOf()).toEqual(fourList);
        await doc.apply({ undoOf: undoC.meta.opId });
        expect(await doc.forms.list()).toEqual(withC);
        expect(await listOf()).toEqual([...fourList, 'pick-c']);
        expect((await values()).at(-1)).toBe('pick-c/2');
      }, LISTED_RADIO_PDF);
    });

    test('a group whose list repeats its on-state names still names its values in a list', async () => {
      await withDocument(async (doc) => {
        const field = { kind: 'fqn', name: 'choice' } as const;
        // `/Opt [(0) (1)]` over the on-states 0 and 1: the values read as the names do.
        const before = await doc.forms.get(field);
        expect(before).toMatchObject({ hasValuesList: true });
        expect(
          before.widgets.map((widget) => 'exportValue' in widget && widget.exportValue),
        ).toEqual(['0', '1']);

        await doc.forms.repeat(field, { pages: [SECOND] });
        // A new value takes the lowest number no button has, and its entry in the list.
        await doc.forms.addWidget(field, {
          page: SECOND,
          rect: box(80, 40, 16, 16),
          exportValue: 'pick-c',
        });
        const after = await doc.forms.get(field);
        expect(
          after.widgets.map((widget) =>
            'exportValue' in widget ? `${widget.exportValue}/${widget.onState}` : null,
          ),
        ).toEqual(['0/0', '1/1', '0/0', '1/1', 'pick-c/2']);
        expect(savedValuesListOf(await doc.download(), 5)).toEqual(['0', '1', '0', '1', 'pick-c']);

        // A group the engine makes names its values by its on-states.
        const { field: made } = await doc.forms.create({
          kind: 'radio',
          name: 'size',
          widgets: [{ page: FIRST, rect: box(100, 100, 16, 16), exportValue: 'S' }],
        });
        expect(made).toMatchObject({ hasValuesList: false });
      }, listedRadioPdf('(0) (1)'));
    });

    test('a checkbox and a group of one button whose list names Yes get an entry per widget', async () => {
      for (const via of ['repeat', 'addWidget'] as const) {
        await withDocument(async (doc) => {
          for (const [name, objectNumber] of [
            ['agree', 5],
            ['plan', 6],
          ] as const) {
            const field = { kind: 'fqn', name } as const;
            expect(await doc.forms.get(field)).toMatchObject({ hasValuesList: true });
            if (via === 'repeat') await doc.forms.repeat(field, { pages: [SECOND] });
            else {
              await doc.forms.addWidget(field, {
                page: SECOND,
                rect: box(40, 40, 16, 16),
                exportValue: 'Yes',
              });
            }
            const after = await doc.forms.get(field);
            expect(
              after.widgets.map((widget) =>
                'exportValue' in widget ? `${widget.exportValue}/${widget.onState}` : null,
              ),
            ).toEqual(['Yes/Yes', 'Yes/Yes']);
            // Two widgets, two entries: the list doesn't stop short of the new one.
            expect(savedValuesListOf(await doc.download(), objectNumber)).toEqual(['Yes', 'Yes']);
          }
        }, LISTED_YES_PDF);
      }
    });

    test('an undo leaves what someone changed since', async () => {
      await withDocument(async (doc) => {
        const { field } = await doc.forms.create({
          kind: 'text',
          name: 'reference',
          widgets: [{ page: FIRST, rect: box(40, 60) }],
        });
        // As boxes: one new widget moved since, and the whole repeat stays.
        const boxes = await doc.forms.repeat(field.ref, { pages: [SECOND, TURNED] });
        await doc.forms.updateWidget(boxes.widgets[0]!.ref, { rect: box(150, 150) });
        const kept = await doc.forms.list();
        const undo = await doc.apply({ undoOf: boxes.meta.opId });
        expect(undo.items.map((item) => item.type)).toEqual(['skipped']);
        expect(await doc.forms.list()).toEqual(kept);

        // As fields: the field whose widget moved stays, the other goes.
        const { field: initials } = await doc.forms.create({
          kind: 'pushbutton',
          name: 'initials',
          takesImage: true,
          widgets: [{ page: FIRST, rect: box(220, 260, 60, 30) }],
        });
        const made = await doc.forms.repeat(initials.ref, { pages: [SECOND, SMALL] });
        await doc.forms.updateWidget(made.widgets[0]!.ref, { rect: box(10, 10, 60, 30) });
        await doc.apply({ undoOf: made.meta.opId });
        expect(await namesOf(doc)).toEqual(['reference', 'initials', 'initials_2']);

        // So does a create's undo when its widget moved.
        const created = await doc.apply({
          ops: [
            {
              type: 'forms.create',
              draft: { kind: 'text', name: 'note', widgets: [{ page: FIRST, rect: box(40, 120) }] },
            },
          ],
        });
        const note = await doc.forms.get({ kind: 'fqn', name: 'note' });
        await doc.forms.updateWidget(note.widgets[0]!.ref!, { rect: box(40, 160) });
        await doc.apply({ undoOf: created.meta.opId });
        expect(await namesOf(doc)).toContain('note');
      });
    });

    test('a redo leaves out a field whose name another field now sits under', async () => {
      await withDocument(async (doc) => {
        const { field } = await doc.forms.create({
          kind: 'text',
          name: 'customer',
          widgets: [{ page: FIRST, rect: box(40, 60) }],
        });
        const result = await doc.forms.repeat(field.ref, { pages: [SECOND], as: 'fields' });
        const undo = await doc.apply({ undoOf: result.meta.opId });
        await doc.forms.create({
          kind: 'text',
          name: 'customer_2.address',
          widgets: [{ page: SECOND, rect: box(40, 120) }],
        });
        const redo = await doc.apply({ undoOf: undo.meta.opId });
        expect(redo.items.map((item) => item.type)).toEqual(['skipped']);
        expect(await namesOf(doc)).toEqual(['customer', 'customer_2.address']);
      });
    });

    test('a call that is refused writes nothing', async () => {
      await withDocument(async (doc) => {
        const { field } = await doc.forms.create({
          kind: 'text',
          name: 'reference',
          widgets: [{ page: FIRST, rect: box(40, 60) }],
        });
        const { field: signature } = await doc.forms.create({
          kind: 'signature',
          name: 'sign-here',
          widgets: [{ page: FIRST, rect: box(40, 200, 120, 40) }],
        });
        const before = await doc.forms.list();
        const events = listen(doc);

        // A signer signs once.
        await expect(doc.forms.repeat(signature.ref, { pages: 'all' })).rejects.toMatchObject({
          code: 'InvalidArg',
        });
        // No such page, though the one before it is there.
        await expect(
          doc.forms.repeat(field.ref, { pages: [SECOND, toPageRef(4000)] }),
        ).rejects.toMatchObject({ code: 'NotFound' });
        // No such field.
        await expect(
          doc.forms.repeat({ kind: 'fqn', name: 'nobody' }, { pages: 'all' }),
        ).rejects.toMatchObject({ code: 'NotFound' });
        // Numbers for another count of copies.
        await expect(
          doc.forms.repeat(field.ref, { pages: 'all', objectNumbers: await take(doc, 2) }),
        ).rejects.toMatchObject({ code: 'InvalidArg' });

        expect(await doc.forms.list()).toEqual(before);
        expect(events).toHaveLength(0);
      });
    });
  });
}
