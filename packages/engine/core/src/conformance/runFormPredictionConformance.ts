import type { ConformanceTestRunner } from './runMetadataConformance';
import type { WidgetAnnotation, WidgetPatch } from '../annotation/kinds/widget';
import type { PdfActionWrite, WidgetActionsPatch } from '../dto/PdfAction';
import type { DocumentHandle } from '../engine/DocumentHandle';
import type { Engine } from '../engine/Engine';
import type { FormFieldDraft, WidgetPlacement } from '../forms/draft';
import type { FormFieldDisplay } from '../forms/effects';
import type { FormField } from '../forms/field';
import type { FormFieldPatch } from '../forms/patch';
import {
  fieldAfterReset,
  fieldAfterValue,
  formFieldAfter,
  formFieldOfDraft,
  widgetsAfterDisplay,
  type FieldWithWidgets,
} from '../forms/predict';
import { IMPORT_ICON_SCRIPT, imageFieldWidgetActions, takesImageOf } from '../forms/takesImage';
import type { FormFieldValue } from '../forms/value';
import { widgetAfterPatch } from '../forms/widgets';
import type { PageBox } from '../geometry/pageSpace';
import type { AnnotationRef } from '../identity/AnnotationRef';
import type { FormFieldRef } from '../identity/FormFieldRef';
import type { PageRef } from '../identity/PageRef';
import { toPageRef } from '../identity/PageRef';

export interface FormPredictionConformanceOptions {
  label: string;
  makeEngine: () => Promise<Engine> | Engine;
  /** Open `PREDICTION_FIXTURE_PDF` (one blank page). Called once; every case adds its own field. */
  open: (engine: Engine) => Promise<DocumentHandle>;
}

/** The op a case predicts, then runs. */
type FormOp =
  | { readonly type: 'setValue'; readonly value: FormFieldValue }
  | { readonly type: 'reset' }
  | { readonly type: 'display'; readonly display: FormFieldDisplay }
  | { readonly type: 'update'; readonly patch: FormFieldPatch }
  | { readonly type: 'updateWidget'; readonly patch: WidgetPatch };

/** A field, a state it is put in first, and the op predicted from there. */
interface PredictionCase {
  readonly name: string;
  readonly draft: (page: PageRef, name: string) => FormFieldDraft;
  /** Writes that put the field in the state the case starts from. */
  readonly before?: readonly FormOp[];
  /** The op, or what makes it from the page and the field as it reads before it. */
  readonly op: FormOp | ((page: PageRef, current: FieldWithWidgets) => FormOp);
}

/** A widget added to a field: the field, a state it is put in first, and the new widget's placement. */
interface AddedWidgetCase {
  readonly name: string;
  readonly draft: (page: PageRef, name: string) => FormFieldDraft;
  readonly before?: readonly FormOp[];
  readonly placement: (page: PageRef) => WidgetPlacement;
}

const box = (x: number, y = 600, width = 120, height = 24): PageBox => ({ x, y, width, height });

const text =
  (extra: Partial<Extract<FormFieldDraft, { kind: 'text' }>> = {}) =>
  (page: PageRef, name: string): FormFieldDraft => ({
    kind: 'text',
    name,
    widgets: [{ page, rect: box(72) }],
    ...extra,
  });

const checkbox =
  (exportValues: readonly (string | undefined)[]) =>
  (page: PageRef, name: string): FormFieldDraft => ({
    kind: 'checkbox',
    name,
    widgets: exportValues.map((exportValue, at) => ({
      page,
      rect: box(72 + at * 40, 600, 18, 18),
      ...(exportValue !== undefined ? { exportValue } : {}),
    })),
  });

const radio =
  (
    exportValues: readonly string[],
    extra: { radiosInUnison?: boolean; noToggleToOff?: boolean } = {},
  ) =>
  (page: PageRef, name: string): FormFieldDraft => ({
    kind: 'radio',
    name,
    ...extra,
    widgets: exportValues.map((exportValue, at) => ({
      page,
      rect: box(72 + at * 40, 600, 18, 18),
      exportValue,
    })),
  });

const OPTIONS = [
  { label: 'Apple', value: 'a' },
  { label: 'Banana', value: 'b' },
  { label: 'Cherry', value: 'c' },
];

const combo =
  (extra: Partial<Extract<FormFieldDraft, { kind: 'combobox' }>> = {}) =>
  (page: PageRef, name: string): FormFieldDraft => ({
    kind: 'combobox',
    name,
    options: OPTIONS,
    widgets: [{ page, rect: box(72) }],
    ...extra,
  });

const list =
  (extra: Partial<Extract<FormFieldDraft, { kind: 'listbox' }>> = {}) =>
  (page: PageRef, name: string): FormFieldDraft => ({
    kind: 'listbox',
    name,
    options: OPTIONS,
    widgets: [{ page, rect: box(72, 560, 120, 60) }],
    ...extra,
  });

/** A push button with `places` icon-only widgets, side by side. */
const button =
  (extra: Partial<Extract<FormFieldDraft, { kind: 'pushbutton' }>> = {}, places = 1) =>
  (page: PageRef, name: string): FormFieldDraft => ({
    kind: 'pushbutton',
    name,
    widgets: Array.from({ length: places }, (_, at) => ({
      page,
      rect: box(72 + at * 130),
      layout: 'image' as const,
    })),
    ...extra,
  });

/* ── a widget's actions ─────────────────────────────────────────────────── */

const script = (source: string): PdfActionWrite => ({ type: 'javascript', script: source });
const NEXT_PAGE: PdfActionWrite = { type: 'named', name: 'NextPage' };
const RESET_ALL: PdfActionWrite = { type: 'reset-form', fields: null, exclude: false };
const TERMS: PdfActionWrite = { type: 'uri', uri: 'https://example.com/terms' };
const SUBMIT_URL = 'https://example.com/submit';
const fieldNamed = (name: string) => ({ kind: 'name' as const, name });

/** A widget update that writes `patch` to the widget's actions. */
const actions = (patch: WidgetActionsPatch | null): FormOp => ({
  type: 'updateWidget',
  patch: { actions: patch },
});

