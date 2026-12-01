import { describe, expect, test } from 'vitest';

import type { WidgetAnnotation } from '../../src/annotation/kinds/widget';
import { EngineErrorCode } from '../../src/errors/EngineErrorCode';
import type { FormField } from '../../src/forms/field';
import { scriptTreeOf } from '../../src/forms/format';
import type { AnnotationRef } from '../../src/identity/AnnotationRef';
import type { FormFieldRef } from '../../src/identity/FormFieldRef';
import { toPageRef, type PageRef } from '../../src/identity/PageRef';
import {
  formRepeatDefaultOf,
  formRepeatPlaceOf,
  formRepeatRefusalOf,
  formRepeatScopeOf,
  planFormRepeats,
  type FormRepeatPage,
} from '../../src/transfer/formRepeat';
import { planFormRepeat } from '../../src/transfer/planFormRepeat';

const sized = (objectNumber: number, width: number, height: number, rotation = 0) => ({
  ref: toPageRef(objectNumber),
  size: { width, height },
  rotation,
});
const box = (x: number, y: number, width = 100, height = 20) => ({ x, y, width, height });

/** A widget 100 x 20, 40 from the left and 60 from the top of an upright 300 x 400 page. */
const PLACE = { rect: box(40, 60), rotation: 0 };
const UPRIGHT = sized(1, 300, 400);

describe('formRepeatPlaceOf', () => {
  test('is the same rect and turn on a page of the same size shown the same way', () => {
    const odd = { rect: box(40.3, 60.7, 99.9, 20.1), rotation: 90 };
    expect(formRepeatPlaceOf(odd, UPRIGHT, sized(2, 300, 400))).toEqual(odd);
    // Shown turned the same way too: no arithmetic, so no rounding.
    expect(formRepeatPlaceOf(odd, sized(1, 300, 400, 90), sized(2, 300, 400, 90))).toEqual(odd);
  });

  test('keeps the place from the top-left corner on an upright page of another size', () => {
    expect(formRepeatPlaceOf(PLACE, UPRIGHT, sized(2, 600, 800))).toEqual(PLACE);
  });

  test('stands where the reader sees it on a page shown turned, read upright there', () => {
    // Shown turned 90, the stored page's left edge is the reader's top: 60 from the stored
    // left, and 40 from what the reader sees as the left, the stored bottom.
    expect(formRepeatPlaceOf(PLACE, UPRIGHT, sized(2, 300, 400, 90))).toEqual({
      rect: { x: 60, y: 260, width: 20, height: 100 },
      rotation: 270,
    });
    expect(formRepeatPlaceOf(PLACE, UPRIGHT, sized(2, 300, 400, 180))).toEqual({
      rect: { x: 160, y: 320, width: 100, height: 20 },
      rotation: 180,
    });
    expect(formRepeatPlaceOf(PLACE, UPRIGHT, sized(2, 300, 400, 270))).toEqual({
      rect: { x: 220, y: 40, width: 20, height: 100 },
      rotation: 90,
    });
  });

  test('goes back to upright from a page shown turned, and keeps a turn the widget has', () => {
    const turned = sized(2, 300, 400, 90);
    const there = formRepeatPlaceOf(PLACE, UPRIGHT, turned);
    expect(formRepeatPlaceOf(there, turned, UPRIGHT)).toEqual(PLACE);
    // A widget its author turned a quarter reads that way on every page.
    expect(
      formRepeatPlaceOf({ rect: box(40, 60, 20, 100), rotation: 90 }, UPRIGHT, turned),
    ).toEqual({ rect: { x: 60, y: 340, width: 100, height: 20 }, rotation: 0 });
  });

  test('moves a place past the edge of a smaller page onto it', () => {
    const foot = { rect: box(190, 370), rotation: 0 };
    expect(formRepeatPlaceOf(foot, UPRIGHT, sized(2, 200, 150))).toEqual({
      rect: box(100, 130),
      rotation: 0,
    });
    // On the page already: left where it is.
    expect(formRepeatPlaceOf(PLACE, UPRIGHT, sized(2, 200, 150))).toEqual(PLACE);
  });

  test('cuts a widget larger than the page to the page', () => {
    const wide = { rect: box(20, 30, 260, 200), rotation: 0 };
    expect(formRepeatPlaceOf(wide, UPRIGHT, sized(2, 200, 150))).toEqual({
      rect: { x: 0, y: 0, width: 200, height: 150 },
      rotation: 0,
    });
  });
});

