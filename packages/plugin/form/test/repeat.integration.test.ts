/**
 * Repeat for form fields, on a real engine with the annotation plugin and the history: a
 * field shown at the same place on more pages, as one change and one step to undo. A value
 * gets one more widget of the same field on each page, a mark (an image field) a new field on
 * each, and `as` says otherwise. A place is measured as its page is shown, so the fixture has
 * a page turned a quarter, a smaller one and a larger one.
 */
import { createKernel, type DocumentHandle, type Engine } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import { CHANGE_FIXTURE_PDF } from '@embedpdf/engine-core/conformance';
import {
  EngineError,
  EngineErrorCode,
  type FormFieldRef,
  type PageRef,
  type PushButtonField,
  type RadioField,
  type ToggleFieldWidget,
} from '@embedpdf/engine-core/runtime';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import { historyPlugin, HistoryToken } from '@embedpdf/plugin-history';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { renderPlugin } from '@embedpdf/plugin-render';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { FormFieldCreatedEvent, FormFieldUpdatedEvent } from '../src/contract';
import { formPlugin } from '../src/form.plugin';
import { FormToken } from '../src/host-contract';
import { gated, type HeldChange } from './helpers/fill-form';

let engine: Engine;
/** The change fixture with four more pages; see `PAGES`. */
let bytes: Uint8Array;
beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  const doc = await engine.open(
    { kind: 'bytes', id: 'repeat-author', bytes: CHANGE_FIXTURE_PDF.slice() },
    { scope: ['*'] },
  );
  const { insertedPages } = await doc.pages.insertBlank({ size: { width: 300, height: 300 } });
  await doc.pages.rotate([insertedPages[0]!], 90);
  await doc.pages.insertBlank({ size: { width: 200, height: 150 } });
  await doc.pages.insertBlank({ size: { width: 500, height: 700 } });
  const half = await doc.pages.insertBlank({ size: { width: 300, height: 300 } });
  await doc.pages.rotate([half.insertedPages[0]!], 180);
  bytes = await doc.download();
  await doc.close();
});
afterAll(async () => {
  await engine.destroy();
});

/**
 * The fixture's pages, by index: two of 300 x 300 (the first holds the merged text field
 * `name`), one of that size shown turned 90, one of 200 x 150, one of 500 x 700, and one of
 * 300 x 300 shown turned 180.
 */
const PAGES = { first: 0, second: 1, quarter: 2, small: 3, large: 4, half: 5 } as const;
const PAGE_COUNT = 6;

const named = (name: string): FormFieldRef => ({ kind: 'fqn', name });
const box = (x: number, y: number, width = 100, height = 20) => ({ x, y, width, height });

async function boot(scope?: readonly string[]) {
  const held: HeldChange[] = [];
  let holding = false;
  let inner: DocumentHandle | null = null;
  const kernel = createKernel({
    engine: gated(
      engine,
      held,
      (doc) => (inner = doc),
      () => holding,
    ),
    plugins: [
      interactionPlugin(),
      renderPlugin(),
      annotationPlugin(),
      formPlugin(),
      historyPlugin(),
    ],
  });
  await kernel.documents.open(
    { kind: 'bytes', id: `repeat-${Math.random()}`, bytes: bytes.slice() },
    scope ? ({ scope } as never) : undefined,
  );
  const form = kernel.capability(FormToken);
  const history = kernel.capability(HistoryToken);
  await form.refresh();
  const doc = inner as DocumentHandle | null;
  if (!doc) throw new Error('the document did not open');
  const pages = kernel.documents.listPages().map((page) => page.ref);
  if (pages.length !== PAGE_COUNT) throw new Error(`the fixture has ${pages.length} pages`);
  /** Undo or redo, and wait for the engine's answer. */
  const step = (direction: 'undo' | 'redo') =>
    new Promise<void>((done, fail) => {
      const offs = [
        history.onUndone(() => {
          offs.forEach((off) => off());
          done();
        }),
        history.onUndoFailed((event) => {
          offs.forEach((off) => off());
          fail(event.error);
        }),
      ];
      history[direction]();
    });
  return {
    kernel,
    form,
    history,
    doc,
    pages,
    page: (index: number): PageRef => pages[index]!,
    step,
    names: () => form.list().map((field) => field.name),
    /** Where a field's widgets stand: each one's page index, frame and turn, in its order. */
    places: (field: FormFieldRef) =>
      form.getWidgets(field).map((row) => ({
        page: pages.findIndex((page) => page.objectNumber === row.page.objectNumber),
        box: row.box ?? row.rect,
        rotation: row.rotation ?? 0,
      })),
    hold: () => {
      holding = true;
    },
    held,
    /** Let every held change go to the engine, in order, and stop holding. */
    release: async () => {
      holding = false;
      while (held.length > 0) {
        const write = held.shift()!;
        await doc.apply(write.change, write.options as never).then(write.resolve, write.reject);
      }
    },
    destroy: () => kernel.destroy(),
  };
}