/** Every type of action a write makes, and the shapes each has. */
const WRITTEN_ACTIONS: readonly {
  name: string;
  action: (page: PageRef, current: FieldWithWidgets) => PdfActionWrite;
}[] = [
  { name: 'a script', action: () => script('app.alert("Hello");') },
  {
    name: 'a go-to at a spot',
    action: (page) => ({
      type: 'goto',
      destination: { kind: 'xyz', page, x: 10, y: 20, zoom: null },
    }),
  },
  {
    name: 'a go-to that fits the page',
    action: (page) => ({ type: 'goto', destination: { kind: 'fit', page } }),
  },
  { name: 'a web address', action: () => TERMS },
  { name: 'a viewer command', action: () => NEXT_PAGE },
  {
    name: 'hiding two fields',
    action: () => ({
      type: 'hide',
      targets: [fieldNamed('other'), fieldNamed('billing.name')],
      hide: true,
    }),
  },
  {
    name: 'showing a field',
    action: () => ({ type: 'hide', targets: [fieldNamed('other')], hide: false }),
  },
  { name: 'a reset of every field', action: () => RESET_ALL },
  {
    name: 'a reset of all but one field',
    action: () => ({ type: 'reset-form', fields: [fieldNamed('kept')], exclude: true }),
  },
  {
    name: 'a reset of no field',
    action: () => ({ type: 'reset-form', fields: [], exclude: false }),
  },
  {
    name: 'a submit with nothing but its address',
    action: () => ({ type: 'submit-form', url: SUBMIT_URL, fields: null }),
  },
  {
    name: 'a submit of some fields as XFDF',
    action: () => ({
      type: 'submit-form',
      url: SUBMIT_URL,
      fields: [fieldNamed('secret')],
      exclude: true,
      format: 'xfdf',
      includeNoValueFields: true,
      canonicalFormat: true,
    }),
  },
  {
    name: 'a submit as an HTML form by GET',
    action: () => ({
      type: 'submit-form',
      url: SUBMIT_URL,
      fields: null,
      format: 'html',
      method: 'get',
      submitCoordinates: true,
    }),
  },
  {
    name: 'a submit of the whole PDF',
    action: () => ({ type: 'submit-form', url: SUBMIT_URL, fields: null, format: 'pdf' }),
  },
  // The edges of each type: a read gives each as it was written.
  {
    name: 'a go-to that fits a rectangle',
    action: (page) => ({
      type: 'goto',
      destination: { kind: 'fitR', page, x: 10, y: 20, width: 200, height: 100 },
    }),
  },
  {
    name: 'a go-to that keeps the place and sets the zoom',
    action: (page) => ({
      type: 'goto',
      destination: { kind: 'xyz', page, x: null, y: null, zoom: 2 },
    }),
  },
  {
    name: 'a go-to that fits the width of what the page holds',
    action: (page) => ({ type: 'goto', destination: { kind: 'fitBH', page, y: null } }),
  },
  {
    name: 'hiding a field named by its object number',
    action: (_page, current) => ({
      type: 'hide',
      targets: [
        {
          kind: 'objectNumber',
          objectNumber:
            current.field.ref.kind === 'objectNumber' ? current.field.ref.objectNumber : 0,
        },
      ],
      hide: true,
    }),
  },
  {
    name: 'a reset of every field, said as all but none named',
    action: () => ({ type: 'reset-form', fields: null, exclude: true }),
  },
  {
    name: 'a reset of all but an empty list',
    action: () => ({ type: 'reset-form', fields: [], exclude: true }),
  },
  {
    name: 'a submit of an empty list',
    action: () => ({ type: 'submit-form', url: SUBMIT_URL, fields: [] }),
  },
  {
    name: 'a submit with every flag',
    action: () => ({
      type: 'submit-form',
      url: SUBMIT_URL,
      fields: [fieldNamed('a'), fieldNamed('b')],
      exclude: true,
      includeNoValueFields: true,
      format: 'fdf',
      method: 'get',
      submitCoordinates: true,
      includeAppendSaves: true,
      includeAnnotations: true,
      canonicalFormat: true,
      exclNonUserAnnots: true,
      exclFKey: true,
      embedForm: true,
    }),
  },
  { name: 'an empty script', action: () => script('') },
  { name: 'a script with a line break and a quote', action: () => script('var a = "x";\nrun(a);') },
  { name: 'a viewer command of another app', action: () => ({ type: 'named', name: 'Print' }) },
  { name: 'an empty list of next actions', action: () => ({ ...NEXT_PAGE, next: [] }) },
  {
    name: 'actions that run one after another',
    action: () => ({
      ...script('first();'),
      next: [NEXT_PAGE, { ...script('third();'), next: [RESET_ALL] }],
    }),
  },
];