const HOME = sized(3, 300, 300);
const SECOND = sized(4, 300, 300);
const TURNED = sized(5, 300, 300, 90);
const SMALL = sized(6, 200, 150);
const PAGES: FormRepeatPage[] = [HOME, SECOND, TURNED, SMALL];
const pageOf = (page: PageRef) =>
  PAGES.find((known) => known.ref.objectNumber === page.objectNumber) ?? null;

const widgetRef = (objectNumber: number, page = HOME.ref): AnnotationRef => ({
  kind: 'objectNumber',
  page,
  objectNumber,
});
const fieldRef = (objectNumber: number): FormFieldRef => ({ kind: 'objectNumber', objectNumber });

/** A widget row as the form's `widgets` hold it. */
function row(
  objectNumber: number,
  extra: Record<string, unknown> = {},
  page = HOME.ref,
): WidgetAnnotation {
  return {
    subtype: 'widget',
    ref: widgetRef(objectNumber, page),
    page,
    rect: box(40, 60),
    rotation: 0,
    color: '#111111',
    interiorColor: null,
    strokeWidth: 1,
    borderStyle: 'solid',
    textAlign: 'left',
    fontFamily: 'Helvetica',
    fontSize: 12,
    fontColor: '#000000',
    caption: null,
    actions: null,
    invisible: false,
    hidden: false,
    print: true,
    noZoom: false,
    noRotate: false,
    noView: false,
    readOnly: false,
    locked: false,
    toggleNoView: false,
    lockedContents: false,
    ...extra,
  } as unknown as WidgetAnnotation;
}

/** A text field as a read returns it, with a widget for each `[number, page]` given. */
function text(
  objectNumber: number,
  name: string,
  widgets: readonly (readonly [number, PageRef])[],
  extra: Record<string, unknown> = {},
): FormField {
  return {
    ref: fieldRef(objectNumber),
    name,
    kind: 'text',
    origin: 'acroform',
    readOnly: false,
    required: false,
    noExport: false,
    alternateName: null,
    mappingName: null,
    valueEntry: { kind: 'scalar', value: 'Ada' },
    defaultValueEntry: { kind: 'none' },
    groupId: null,
    assignment: { kind: 'unassigned' },
    purpose: null,
    placeholder: null,
    value: 'Ada',
    defaultValue: '',
    maxLength: null,
    multiline: false,
    password: false,
    comb: false,
    widgets: widgets.map(([number, page]) => ({
      ref: widgetRef(number, page),
      objectNumber: number,
      page,
    })),
    ...extra,
  } as unknown as FormField;
}

const formOf = (
  fields: FormField[],
  widgets: WidgetAnnotation[],
  calculationOrder: Array<FormFieldRef | null> = [],
) => ({ fields, widgets, calculationOrder });

const plan = (
  form: ReturnType<typeof formOf>,
  field: FormFieldRef,
  extra: Partial<Parameters<typeof planFormRepeats>[0]> = {},
) => planFormRepeats({ form, field, pages: PAGES, pageOf, mayScript: true, ...extra });