/** Let what an async verb stages before its first wait on the engine be staged. */
const staged = async (): Promise<void> => {
  for (let tick = 0; tick < 8; tick += 1) await Promise.resolve();
};

/** A small PNG: one red pixel. */
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  ),
  (char) => char.charCodeAt(0),
);

describe('repeat: a value', () => {
  it('gives a text field one more widget on each page: one write, one field, one undo step', async () => {
    const booted = await boot();
    try {
      const { form, history } = booted;
      await form.create({
        kind: 'text',
        name: 'reference',
        widgets: [{ page: booted.page(PAGES.first), rect: box(40, 60), color: '#1d4ed8' }],
      });
      await form.setValue(named('reference'), { value: 'REF-7' });
      const before = booted.names();
      const updated: FormFieldUpdatedEvent[] = [];
      form.onFieldUpdated((event) => updated.push(event));

      booted.hold();
      const pending = form.repeat(named('reference'), {
        pages: [PAGES.first, PAGES.second, booted.page(PAGES.large), PAGES.second],
      });
      await staged();
      // One change holds all of it, as one op: the engine's `forms.repeat`, with the pages
      // as they were named.
      expect(booted.held).toHaveLength(1);
      expect(booted.held[0]!.change).toMatchObject({
        ops: [
          {
            type: 'forms.repeat',
            pages: [PAGES.first, PAGES.second, PAGES.large, PAGES.second].map(booted.page),
          },
        ],
      });
      // The copies show when the engine answers.
      expect(booted.places(named('reference'))).toHaveLength(1);
      await booted.release();

      const result = await pending;
      // The same field, on the two other pages, at the same place.
      expect(booted.names()).toEqual(before);
      const shown = booted.places(named('reference'));
      expect(shown).toEqual([
        { page: PAGES.first, box: box(40, 60), rotation: 0 },
        { page: PAGES.second, box: box(40, 60), rotation: 0 },
        { page: PAGES.large, box: box(40, 60), rotation: 0 },
      ]);
      expect(result.dropped).toEqual([]);
      expect(result.fields.map((field) => field.name)).toEqual(['reference']);
      expect(result.fields[0]!.widgets).toHaveLength(3);
      expect(result.widgets.map((row) => row.page)).toEqual([
        booted.page(PAGES.second),
        booted.page(PAGES.large),
      ]);
      expect(result.widgets.every((row) => row.color === '#1d4ed8')).toBe(true);
      // The one value is every page's.
      expect(form.get(named('reference'))).toMatchObject({ value: 'REF-7' });
      expect(history.getUndoLabel()).toMatchObject({ key: 'form.repeat' });
      // One event for the field, whatever the number of pages.
      expect(updated).toHaveLength(1);
      expect(updated[0]!.field.widgets).toHaveLength(3);
      expect(updated[0]!.origin.transaction).toMatchObject({ index: 0, count: 1 });

      await booted.step('undo');
      expect(booted.places(named('reference'))).toEqual([shown[0]]);
      await booted.step('redo');
      expect(booted.places(named('reference'))).toEqual(shown);
      await booted.step('undo');
      expect(booted.places(named('reference'))).toEqual([shown[0]]);
    } finally {
      await booted.destroy();
    }
  });

  it('reaches every page with `all`, and leaves a page the field shows on as it is', async () => {
    const booted = await boot();
    try {
      const { form, history } = booted;
      await form.create({
        kind: 'text',
        name: 'reference',
        widgets: [
          { page: booted.page(PAGES.second), rect: box(40, 60) },
          // Its own place on another page: left alone.
          { page: booted.page(PAGES.large), rect: box(300, 500) },
        ],
      });

      const result = await form.repeat(named('reference'), { pages: 'all' });
      expect(result.widgets).toHaveLength(PAGE_COUNT - 2);
      const places = booted.places(named('reference'));
      expect(places.map((place) => place.page)).toEqual([
        PAGES.second,
        PAGES.large,
        PAGES.first,
        PAGES.quarter,
        PAGES.small,
        PAGES.half,
      ]);
      expect(places[1]).toEqual({ page: PAGES.large, box: box(300, 500), rotation: 0 });
      expect(places[2]).toEqual({ page: PAGES.first, box: box(40, 60), rotation: 0 });

      // Again: every page shows it, so nothing changes and the history gets no step.
      await booted.step('undo');
      await booted.step('redo');
      await form.update(named('reference'), { required: true });
      expect(await form.repeat(named('reference'), { pages: 'all' })).toEqual({
        fields: [],
        widgets: [],
        dropped: [],
      });
      expect(history.getUndoLabel()).toMatchObject({ key: 'form.update' });
    } finally {
      await booted.destroy();
    }
  });

  it('repeats what the field shows on its first page: both widgets it has there', async () => {
    const booted = await boot();
    try {
      const { form } = booted;
      await form.create({
        kind: 'text',
        name: 'reference',
        widgets: [
          { page: booted.page(PAGES.first), rect: box(40, 20) },
          { page: booted.page(PAGES.first), rect: box(40, 260) },
        ],
      });
      await form.repeat(named('reference'), { pages: [PAGES.second] });
      expect(booted.places(named('reference'))).toEqual([
        { page: PAGES.first, box: box(40, 20), rotation: 0 },
        { page: PAGES.first, box: box(40, 260), rotation: 0 },
        { page: PAGES.second, box: box(40, 20), rotation: 0 },
        { page: PAGES.second, box: box(40, 260), rotation: 0 },
      ]);
    } finally {
      await booted.destroy();
    }
  });

  it('a checkbox’s widgets check together, and a dropdown keeps its options', async () => {
    const booted = await boot();
    try {
      const { form } = booted;
      await form.create({
        kind: 'checkbox',
        name: 'agree',
        widgets: [
          { page: booted.page(PAGES.first), rect: box(40, 60, 16, 16), exportValue: 'Agreed' },
        ],
      });
      await form.create({
        kind: 'combobox',
        name: 'country',
        options: [
          { label: 'Netherlands', value: 'NL' },
          { label: 'Belgium', value: 'BE' },
        ],
        widgets: [{ page: booted.page(PAGES.first), rect: box(40, 100) }],
      });
      const agree = await form.repeat(named('agree'), { pages: [PAGES.second, PAGES.large] });
      expect(
        agree.fields[0]!.widgets.map((widget) => (widget as ToggleFieldWidget).exportValue),
      ).toEqual(['Agreed', 'Agreed', 'Agreed']);
      await form.setValue(named('agree'), { checked: true });
      expect(
        form.get(named('agree'))!.widgets.map((widget) => (widget as ToggleFieldWidget).checked),
      ).toEqual([true, true, true]);

      const country = await form.repeat(named('country'), { pages: [PAGES.second] });
      expect(country.fields[0]).toMatchObject({ kind: 'combobox', name: 'country' });
      expect(country.fields[0]!.widgets).toHaveLength(2);
      await form.setValue(named('country'), { value: 'BE' });
      expect(form.get(named('country'))).toMatchObject({ value: 'BE' });

      // A list is a value too.
      await form.create({
        kind: 'listbox',
        name: 'sizes',
        options: [
          { label: 'Small', value: 'S' },
          { label: 'Large', value: 'L' },
        ],
        widgets: [{ page: booted.page(PAGES.first), rect: box(40, 140, 100, 40) }],
      });
      const sizes = await form.repeat(named('sizes'), { pages: [PAGES.large] });
      expect(sizes.fields.map((field) => field.name)).toEqual(['sizes']);
      expect(booted.places(named('sizes'))).toEqual([
        { page: PAGES.first, box: box(40, 140, 100, 40), rotation: 0 },
        { page: PAGES.large, box: box(40, 140, 100, 40), rotation: 0 },
      ]);
    } finally {
      await booted.destroy();
    }
  });

  it('a radio group’s buttons on other pages go on and off with the ones they repeat', async () => {
    const booted = await boot();
    try {
      const { form } = booted;
      await form.create({
        kind: 'radio',
        name: 'plan',
        widgets: [
          { page: booted.page(PAGES.first), rect: box(40, 60, 16, 16), exportValue: 'monthly' },
          { page: booted.page(PAGES.first), rect: box(40, 90, 16, 16), exportValue: 'yearly' },
        ],
      });
      expect((form.get(named('plan')) as RadioField).radiosInUnison).toBe(false);

      booted.hold();
      const pending = form.repeat(named('plan'), { pages: [PAGES.second] });
      await staged();
      await booted.release();
      const { fields, widgets } = await pending;
      // The group is told to in the same write: no second op, no second step to undo.
      expect((form.get(named('plan')) as RadioField).radiosInUnison).toBe(true);

      const plan = fields[0] as RadioField;
      expect(plan.radiosInUnison).toBe(true);
      expect(plan.widgets.map((widget) => widget.exportValue)).toEqual([
        'monthly',
        'yearly',
        'monthly',
        'yearly',
      ]);
      expect(widgets.map((row) => row.box ?? row.rect)).toEqual([
        box(40, 60, 16, 16),
        box(40, 90, 16, 16),
      ]);
      await form.setValue(named('plan'), { value: 'yearly' });
      expect(
        (form.get(named('plan')) as RadioField).widgets.map((widget) => widget.checked),
      ).toEqual([false, true, false, true]);

      // One step takes the buttons away, and the group is as it was.
      await booted.step('undo');
      await booted.step('undo');
      const undone = form.get(named('plan')) as RadioField;
      expect(undone.widgets).toHaveLength(2);
      expect(undone.radiosInUnison).toBe(false);
    } finally {
      await booted.destroy();
    }
  });

  it('splits a field that is its own widget, as `addWidget()` does', async () => {
    const booted = await boot();
    try {
      const { form } = booted;
      // The fixture's `name` is one object: field and widget.
      const before = form.get(named('name'))!;
      expect(before.widgets).toHaveLength(1);

      const { fields, widgets } = await form.repeat(named('name'), {
        pages: [PAGES.second, PAGES.large],
      });
      expect(fields[0]!.widgets).toHaveLength(3);
      // The widget the field was is a widget of its own now, at a new number: it is the
      // first of the rows, as `addWidget()` answers it, and the mirror shows it once.
      expect(widgets.map((row) => row.page)).toEqual([
        booted.page(PAGES.first),
        booted.page(PAGES.second),
        booted.page(PAGES.large),
      ]);
      expect(booted.places(named('name')).map((place) => place.page)).toEqual([
        PAGES.first,
        PAGES.second,
        PAGES.large,
      ]);
      expect(
        form
          .getSnapshot()!
          .widgets.filter((row) => row.field && form.get(row.field)?.name === 'name'),
      ).toHaveLength(3);
      expect(form.get(named('name'))).toMatchObject({ value: 'Ann' });

      // The undo's answer names the widgets that went: the mirror keeps no row of them.
      const rowsBefore = form.getSnapshot()!.widgets.length;
      await booted.step('undo');
      expect(form.get(named('name'))!.widgets).toHaveLength(1);
      expect(form.getSnapshot()!.widgets).toHaveLength(rowsBefore - 2);
      expect(booted.places(named('name'))).toHaveLength(1);
    } finally {
      await booted.destroy();
    }
  });

  it('as: fields gives each page a field of its own, empty', async () => {
    const booted = await boot();
    try {
      const { form } = booted;
      await form.create({
        kind: 'text',
        name: 'note',
        required: true,
        format: { kind: 'date', pattern: 'yyyy-mm-dd' },
        assignment: { kind: 'anyone' },
        widgets: [{ page: booted.page(PAGES.first), rect: box(40, 60) }],
      });
      await form.setValue(named('note'), { value: '2026-11-30' });

      const { fields } = await form.repeat(named('note'), {
        pages: [PAGES.first, PAGES.second, PAGES.large],
        as: 'fields',
      });
      expect(fields.map((field) => field.name)).toEqual(['note_2', 'note_3']);
      // Each has the original's settings, its format and who fills it in, and no value.
      const carried = {
        kind: 'text',
        required: true,
        value: '',
        format: { kind: 'date', pattern: 'yyyy-mm-dd' },
        assignment: { kind: 'anyone' },
      };
      expect(fields).toMatchObject([carried, carried]);
      expect(form.get(named('note'))).toMatchObject({ value: '2026-11-30' });
      expect(form.get(named('note'))!.widgets).toHaveLength(1);
      expect(booted.places(named('note_3'))).toEqual([
        { page: PAGES.large, box: box(40, 60), rotation: 0 },
      ]);
    } finally {
      await booted.destroy();
    }
  });
});