const CREATES: readonly { name: string; draft: (page: PageRef, name: string) => FormFieldDraft }[] =
  [
    { name: 'text, as little as it takes', draft: text() },
    { name: 'text, in no group by name', draft: text({ groupId: null }) },
    {
      name: 'text, every setting',
      draft: text({
        defaultValue: 'Hi',
        maxLength: 8,
        multiline: true,
        comb: false,
        password: false,
        readOnly: true,
        required: true,
        noExport: true,
        alternateName: 'Your name',
        mappingName: 'name',
        groupId: 'buyer',
      }),
    },
    { name: 'text in a comb', draft: text({ maxLength: 6, comb: true }) },
    { name: 'text anyone fills in', draft: text({ assignment: { kind: 'anyone' } }) },
    {
      name: "text in a group's assignment",
      draft: text({ assignment: { kind: 'group', groupId: 'buyer' } }),
    },
    { name: 'text unassigned by name', draft: text({ assignment: { kind: 'unassigned' } }) },
    { name: 'text with a purpose', draft: text({ purpose: 'email' }) },
    { name: 'text with no purpose by name', draft: text({ purpose: null }) },
    { name: 'text with a placeholder', draft: text({ placeholder: 'NL12 ABCD 0123 4567 89' }) },
    {
      name: 'text with a placeholder in Hebrew and a purpose',
      draft: text({ placeholder: '\u05e9\u05dd \u05de\u05dc\u05d0', purpose: 'name' }),
    },
    { name: 'text with no placeholder by name', draft: text({ placeholder: null }) },
    {
      name: 'text with a date format',
      draft: text({ format: { kind: 'date', pattern: 'dd/mm/yyyy' }, purpose: 'date-signed' }),
    },
    { name: 'text with no format by name', draft: text({ format: null }) },
    {
      name: 'text, turned a quarter',
      draft: (page, name) => ({
        kind: 'text',
        name,
        widgets: [{ page, box: box(72, 500, 120, 24), rotation: 90 }],
      }),
    },
    {
      name: 'text, styled',
      draft: (page, name) => ({
        kind: 'text',
        name,
        widgets: [
          {
            page,
            rect: box(72),
            color: '#ff0000',
            interiorColor: '#eeeeee',
            strokeWidth: 2,
          },
        ],
      }),
    },
    { name: 'checkbox', draft: checkbox([undefined]) },
    {
      name: 'checkbox with a diamond, dashed',
      draft: (page, name) => ({
        kind: 'checkbox',
        name,
        widgets: [
          {
            page,
            rect: box(72, 600, 18, 18),
            checkStyle: 'diamond',
            borderStyle: 'dashed',
            dashArray: [1, 1],
          },
        ],
      }),
    },
    { name: 'checkbox, two widgets with their own export value', draft: checkbox(['On', 'On']) },
    {
      name: 'radio group',
      draft: radio(['x', 'y'], { radiosInUnison: true, noToggleToOff: true }),
    },
    { name: 'combo box with a default', draft: combo({ defaultValue: 'b', edit: true }) },
    {
      name: 'combo box with a time format',
      draft: combo({ edit: true, format: { kind: 'time', pattern: 'h:MM tt' } }),
    },
    {
      name: 'signature field with a purpose',
      draft: (page, name) => ({
        kind: 'signature',
        name,
        purpose: 'signature',
        widgets: [{ page, rect: box(72, 500, 160, 48) }],
      }),
    },
    {
      name: 'signature field with a placeholder',
      draft: (page, name) => ({
        kind: 'signature',
        name,
        placeholder: 'Sign here',
        widgets: [{ page, rect: box(72, 500, 160, 48) }],
      }),
    },
    {
      name: 'list box with a default out of order',
      draft: list({ multiSelect: true, defaultValue: ['c', 'a'] }),
    },
    {
      name: 'signature field',
      draft: (page, name) => ({
        kind: 'signature',
        name,
        widgets: [{ page, rect: box(72, 500, 160, 48) }],
      }),
    },
    {
      name: 'push button with a caption',
      draft: (page, name) => ({
        kind: 'pushbutton',
        name,
        widgets: [{ page, rect: box(72), caption: 'Go' }],
      }),
    },
    { name: 'image field', draft: button({ takesImage: true }) },
    { name: 'image field in two places', draft: button({ takesImage: true }, 2) },
    { name: 'push button that takes no image by name', draft: button({ takesImage: false }) },
    {
      name: 'image field whose widget does something on focus',
      draft: (page, name) => ({
        kind: 'pushbutton',
        name,
        takesImage: true,
        widgets: [{ page, rect: box(72), layout: 'image', actions: { focus: NEXT_PAGE } }],
      }),
    },
    {
      name: 'push button whose widget has actions on three events',
      draft: (page, name) => ({
        kind: 'pushbutton',
        name,
        widgets: [
          {
            page,
            rect: box(72),
            caption: 'Go',
            actions: { activate: RESET_ALL, focus: script('focused();'), mouseUp: NEXT_PAGE },
          },
        ],
      }),
    },
    {
      name: 'push button made an image field by its press script alone',
      draft: (page, name) => ({
        kind: 'pushbutton',
        name,
        widgets: [
          {
            page,
            rect: box(72),
            layout: 'image',
            actions: { activate: script(IMPORT_ICON_SCRIPT) },
          },
          {
            page,
            rect: box(202),
            layout: 'image',
            actions: { mouseUp: script(IMPORT_ICON_SCRIPT) },
          },
        ],
      }),
    },
    {
      name: 'text field whose widget goes to a page when entered',
      draft: (page, name) => ({
        kind: 'text',
        name,
        widgets: [
          {
            page,
            rect: box(72),
            actions: {
              cursorEnter: { type: 'goto', destination: { kind: 'fitH', page, y: 100 } },
              blur: TERMS,
            },
          },
        ],
      }),
    },
  ];

const value = (written: FormFieldValue): FormOp => ({ type: 'setValue', value: written });