describe('planFormRepeats: what a page gets', () => {
  test('a field with a value gets a widget on each page that does not show it', () => {
    const form = formOf([text(10, 'reference', [[11, HOME.ref]])], [row(11, { locked: true })]);
    const made = plan(form, fieldRef(10));
    expect(made).toMatchObject({ as: 'boxes', unison: false, splits: false, creates: [] });
    expect(made.pages).toEqual([SECOND.ref, TURNED.ref, SMALL.ref]);
    expect(made.needs).toBe(3);
    expect(made.widgets.map((widget) => widget.source)).toEqual([
      widgetRef(11),
      widgetRef(11),
      widgetRef(11),
    ]);
    expect(made.widgets.map((widget) => widget.placement)).toMatchObject([
      { page: SECOND.ref, rect: box(40, 60), color: '#111111' },
      // Where the reader of the turned page sees the first one, read upright.
      { page: TURNED.ref, rect: { x: 60, y: 160, width: 20, height: 100 }, rotation: 270 },
      { page: SMALL.ref, rect: box(40, 60) },
    ]);
    expect(made.widgets[0]!.placement).not.toHaveProperty('rotation');
    // Each has its source's flags.
    expect(made.widgets.every((widget) => widget.flags.locked)).toBe(true);
  });

  test('what is repeated is every widget on the page of the first one', () => {
    const form = formOf(
      [
        text(10, 'reference', [
          [11, HOME.ref],
          [12, HOME.ref],
          [13, SECOND.ref],
        ]),
      ],
      [row(11), row(12, { rect: box(190, 270) }), row(13, {}, SECOND.ref)],
    );
    const made = plan(form, fieldRef(10));
    // The second page shows the field already.
    expect(made.pages).toEqual([TURNED.ref, SMALL.ref]);
    expect(made.needs).toBe(4);
    expect(made.widgets.map((widget) => [widget.source, widget.placement.page])).toEqual([
      [widgetRef(11), TURNED.ref],
      [widgetRef(12), TURNED.ref],
      [widgetRef(11), SMALL.ref],
      [widgetRef(12), SMALL.ref],
    ]);
    // On the smaller page the footer is moved in.
    expect(made.widgets[3]!.placement.rect).toEqual(box(100, 130));
  });

  test('each page once, in the order given, and none when every page shows the field', () => {
    const form = formOf([text(10, 'reference', [[11, HOME.ref]])], [row(11)]);
    expect(plan(form, fieldRef(10), { pages: [SMALL, HOME, SECOND, SMALL] }).pages).toEqual([
      SMALL.ref,
      SECOND.ref,
    ]);
    const nothing = plan(form, fieldRef(10), { pages: [HOME] });
    expect(nothing).toMatchObject({ pages: [], widgets: [], creates: [], dropped: [], needs: 0 });
  });

  test('a field whose dictionary is its widget takes one number more, for the split', () => {
    const merged = text(10, 'name', [[10, HOME.ref]]);
    const made = plan(formOf([merged], [row(10)]), fieldRef(10), { pages: [SECOND] });
    expect(made).toMatchObject({ splits: true, needs: 2 });
  });

  test('a radio group is told to move in unison, once', () => {
    const radio = (radiosInUnison: boolean) =>
      ({
        ...text(10, 'plan', [[11, HOME.ref]]),
        kind: 'radio',
        radiosInUnison,
        noToggleToOff: false,
        widgets: [
          {
            ref: widgetRef(11),
            objectNumber: 11,
            page: HOME.ref,
            exportValue: 'yearly',
            onState: 'yearly',
            checked: false,
          },
        ],
      }) as unknown as FormField;
    const rows = [row(11, { fieldKind: 'radio' })];
    const made = plan(formOf([radio(false)], rows), fieldRef(10), { pages: [SECOND] });
    expect(made.unison).toBe(true);
    expect(made.widgets[0]!.placement).toMatchObject({ exportValue: 'yearly' });
    expect(plan(formOf([radio(true)], rows), fieldRef(10), { pages: [SECOND] }).unison).toBe(false);
  });
});