describe('repeat: a mark', () => {
  it('gives an image field a new field on each page, with its settings and no picture', async () => {
    const booted = await boot();
    try {
      const { form, history } = booted;
      await form.create({
        kind: 'pushbutton',
        name: 'initials',
        takesImage: true,
        required: true,
        purpose: 'initials',
        placeholder: 'Initial here',
        alternateName: 'Your initials',
        groupId: 'signer-1',
        widgets: [
          {
            page: booted.page(PAGES.first),
            rect: box(220, 260, 60, 30),
            color: null,
            interiorColor: null,
          },
        ],
      });
      await form.setButtonImage(named('initials'), { source: PNG });
      expect((form.get(named('initials')) as PushButtonField).hasImage).toBe(true);
      const before = booted.names();
      const created: FormFieldCreatedEvent[] = [];
      form.onFieldCreated((event) => created.push(event));

      booted.hold();
      const pending = form.repeat(named('initials'), { pages: 'all' });
      await staged();
      const made = ['initials_2', 'initials_3', 'initials_4', 'initials_5', 'initials_6'];
      expect(booted.held).toHaveLength(1);
      expect(booted.held[0]!.change).toMatchObject({
        ops: [{ type: 'forms.repeat', pages: 'all' }],
      });
      await booted.release();

      const result = await pending;
      expect(booted.names()).toEqual([...before, ...made]);
      expect(result.dropped).toEqual([]);
      expect(result.fields.map((field) => field.name)).toEqual(made);
      for (const field of result.fields) {
        expect(field).toMatchObject({
          kind: 'pushbutton',
          takesImage: true,
          hasImage: false,
          required: true,
          purpose: 'initials',
          placeholder: 'Initial here',
          alternateName: 'Your initials',
          groupId: 'signer-1',
        });
        expect(field.widgets).toHaveLength(1);
      }
      expect(result.widgets).toHaveLength(5);
      expect(result.widgets.every((row) => row.color === null && row.interiorColor === null)).toBe(
        true,
      );
      // The original is as it was, picture and all.
      expect(form.get(named('initials'))).toMatchObject({ hasImage: true });
      expect(form.get(named('initials'))!.widgets).toHaveLength(1);
      expect(created.map((event) => event.field.name)).toEqual(made);
      // One change: an event for each of the five fields.
      expect(created.map((event) => event.origin.transaction?.count)).toEqual([5, 5, 5, 5, 5]);
      expect(new Set(created.map((event) => event.origin.transaction?.id)).size).toBe(1);
      expect(history.getUndoLabel()).toMatchObject({ key: 'form.repeat' });

      await booted.step('undo');
      expect(booted.names()).toEqual(before);
      await booted.step('redo');
      expect(booted.names()).toEqual([...before, ...made]);
    } finally {
      await booted.destroy();
    }
  });

  it('as: boxes makes it one image field with a widget on each page', async () => {
    const booted = await boot();
    try {
      const { form } = booted;
      await form.create({
        kind: 'pushbutton',
        name: 'initials',
        takesImage: true,
        widgets: [{ page: booted.page(PAGES.first), rect: box(220, 260, 60, 30) }],
      });
      const before = booted.names();
      const { fields, widgets } = await form.repeat(named('initials'), {
        pages: [PAGES.second, PAGES.large],
        as: 'boxes',
      });
      expect(booted.names()).toEqual(before);
      expect(fields[0]).toMatchObject({ kind: 'pushbutton', takesImage: true });
      expect(fields[0]!.widgets).toHaveLength(3);
      expect(widgets).toHaveLength(2);
      // One picture fills in every page's.
      await form.setButtonImage(named('initials'), { source: PNG });
      expect(form.get(named('initials'))).toMatchObject({ takesImage: true, hasImage: true });
    } finally {
      await booted.destroy();
    }
  });
});