const CASES: readonly PredictionCase[] = [
  // ── values ──
  { name: 'text: a value', draft: text(), op: value({ value: 'Hello' }) },
  {
    name: 'text: cut to its length',
    draft: text({ maxLength: 5 }),
    op: value({ value: 'Hello there' }),
  },
  {
    name: 'text: the same value again',
    draft: text(),
    before: [value({ value: 'Same' })],
    op: value({ value: 'Same' }),
  },
  {
    name: 'text: emptied',
    draft: text(),
    before: [value({ value: 'Gone' })],
    op: value({ value: null }),
  },
  { name: 'checkbox: checked', draft: checkbox([undefined]), op: value({ checked: true }) },
  {
    name: 'checkbox: unchecked',
    draft: checkbox([undefined]),
    before: [value({ checked: true })],
    op: value({ checked: false }),
  },
  {
    name: 'checkbox: two widgets check together',
    draft: checkbox(['On', 'On']),
    op: value({ checked: true }),
  },
  { name: 'checkbox: by its export value', draft: checkbox(['On']), op: value({ value: 'On' }) },
  { name: 'radio: a choice', draft: radio(['x', 'y']), op: value({ value: 'y' }) },
  {
    name: 'radio: another choice',
    draft: radio(['x', 'y']),
    before: [value({ value: 'x' })],
    op: value({ value: 'y' }),
  },
  {
    name: 'radio: cleared',
    draft: radio(['x', 'y']),
    before: [value({ value: 'x' })],
    op: value({ value: null }),
  },
  {
    name: 'radio: the same value twice, one checks',
    draft: radio(['x', 'x']),
    op: value({ value: 'x' }),
  },
  {
    name: 'radio: in unison, both check',
    draft: radio(['x', 'x'], { radiosInUnison: true }),
    op: value({ value: 'x' }),
  },
  { name: 'combo box: an option', draft: combo(), op: value({ value: 'b' }) },
  { name: 'combo box: free text', draft: combo({ edit: true }), op: value({ value: 'Durian' }) },
  {
    name: 'combo box: cleared',
    draft: combo(),
    before: [value({ value: 'b' })],
    op: value({ value: null }),
  },
  {
    name: 'list box: several, in option order',
    draft: list({ multiSelect: true }),
    op: value({ selectedValues: ['c', 'a'] }),
  },
  { name: 'list box: one', draft: list(), op: value({ selectedValues: ['b'] }) },
  {
    name: 'list box: cleared',
    draft: list(),
    before: [value({ selectedValues: ['b'] })],
    op: value({ selectedValues: [] }),
  },
  // ── reset ──
  {
    name: 'reset: text to its default',
    draft: text({ defaultValue: 'Start' }),
    before: [value({ value: 'Changed' })],
    op: { type: 'reset' },
  },
  {
    name: 'reset: text without a default',
    draft: text(),
    before: [value({ value: 'Changed' })],
    op: { type: 'reset' },
  },
  {
    name: 'reset: checkbox',
    draft: checkbox([undefined]),
    before: [value({ checked: true })],
    op: { type: 'reset' },
  },
  {
    name: 'reset: radio',
    draft: radio(['x', 'y']),
    before: [value({ value: 'y' })],
    op: { type: 'reset' },
  },
  {
    name: 'reset: combo box to its default',
    draft: combo({ defaultValue: 'c' }),
    before: [value({ value: 'a' })],
    op: { type: 'reset' },
  },
  {
    name: 'reset: list box to its default',
    draft: list({ multiSelect: true, defaultValue: ['a', 'c'] }),
    before: [value({ selectedValues: ['b'] })],
    op: { type: 'reset' },
  },
  {
    name: 'reset: list box without a default',
    draft: list(),
    before: [value({ selectedValues: ['b'] })],
    op: { type: 'reset' },
  },
  // ── display ──
  { name: 'display: hidden', draft: text(), op: { type: 'display', display: 'hidden' } },
  { name: 'display: not printed', draft: text(), op: { type: 'display', display: 'noPrint' } },
  {
    name: 'display: printed, not shown',
    draft: text(),
    op: { type: 'display', display: 'noView' },
  },
  {
    name: 'display: shown again',
    draft: text(),
    before: [{ type: 'display', display: 'hidden' }],
    op: { type: 'display', display: 'visible' },
  },
  // ── settings ──
  { name: 'update: renamed', draft: text(), op: { type: 'update', patch: { name: 'renamed' } } },
  {
    name: 'update: flags',
    draft: text(),
    op: { type: 'update', patch: { required: true, readOnly: true, multiline: true } },
  },
  {
    name: 'update: a length limit',
    draft: text(),
    op: { type: 'update', patch: { maxLength: 4 } },
  },
  {
    name: 'update: the length limit cleared',
    draft: text({ maxLength: 4 }),
    op: { type: 'update', patch: { maxLength: null } },
  },
  {
    name: 'update: a text default',
    draft: text(),
    op: { type: 'update', patch: { defaultValue: 'Default' } },
  },
  {
    name: 'update: the text default cleared',
    draft: text({ defaultValue: 'Default' }),
    op: { type: 'update', patch: { defaultValue: null } },
  },
  {
    name: 'update: tooltip and mapping name',
    draft: text(),
    op: { type: 'update', patch: { alternateName: 'Tip', mappingName: 'map' } },
  },
  {
    name: 'update: tooltip cleared',
    draft: text({ alternateName: 'Tip' }),
    op: { type: 'update', patch: { alternateName: null } },
  },
  {
    name: 'update: another group',
    draft: text({ groupId: 'buyer' }),
    op: { type: 'update', patch: { groupId: 'seller' } },
  },
  {
    name: 'update: out of its group',
    draft: text({ groupId: 'buyer' }),
    op: { type: 'update', patch: { groupId: null } },
  },
  {
    name: 'update: into a group from none',
    draft: text(),
    op: { type: 'update', patch: { groupId: 'buyer' } },
  },
  {
    name: 'update: for anyone',
    draft: text(),
    op: { type: 'update', patch: { assignment: { kind: 'anyone' } } },
  },
  {
    name: 'update: from a group to anyone',
    draft: text({ groupId: 'buyer' }),
    op: { type: 'update', patch: { assignment: { kind: 'anyone' } } },
  },
  {
    name: 'update: from anyone to a group',
    draft: text({ assignment: { kind: 'anyone' } }),
    op: { type: 'update', patch: { assignment: { kind: 'group', groupId: 'buyer' } } },
  },
  {
    name: 'update: from a group to unassigned',
    draft: text({ groupId: 'buyer' }),
    op: { type: 'update', patch: { assignment: { kind: 'unassigned' } } },
  },
  {
    name: 'update: a group for a field anyone fills in, by the groupId shorthand',
    draft: text({ assignment: { kind: 'anyone' } }),
    op: { type: 'update', patch: { groupId: 'buyer' } },
  },
  {
    name: 'update: no group for a field anyone fills in, by the groupId shorthand',
    draft: text({ assignment: { kind: 'anyone' } }),
    op: { type: 'update', patch: { groupId: null } },
  },
  {
    name: 'update: the assignment a field has',
    draft: text({ assignment: { kind: 'anyone' } }),
    op: { type: 'update', patch: { assignment: { kind: 'anyone' } } },
  },
  {
    name: 'update: anyone, and something else',
    draft: text({ assignment: { kind: 'anyone' } }),
    op: { type: 'update', patch: { required: true } },
  },
  {
    name: 'update: a purpose',
    draft: text(),
    op: { type: 'update', patch: { purpose: 'organization-title' } },
  },
  {
    name: 'update: another purpose',
    draft: text({ purpose: 'name' }),
    op: { type: 'update', patch: { purpose: 'email' } },
  },
  {
    name: 'update: the purpose taken away',
    draft: text({ purpose: 'name' }),
    op: { type: 'update', patch: { purpose: null } },
  },
  {
    name: 'update: a placeholder',
    draft: text(),
    op: { type: 'update', patch: { placeholder: 'name@example.com' } },
  },
  {
    name: 'update: another placeholder, beside a purpose',
    draft: text({ placeholder: 'name@example.com', purpose: 'email' }),
    op: { type: 'update', patch: { placeholder: '\u{1f642} \u05d3\u05d5\u05d0\u05e8' } },
  },
  {
    name: 'update: the placeholder taken away',
    draft: text({ placeholder: 'name@example.com' }),
    op: { type: 'update', patch: { placeholder: null } },
  },
  {
    name: 'update: a date format',
    draft: text(),
    op: { type: 'update', patch: { format: { kind: 'date', pattern: 'yyyy-mm-dd' } } },
  },
  {
    name: 'update: a time format in place of a date format',
    draft: text({ format: { kind: 'date', pattern: 'yyyy-mm-dd' } }),
    op: { type: 'update', patch: { format: { kind: 'time', pattern: 'HH:MM' } } },
  },
  {
    name: 'update: the format a field already has',
    draft: text({ format: { kind: 'date', pattern: 'yyyy-mm-dd' } }),
    op: { type: 'update', patch: { format: { kind: 'date', pattern: 'yyyy-mm-dd' } } },
  },
  {
    name: 'update: the format removed',
    draft: text({ format: { kind: 'date', pattern: 'yyyy-mm-dd' } }),
    op: { type: 'update', patch: { format: null } },
  },
  {
    name: 'update: no format, for a field without one',
    draft: text(),
    op: { type: 'update', patch: { format: null } },
  },
  {
    name: "update: a dropdown's format",
    draft: combo({ edit: true }),
    op: { type: 'update', patch: { format: { kind: 'date', pattern: 'd-mmm-yy' } } },
  },
  {
    name: 'update: radios in unison',
    draft: radio(['x', 'y']),
    op: { type: 'update', patch: { radiosInUnison: true } },
  },
  {
    name: 'update: new options keep the selection',
    draft: combo(),
    before: [value({ value: 'b' })],
    op: {
      type: 'update',
      patch: {
        options: [
          { label: 'B', value: 'b' },
          { label: 'D', value: 'd' },
        ],
      },
    },
  },
  {
    name: 'update: new options drop the selection',
    draft: list({ multiSelect: true, defaultValue: ['a'] }),
    before: [value({ selectedValues: ['a', 'c'] })],
    op: {
      type: 'update',
      patch: {
        options: [
          { label: 'C', value: 'c' },
          { label: 'D', value: 'd' },
        ],
      },
    },
  },
  {
    name: 'update: an editable dropdown keeps its free text',
    draft: combo({ edit: true }),
    before: [value({ value: 'Durian' })],
    op: { type: 'update', patch: { options: [{ label: 'D', value: 'd' }] } },
  },
  {
    name: 'update: a list default',
    draft: list({ multiSelect: true }),
    op: { type: 'update', patch: { defaultValue: ['c', 'b'] } },
  },
  // ── widgets ──
  {
    name: 'update: a button made an image field, in each of its places',
    draft: button({}, 2),
    op: { type: 'update', patch: { takesImage: true } },
  },
  {
    name: 'update: an image field made a button',
    draft: button({ takesImage: true }, 2),
    op: { type: 'update', patch: { takesImage: false } },
  },
  {
    name: 'update: the fact a push button already has',
    draft: button({ takesImage: true }),
    op: { type: 'update', patch: { takesImage: true, required: true } },
  },
  {
    name: 'update: no image for a button that takes none',
    draft: button(),
    op: { type: 'update', patch: { takesImage: false } },
  },
  {
    name: 'update: an image field renamed stays one',
    draft: button({ takesImage: true }),
    op: { type: 'update', patch: { name: 'renamed_photo' } },
  },
  {
    name: 'widget: an underline border',
    draft: text(),
    op: { type: 'updateWidget', patch: { borderStyle: 'underline' } },
  },
  {
    name: 'widget: dashed, with a pattern',
    draft: text(),
    op: { type: 'updateWidget', patch: { borderStyle: 'dashed', dashArray: [2, 1] } },
  },
  {
    name: 'widget: a new border style keeps the width',
    draft: text(),
    before: [{ type: 'updateWidget', patch: { borderStyle: 'solid', strokeWidth: 3 } }],
    op: { type: 'updateWidget', patch: { borderStyle: 'dashed' } },
  },
  {
    name: 'widget: a new width keeps the border style',
    draft: text(),
    before: [{ type: 'updateWidget', patch: { borderStyle: 'dashed' } }],
    op: { type: 'updateWidget', patch: { strokeWidth: 3 } },
  },
  {
    name: 'widget: a checkbox with a cross',
    draft: checkbox([undefined]),
    op: { type: 'updateWidget', patch: { checkStyle: 'cross' } },
  },
  {
    name: "widget: a radio button's square",
    draft: radio(['x', 'y']),
    op: { type: 'updateWidget', patch: { checkStyle: 'square' } },
  },
  {
    name: "widget: back to the family's own symbol",
    draft: checkbox([undefined]),
    before: [{ type: 'updateWidget', patch: { checkStyle: 'star' } }],
    op: { type: 'updateWidget', patch: { checkStyle: null } },
  },
  {
    name: 'widget: moved',
    draft: text(),
    op: { type: 'updateWidget', patch: { box: box(200, 300) } },
  },
  {
    name: 'widget: resized',
    draft: text(),
    op: { type: 'updateWidget', patch: { box: box(72, 600, 200, 40) } },
  },
  {
    name: 'widget: a quarter turn stands it on its side',
    draft: text(),
    op: { type: 'updateWidget', patch: { rotation: 90 } },
  },
  {
    name: 'widget: moved while turned',
    draft: text(),
    before: [{ type: 'updateWidget', patch: { rotation: 270 } }],
    op: { type: 'updateWidget', patch: { box: box(150, 400) } },
  },
];