describe('planFormRepeats: as fields', () => {
  const image = (extra: Record<string, unknown> = {}) =>
    ({
      ...text(10, 'initials', [[11, HOME.ref]]),
      kind: 'pushbutton',
      takesImage: true,
      hasImage: true,
      ...extra,
    }) as unknown as FormField;

  test('an image field becomes a field on each page but its own, named in a row', () => {
    const form = formOf([image(), text(20, 'initials_3', [[21, HOME.ref]])], [row(11), row(21)]);
    expect(formRepeatDefaultOf(form.fields[0]!)).toBe('fields');
    const made = plan(form, fieldRef(10));
    expect(made).toMatchObject({ as: 'fields', widgets: [], unison: false, splits: false });
    expect(made.pages).toEqual([SECOND.ref, TURNED.ref, SMALL.ref]);
    // A field and a widget for each page.
    expect(made.needs).toBe(6);
    // `initials_3` is taken: the names go on past it.
    expect(made.creates.map((create) => create.draft.name)).toEqual([
      'initials_2',
      'initials_4',
      'initials_5',
    ]);
    expect(made.creates.map((create) => create.draft.widgets)).toMatchObject([
      [{ page: SECOND.ref, rect: box(40, 60) }],
      [{ page: TURNED.ref, rect: { x: 60, y: 160, width: 20, height: 100 }, rotation: 270 }],
      [{ page: SMALL.ref, rect: box(40, 60) }],
    ]);
    // A new field is empty: no value, no picture.
    expect(made.creates.every((create) => !('value' in create))).toBe(true);
    expect(made.creates[0]).toMatchObject({ source: 0, widgets: [widgetRef(11)] });
  });

  test('as fields a page that shows the field gets one too, and as says so for any kind', () => {
    const form = formOf(
      [
        text(10, 'reference', [
          [11, HOME.ref],
          [13, SECOND.ref],
        ]),
      ],
      [row(11), row(13, {}, SECOND.ref)],
    );
    const made = plan(form, fieldRef(10), { as: 'fields' });
    expect(made.pages).toEqual([SECOND.ref, TURNED.ref, SMALL.ref]);
    expect(made.creates.map((create) => create.draft.name)).toEqual([
      'reference_2',
      'reference_3',
      'reference_4',
    ]);
    expect(plan(formOf([image()], [row(11)]), fieldRef(10), { as: 'boxes' }).as).toBe('boxes');
  });

  test('a script is left out without the right to write one, and said once', () => {
    const scripted = text(10, 'total', [[11, HOME.ref]], {
      actions: { calculate: scriptTreeOf('event.value = 1;') },
    });
    const form = formOf([scripted], [row(11)], [fieldRef(10)]);
    const kept = plan(form, fieldRef(10), { as: 'fields' });
    expect(kept.dropped).toEqual([]);
    // Each copy calculates, in the order made.
    expect(kept.calculationOrder).toEqual([0, 1, 2]);
    const left = plan(form, fieldRef(10), { as: 'fields', mayScript: false });
    expect(left.dropped).toEqual([
      { ref: fieldRef(10), field: 'actions.calculate', reason: 'script-not-allowed' },
    ]);
    expect(left.calculationOrder).toEqual([]);
    expect(left.creates.every((create) => create.draft.actions === undefined)).toBe(true);
  });
});