describe('repeat: the same place', () => {
  it('is where the reader sees it on a page shown turned, read the same way', async () => {
    const booted = await boot();
    try {
      const { form } = booted;
      // 100 x 20, 40 from the left and 60 from the top of an upright 300 x 300 page.
      await form.create({
        kind: 'text',
        name: 'reference',
        widgets: [{ page: booted.page(PAGES.first), rect: box(40, 60) }],
      });
      await form.repeat(named('reference'), { pages: [PAGES.quarter, PAGES.half] });
      const [, quarter, half] = form.getWidgets(named('reference'));
      // Shown turned 90: the page's own left edge is the reader's top, so the widget stands
      // 60 from the left and 40 from the bottom, its text running up the stored page.
      expect(quarter).toMatchObject({ rect: { x: 60, y: 160, width: 20, height: 100 } });
      expect(quarter!.rotation).toBe(270);
      expect(quarter!.box).toEqual({ x: 20, y: 200, width: 100, height: 20 });
      // Shown turned 180: 40 from the right and 60 from the bottom, upside down in the file.
      expect(half).toMatchObject({ rect: { x: 160, y: 220, width: 100, height: 20 } });
      expect(half!.rotation).toBe(180);
    } finally {
      await booted.destroy();
    }
  });

  it('moves a place past the edge of a smaller page onto it, as widgets and as fields', async () => {
    const booted = await boot();
    try {
      const { form } = booted;
      // At the foot of a 300 x 300 page: past the 200 x 150 page on both sides.
      await form.create({
        kind: 'text',
        name: 'foot',
        widgets: [{ page: booted.page(PAGES.first), rect: box(190, 270) }],
      });
      await form.repeat(named('foot'), { pages: [PAGES.small, PAGES.large] });
      expect(booted.places(named('foot'))).toEqual([
        { page: PAGES.first, box: box(190, 270), rotation: 0 },
        { page: PAGES.small, box: box(100, 130), rotation: 0 },
        { page: PAGES.large, box: box(190, 270), rotation: 0 },
      ]);

      const { fields } = await form.repeat(named('foot'), {
        pages: [PAGES.small, PAGES.quarter],
        as: 'fields',
      });
      expect(fields.map((field) => field.name)).toEqual(['foot_2', 'foot_3']);
      expect(booted.places(named('foot_2'))).toEqual([
        { page: PAGES.small, box: box(100, 130), rotation: 0 },
      ]);
      // On the page shown turned 90, a new field stands where the reader sees the original.
      expect(form.getWidgets(named('foot_3'))[0]).toMatchObject({
        rect: { x: 270, y: 10, width: 20, height: 100 },
        rotation: 270,
      });
    } finally {
      await booted.destroy();
    }
  });
});