/** A widget's actions: every type a write makes, and how a patch of them is read. */
const ACTION_CASES: readonly PredictionCase[] = [
  ...WRITTEN_ACTIONS.map(
    ({ name, action }): PredictionCase => ({
      name: `actions: ${name}, on a press`,
      draft: button(),
      op: (page, current) => actions({ activate: action(page, current) }),
    }),
  ),
  {
    name: 'actions: one on every event of a widget',
    draft: text(),
    op: actions({
      activate: script('activate();'),
      cursorEnter: script('cursorEnter();'),
      cursorExit: script('cursorExit();'),
      mouseDown: script('mouseDown();'),
      mouseUp: script('mouseUp();'),
      focus: script('focus();'),
      blur: script('blur();'),
      pageOpen: script('pageOpen();'),
      pageClose: script('pageClose();'),
      pageVisible: script('pageVisible();'),
      pageInvisible: script('pageInvisible();'),
    }),
  },
  {
    name: 'actions: one event written, another kept',
    draft: text(),
    before: [actions({ activate: NEXT_PAGE, focus: script('focused();') })],
    op: actions({ focus: TERMS }),
  },
  {
    name: 'actions: an event written over what it had',
    draft: text(),
    before: [actions({ activate: NEXT_PAGE, focus: script('focused();') })],
    op: actions({ activate: RESET_ALL, blur: script('left();') }),
  },
  {
    name: 'actions: one event emptied, another kept',
    draft: text(),
    before: [actions({ activate: NEXT_PAGE, focus: script('focused();') })],
    op: actions({ activate: null }),
  },
  {
    name: 'actions: the last event emptied reads as none',
    draft: text(),
    before: [actions({ activate: NEXT_PAGE })],
    op: actions({ activate: null }),
  },
  {
    name: 'actions: an event emptied that held nothing',
    draft: text(),
    op: actions({ blur: null }),
  },
  {
    name: 'actions: every one removed',
    draft: text(),
    before: [actions({ activate: NEXT_PAGE, focus: script('focused();') })],
    op: actions(null),
  },
  {
    name: 'actions: none to remove',
    draft: text(),
    op: actions(null),
  },
  {
    name: 'actions: as they read, sent back beside another change',
    draft: text(),
    before: [actions({ activate: NEXT_PAGE, focus: script('focused();') })],
    op: (_page, current) => ({
      type: 'updateWidget',
      patch: { actions: current.widgets[0]!.actions, interiorColor: '#eeeeee' },
    }),
  },
  // A push button takes an image by its widgets' press, so the press a widget
  // update leaves decides the field's fact.
  {
    name: 'actions: an image field whose press is written by hand is a button',
    draft: button({ takesImage: true }),
    op: actions({ activate: NEXT_PAGE }),
  },
  {
    name: 'actions: a button given the import script as its press is an image field',
    draft: button(),
    op: actions({ activate: script(IMPORT_ICON_SCRIPT) }),
  },
  {
    name: 'actions: an image field stays one when another event is written',
    draft: button({ takesImage: true }),
    op: actions({ focus: script('focused();') }),
  },
  {
    name: 'actions: an image field with its press emptied is a button',
    draft: button({ takesImage: true }),
    op: actions({ activate: null }),
  },
  {
    name: 'actions: an image field with every action removed is a button',
    draft: button({ takesImage: true }),
    op: actions(null),
  },
];