describe('planFormRepeats: what it refuses', () => {
  const form = formOf(
    [
      text(10, 'reference', [[11, HOME.ref]]),
      { ...text(20, 'sign', [[21, HOME.ref]]), kind: 'signature' } as unknown as FormField,
      text(30, 'nowhere', []),
    ],
    [row(11), row(21)],
  );

  test('a signature field, and a field that shows on no page', () => {
    expect(formRepeatRefusalOf(form, form.fields[0]!)).toBeNull();
    expect(formRepeatRefusalOf(form, form.fields[1]!)).toMatch(/signs once/);
    expect(formRepeatRefusalOf(form, form.fields[2]!)).toMatch(/no page/);
    for (const ref of [fieldRef(20), fieldRef(30)]) {
      expect(() => plan(form, ref)).toThrowError(
        expect.objectContaining({ code: EngineErrorCode.InvalidArg }),
      );
    }
  });

  test('a field the form does not have, and a page its first widget is on that is not there', () => {
    expect(() => plan(form, fieldRef(99))).toThrowError(
      expect.objectContaining({ code: EngineErrorCode.NotFound }),
    );
    expect(() => plan(form, fieldRef(10), { pageOf: () => null })).toThrowError(
      expect.objectContaining({ code: EngineErrorCode.NotFound }),
    );
  });

  test('past the limits it refuses before planning anything', () => {
    // 100 widgets on the field's page, onto 3 pages: 300 new widgets.
    const many = Array.from({ length: 100 }, (_, at) => [100 + at, HOME.ref] as const);
    const wide = formOf(
      [text(90, 'wide', many)],
      many.map(([number]) => row(number)),
    );
    const refused = (limits: { pages: number; items: number }) => {
      try {
        plan(wide, fieldRef(90), { limits });
        return null;
      } catch (error) {
        return error as { code: string; details?: unknown };
      }
    };
    expect(refused({ pages: 2, items: 10_000 })).toMatchObject({
      code: EngineErrorCode.PayloadTooLarge,
      details: { limit: 'pages', max: 2, value: 3 },
    });
    expect(refused({ pages: 2_000, items: 299 })).toMatchObject({
      code: EngineErrorCode.PayloadTooLarge,
      details: { limit: 'items', max: 299, value: 300 },
    });
    expect(refused({ pages: 3, items: 300 })).toBeNull();
    // As fields each page makes a field and its widgets.
    expect(
      (() => {
        try {
          plan(wide, fieldRef(90), { as: 'fields', limits: { pages: 3, items: 300 } });
          return null;
        } catch (error) {
          return (error as { details?: unknown }).details;
        }
      })(),
    ).toEqual({ limit: 'items', max: 300, value: 303 });
  });

  test('the scope counts what a repeat would make without planning it', () => {
    const many = Array.from({ length: 100 }, (_, at) => [100 + at, HOME.ref] as const);
    const wide = formOf(
      [text(90, 'wide', many)],
      many.map(([number]) => row(number)),
    );
    const scope = formRepeatScopeOf({ form: wide, field: fieldRef(90), pages: PAGES, pageOf });
    expect(scope).toMatchObject({ as: 'boxes', count: 300 });
    expect(scope.targets.map((page) => page.ref)).toEqual([SECOND.ref, TURNED.ref, SMALL.ref]);
    expect(scope.template).toHaveLength(100);
    expect(
      formRepeatScopeOf({ form: wide, field: fieldRef(90), pages: PAGES, pageOf, as: 'fields' })
        .count,
    ).toBe(303);
    expect(() =>
      formRepeatScopeOf({
        form: wide,
        field: fieldRef(90),
        pages: PAGES,
        pageOf,
        limits: { pages: 2, items: 10_000 },
      }),
    ).toThrowError(expect.objectContaining({ code: EngineErrorCode.PayloadTooLarge }));
  });

  test("a group whose values a list names repeats as boxes, each copy with its source's on-state", () => {
    const button = (objectNumber: number, exportValue: string, onState: string) => ({
      ref: widgetRef(objectNumber),
      objectNumber,
      page: HOME.ref,
      exportValue,
      onState,
      checked: false,
    });
    const listed = {
      ...text(10, 'choice', [[11, HOME.ref]]),
      kind: 'radio',
      radiosInUnison: false,
      noToggleToOff: true,
      hasValuesList: true,
      widgets: [button(11, 'pick-a', '0'), button(12, 'pick-b', '1')],
    } as unknown as FormField;
    const form = formOf(
      [listed],
      [row(11, { fieldKind: 'radio' }), row(12, { fieldKind: 'radio' })],
    );
    expect(formRepeatRefusalOf(form, listed)).toBeNull();
    const planned = plan(form, fieldRef(10), { pages: [SECOND] });
    expect(
      planned.widgets.map(({ placement, onState }) => ({
        value: placement.exportValue,
        onState,
      })),
    ).toEqual([
      { value: 'pick-a', onState: '0' },
      { value: 'pick-b', onState: '1' },
    ]);
    expect(planned.unison).toBe(true);
    expect(plan(form, fieldRef(10), { as: 'fields', pages: [SECOND] }).creates).toHaveLength(1);
  });

  test('the checked planner refuses a field whose data is not valid for its kind', () => {
    const broken = text(40, 'broken', [[41, HOME.ref]], { maxLength: -3 });
    const bad = formOf([broken], [row(41)]);
    expect(() =>
      planFormRepeat({
        form: bad,
        field: fieldRef(40),
        pages: PAGES,
        pageOf,
        as: 'fields',
        mayScript: true,
      }),
    ).toThrowError(expect.objectContaining({ code: EngineErrorCode.InvalidArg }));
  });
});