describe('repeat: what it refuses', () => {
  it('a signature field is not repeated, and nothing changes', async () => {
    const booted = await boot();
    try {
      const { form, history } = booted;
      await form.create({
        kind: 'signature',
        name: 'sign-here',
        widgets: [{ page: booted.page(PAGES.first), rect: box(40, 200, 120, 40) }],
      });
      const before = form.getSnapshot();
      expect(form.canRepeat(named('sign-here'))).toBe(false);
      for (const as of [undefined, 'boxes', 'fields'] as const) {
        await expect(
          form.repeat(named('sign-here'), { pages: 'all', ...(as ? { as } : {}) }),
        ).rejects.toMatchObject({ code: 'invalid-input' });
      }
      expect(form.getSnapshot()).toBe(before);
      expect(history.getUndoLabel()).toMatchObject({ key: 'form.create' });
    } finally {
      await booted.destroy();
    }
  });

  it('a field or a page that is not here, and what is no `as` or no pages', async () => {
    const booted = await boot();
    try {
      const { form } = booted;
      expect(form.canRepeat(named('name'))).toBe(true);
      expect(form.canRepeat(named('nobody'))).toBe(false);
      await expect(form.repeat(named('nobody'), { pages: 'all' })).rejects.toMatchObject({
        code: 'not-found',
      });
      await expect(form.repeat(named('name'), { pages: [PAGE_COUNT] })).rejects.toMatchObject({
        code: 'not-found',
      });
      await expect(
        form.repeat(named('name'), { pages: 'all', as: 'copies' as never }),
      ).rejects.toMatchObject({ code: 'invalid-input' });
      await expect(form.repeat(named('name'), { pages: 'every' as never })).rejects.toMatchObject({
        code: 'invalid-input',
      });
      expect(form.get(named('name'))!.widgets).toHaveLength(1);
      // Its own page alone, or no page: nothing to do.
      expect(await form.repeat(named('name'), { pages: [PAGES.first] })).toEqual({
        fields: [],
        widgets: [],
        dropped: [],
      });
      expect(await form.repeat(named('name'), { pages: [] })).toEqual({
        fields: [],
        widgets: [],
        dropped: [],
      });
    } finally {
      await booted.destroy();
    }
  });

  it('takes form design, and leaves a script out without the right to write one', async () => {
    const filler = await boot(['doc.open', 'doc.render', 'doc.forms.read', 'doc.forms.fill']);
    try {
      expect(filler.form.canRepeat(named('name'))).toBe(false);
      await expect(filler.form.repeat(named('name'), { pages: 'all' })).rejects.toMatchObject({
        code: 'permission-denied',
        permission: 'doc.forms.modify',
      });
      expect(filler.form.get(named('name'))!.widgets).toHaveLength(1);
    } finally {
      await filler.destroy();
    }

    // A button with a script, made by someone who may write one.
    const author = await engine.open(
      { kind: 'bytes', id: 'repeat-scripted', bytes: bytes.slice() },
      { scope: ['*'] },
    );
    const first = (await author.pages.list()).pages[0]!.ref;
    await author.forms.create({
      kind: 'pushbutton',
      name: 'next',
      widgets: [
        {
          page: first,
          rect: box(40, 200, 80, 24),
          caption: 'Next',
          actions: { activate: { type: 'javascript', script: 'this.pageNum++;' } },
        },
      ],
    });
    const scripted = await author.download();
    await author.close();

    const designer = await bootBytes(scripted, [
      'doc.open',
      'doc.render',
      'doc.forms.read',
      'doc.forms.modify',
    ]);
    try {
      const { form } = designer;
      const result = await form.repeat(named('next'), { pages: [PAGES.second, PAGES.large] });
      // Left out once, however many pages: the widget it was left out of is the original.
      expect(result.dropped).toMatchObject([
        { field: 'actions.activate', reason: 'script-not-allowed' },
      ]);
      expect(result.widgets).toHaveLength(2);
      expect(result.widgets.every((row) => row.caption === 'Next')).toBe(true);
      expect(result.widgets.every((row) => !row.actions?.activate)).toBe(true);

      // As fields the engine leaves it out of each copy, and it is said once too.
      const copies = await form.repeat(named('next'), {
        pages: [PAGES.second, PAGES.large],
        as: 'fields',
      });
      expect(copies.fields.map((field) => field.name)).toEqual(['next_2', 'next_3']);
      expect(copies.dropped).toMatchObject([
        { field: 'actions.activate', reason: 'script-not-allowed' },
      ]);
      expect(copies.dropped).toHaveLength(1);
      expect(copies.widgets.every((row) => !row.actions?.activate)).toBe(true);
    } finally {
      await designer.destroy();
    }
  });

  it('changes nothing when the engine refuses the change', async () => {
    const booted = await boot();
    try {
      const { form, history } = booted;
      const before = form.getSnapshot();
      booted.hold();
      const pending = form.repeat(named('name'), { pages: 'all' });
      await staged();
      const refusal = new EngineError(
        EngineErrorCode.PayloadTooLarge,
        'repeat: past the pages limit: 6 > 2',
        { details: { limit: 'pages', max: 2, value: 6 } },
      );
      booted.held.shift()!.reject(refusal);
      await expect(pending).rejects.toMatchObject({
        code: 'invalid-input',
        details: { limit: 'pages' },
      });
      expect(form.getSnapshot()).toEqual(before);
      expect(form.get(named('name'))!.widgets).toHaveLength(1);
      expect(history.canUndo()).toBe(false);
    } finally {
      await booted.destroy();
    }
  });
});

/** `boot()` on other bytes. */
async function bootBytes(source: Uint8Array, scope: readonly string[]) {
  const kernel = createKernel({
    engine,
    plugins: [interactionPlugin(), renderPlugin(), annotationPlugin(), formPlugin()],
  });
  await kernel.documents.open(
    { kind: 'bytes', id: `repeat-${Math.random()}`, bytes: source.slice() },
    { scope } as never,
  );
  const form = kernel.capability(FormToken);
  await form.refresh();
  return { form, destroy: () => kernel.destroy() };
}