/** A widget added to a field (`forms.addWidget`), with the actions its placement names. */
const ADDED_WIDGETS: readonly AddedWidgetCase[] = [
  {
    name: 'with actions on two events',
    draft: text(),
    placement: (page) => ({
      page,
      rect: box(72, 540),
      actions: { activate: NEXT_PAGE, blur: script('left();') },
    }),
  },
  {
    name: 'with none, beside a widget that has some',
    draft: text(),
    before: [actions({ activate: NEXT_PAGE })],
    placement: (page) => ({ page, rect: box(72, 540) }),
  },
  {
    name: 'of an image field: it gets the press script',
    draft: button({ takesImage: true }),
    placement: (page) => ({ page, rect: box(72, 540), layout: 'image' }),
  },
  {
    name: 'of an image field, with an action on focus beside the press script',
    draft: button({ takesImage: true }),
    placement: (page) => ({
      page,
      rect: box(72, 540),
      layout: 'image',
      actions: { focus: script('focused();') },
    }),
  },
  {
    name: 'of an image field, with a press of its own: the field is a button',
    draft: button({ takesImage: true }),
    placement: (page) => ({
      page,
      rect: box(72, 540),
      layout: 'image',
      actions: { activate: NEXT_PAGE },
    }),
  },
  {
    name: 'of a button: no press script',
    draft: button(),
    placement: (page) => ({ page, rect: box(72, 540), layout: 'image' }),
  },
];

/** A write the engine refuses: the prediction refuses it too, with the same code. */
const REFUSALS: readonly PredictionCase[] = [
  { name: 'a text field takes no checked', draft: text(), op: value({ checked: true }) },
  { name: 'a value no option has', draft: combo(), op: value({ value: 'zzz' }) },
  {
    name: 'two values for a single list',
    draft: list(),
    op: value({ selectedValues: ['a', 'b'] }),
  },
  {
    name: 'repeated values',
    draft: list({ multiSelect: true }),
    op: value({ selectedValues: ['a', 'a'] }),
  },
  { name: 'an export value no button has', draft: radio(['x', 'y']), op: value({ value: 'z' }) },
  {
    name: 'clearing a radio group that must keep a choice',
    draft: radio(['x', 'y'], { noToggleToOff: true }),
    before: [value({ value: 'x' })],
    op: value({ value: null }),
  },
  {
    name: 'a text widget takes no check style',
    draft: text(),
    op: { type: 'updateWidget', patch: { checkStyle: 'cross' } },
  },
  {
    name: 'a signature field holds no value',
    draft: (page, name) => ({ kind: 'signature', name, widgets: [{ page, rect: box(72) }] }),
    op: value({ value: 'x' }),
  },
  {
    name: 'a purpose with space around it',
    draft: text(),
    op: { type: 'update', patch: { purpose: ' email ' } },
  },
  {
    name: 'a placeholder with space around it',
    draft: text(),
    op: { type: 'update', patch: { placeholder: ' name@example.com ' } },
  },
  {
    name: 'an assignment and a groupId in one update',
    draft: text(),
    op: { type: 'update', patch: { groupId: 'buyer', assignment: { kind: 'anyone' } } },
  },
  {
    name: 'a group with an empty id',
    draft: text(),
    op: { type: 'update', patch: { assignment: { kind: 'group', groupId: '' } } },
  },
  {
    name: 'a signature field for anyone',
    draft: (page, name) => ({ kind: 'signature', name, widgets: [{ page, rect: box(72) }] }),
    op: { type: 'update', patch: { assignment: { kind: 'anyone' } } },
  },
  {
    name: "a group's signature field for anyone",
    draft: (page, name) => ({
      kind: 'signature',
      name,
      groupId: 'buyer',
      widgets: [{ page, rect: box(72) }],
    }),
    op: { type: 'update', patch: { assignment: { kind: 'anyone' } } },
  },
  {
    name: 'a pattern with a letter group of its own',
    draft: text(),
    op: { type: 'update', patch: { format: { kind: 'date', pattern: 'dddd, mmmm d' } } },
  },
  {
    name: 'a pattern that would end its script',
    draft: text(),
    op: { type: 'update', patch: { format: { kind: 'date', pattern: 'd");app.alert("m' } } },
  },
  {
    name: 'an image field whose widget already does something on a press',
    draft: (page, name) => ({
      kind: 'pushbutton',
      name,
      widgets: [
        { page, rect: box(72), actions: { activate: { type: 'named', name: 'NextPage' } } },
      ],
    }),
    op: { type: 'update', patch: { takesImage: true } },
  },
  {
    name: 'an image field with no widget',
    draft: (_page, name) => ({ kind: 'pushbutton', name }),
    op: { type: 'update', patch: { takesImage: true } },
  },
  {
    name: 'a text field that takes an image',
    draft: text(),
    op: { type: 'update', patch: { takesImage: true } as FormFieldPatch },
  },
  {
    name: 'a format beside a script for the same event',
    draft: text(),
    op: {
      type: 'update',
      patch: {
        format: { kind: 'date', pattern: 'dd/mm/yyyy' },
        actions: { keystroke: { type: 'javascript', script: 'event.rc = true;' } },
      },
    },
  },
];

/**
 * What a form op leaves, predicted (`forms/predict.ts`): each op of every
 * kind run against a fresh field, and the field and its widgets' rows the
 * engine reads back compared with the prediction, field by field. What the
 * engine stamps on a write (dates, who filled it in), its fonts from the
 * document's default appearance and the names it mints are left out.
 */
export function runFormPredictionConformance(
  runner: ConformanceTestRunner,
  options: FormPredictionConformanceOptions,
): void {
  const { describe, test, beforeAll, afterAll, expect } = runner;

  describe(`form prediction conformance: ${options.label}`, () => {
    let engine: Engine;
    let doc: DocumentHandle;
    let page: PageRef;
    let named = 0;

    beforeAll(async () => {
      engine = await options.makeEngine();
      doc = await options.open(engine);
      const { pages } = await doc.pages.list();
      page = toPageRef(pages[0]!.ref.objectNumber);
    });

    afterAll(async () => {
      if (doc) await doc.close();
      if (engine) await engine.destroy();
    });

    /** The field `ref` names and its widgets' rows, as a read gives them now. */
    const read = async (ref: FormFieldRef): Promise<FieldWithWidgets> => {
      const snapshot = await doc.forms.list();
      const field = snapshot.fields.find((candidate) => sameRef(candidate.ref, ref));
      if (!field) throw new Error(`no field ${JSON.stringify(ref)}`);
      return { field, widgets: rowsOf(field, snapshot.widgets) };
    };

    const run = async (ref: FormFieldRef, op: FormOp): Promise<void> => {
      switch (op.type) {
        case 'setValue':
          await doc.forms.setValue(ref, op.value);
          return;
        case 'reset':
          await doc.forms.reset([ref]);
          return;
        case 'display':
          await doc.apply({ ops: [{ type: 'forms.setDisplay', field: ref, display: op.display }] });
          return;
        case 'update':
          await doc.forms.update(ref, op.patch);
          return;
        case 'updateWidget': {
          const widget = (await read(ref)).widgets[0]!;
          await doc.forms.updateWidget(widget.ref, op.patch);
          return;
        }
      }
    };

    const predict = (current: FieldWithWidgets, op: FormOp): FieldWithWidgets => {
      switch (op.type) {
        case 'setValue':
          return fieldAfterValue(current, op.value);
        case 'reset':
          return fieldAfterReset(current);
        case 'display':
          return { ...current, widgets: widgetsAfterDisplay(current.widgets, op.display) };
        case 'update':
          return formFieldAfter(current, op.patch);
        case 'updateWidget': {
          const widgets = current.widgets.map((row, at) =>
            at === 0 ? widgetAfterPatch(row, op.patch) : row,
          );
          return { field: withFactOfRows(current.field, widgets), widgets };
        }
      }
    };

    /** The op a case names, made from the field as it reads when it needs it. */
    const opOf = (scenario: PredictionCase, current: FieldWithWidgets): FormOp =>
      typeof scenario.op === 'function' ? scenario.op(page, current) : scenario.op;

    for (const scenario of CREATES) {
      test(`create: ${scenario.name}`, async () => {
        const draft = scenario.draft(page, `created_${named++}`);
        const { field: created } = await doc.forms.create(draft);
        const actual = await read(created.ref);
        // What the draft can't say: the numbers, names and attribution the engine gives.
        const predicted = formFieldOfDraft(draft, {
          objectNumber: created.ref.kind === 'objectNumber' ? created.ref.objectNumber : 0,
          widgets: actual.widgets.map((row) => row.ref as AnnotationRef),
          widgetNames: actual.widgets.map((row) => row.nm ?? ''),
          createdBy: actual.field.createdBy,
          createdAt: actual.field.createdAt,
        });
        expect(differences(predicted, actual)).toEqual([]);
      });
    }

    for (const scenario of REFUSALS) {
      test(`refused: ${scenario.name}`, async () => {
        const { field: created } = await doc.forms.create(scenario.draft(page, `field_${named++}`));
        for (const op of scenario.before ?? []) await run(created.ref, op);
        const current = await read(created.ref);
        const op = opOf(scenario, current);
        const predicted = codeOf(() => predict(current, op));
        const actual = await run(created.ref, op).then(
          () => 'applied',
          (error: unknown) => (error as { code?: string }).code ?? 'unknown',
        );
        expect(predicted).toBe(actual);
        expect(actual === 'applied').toBe(false);
      });
    }

    for (const scenario of [...CASES, ...ACTION_CASES]) {
      test(scenario.name, async () => {
        const { field: created } = await doc.forms.create(scenario.draft(page, `field_${named++}`));
        for (const op of scenario.before ?? []) await run(created.ref, op);
        const current = await read(created.ref);
        const op = opOf(scenario, current);
        const predicted = predict(current, op);
        await run(created.ref, op);
        const actual = await read(created.ref);
        expect(differences(predicted, actual)).toEqual([]);
      });
    }

    for (const scenario of ADDED_WIDGETS) {
      test(`a widget added ${scenario.name}`, async () => {
        const { field: created } = await doc.forms.create(scenario.draft(page, `field_${named++}`));
        for (const op of scenario.before ?? []) await run(created.ref, op);
        const current = await read(created.ref);
        const placement = scenario.placement(page);
        await doc.forms.addWidget(created.ref, placement);
        const actual = await read(created.ref);
        const added = actual.widgets[actual.widgets.length - 1]!;
        // The new widget as a create of a field of that kind places it. An image
        // field's gets the press script, as the engine places it.
        const takesImage = current.field.kind === 'pushbutton' && current.field.takesImage;
        const made = formFieldOfDraft(
          {
            kind: current.field.kind,
            name: current.field.name,
            widgets: [
              takesImage
                ? { ...placement, actions: imageFieldWidgetActions(placement.actions) }
                : placement,
            ],
          } as FormFieldDraft,
          {
            objectNumber: created.ref.kind === 'objectNumber' ? created.ref.objectNumber : 0,
            // What the placement can't say: the number and the name the engine gives.
            widgets: [added.ref as AnnotationRef],
            widgetNames: [added.nm ?? ''],
          },
        );
        const widgets = [...current.widgets, ...made.widgets];
        const field = {
          ...current.field,
          widgets: [...current.field.widgets, ...made.field.widgets],
        } as FormField;
        const predicted = { field: withFactOfRows(field, widgets), widgets };
        expect(differences(predicted, actual)).toEqual([]);
      });
    }
  });
}

/**
 * `field` with the fact its widgets' rows give it: a push button takes an
 * image when every widget's press is the import-icon script. A widget's
 * actions are its row's, so a write of them moves the field's fact with no
 * write to the field.
 */
function withFactOfRows(field: FormField, widgets: readonly WidgetAnnotation[]): FormField {
  if (field.kind !== 'pushbutton') return field;
  const takesImage = takesImageOf(widgets.map((row) => row.actions));
  return field.takesImage === takesImage ? field : { ...field, takesImage };
}

/** The code `run` refuses with, or `'applied'`. */
function codeOf(run: () => unknown): string {
  try {
    run();
    return 'applied';
  } catch (error) {
    return (error as { code?: string }).code ?? 'unknown';
  }
}

const sameRef = (left: FormFieldRef, right: FormFieldRef): boolean =>
  left.kind === 'objectNumber' && right.kind === 'objectNumber'
    ? left.objectNumber === right.objectNumber
    : left.kind === 'fqn' && right.kind === 'fqn' && left.name === right.name;

/** The rows of a field's widgets, in the field's widget order. */
function rowsOf(field: FormField, rows: readonly WidgetAnnotation[]): WidgetAnnotation[] {
  return field.widgets.flatMap((widget) => {
    const row = rows.find(
      (candidate) =>
        candidate.ref.kind === 'objectNumber' && candidate.ref.objectNumber === widget.objectNumber,
    );
    return row ? [row] : [];
  });
}

/**
 * What a prediction leaves as it was: what the engine stamps on every write
 * (dates, who filled a field in), the fonts a widget reads from the
 * document's default appearance, and the name the engine mints.
 */
const UNPREDICTED = new Set([
  'modifiedAt',
  'modifiedBy',
  'filledBy',
  'filledByName',
  'filledAt',
  'fontFamily',
  'fontSize',
  'fontColor',
]);

/** Where the prediction and the read differ, by path; numbers within a thousandth of a point. */
function differences(
  predicted: FieldWithWidgets,
  actual: FieldWithWidgets,
): { path: string; predicted: unknown; actual: unknown }[] {
  const found: { path: string; predicted: unknown; actual: unknown }[] = [];
  const walk = (left: unknown, right: unknown, path: string): void => {
    if (typeof left === 'number' && typeof right === 'number') {
      if (Math.abs(left - right) > 1e-3) found.push({ path, predicted: left, actual: right });
      return;
    }
    if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
      if (left !== right) found.push({ path, predicted: left, actual: right });
      return;
    }
    if (Array.isArray(left) !== Array.isArray(right)) {
      found.push({ path, predicted: left, actual: right });
      return;
    }
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of keys) {
      if (UNPREDICTED.has(key)) continue;
      walk(
        (left as Record<string, unknown>)[key],
        (right as Record<string, unknown>)[key],
        `${path}.${key}`,
      );
    }
  };
  walk(predicted, actual, '');
  return found;
}
