import { describe, expect, test } from 'vitest';
import type { WidgetAnnotation } from '../../src/annotation/kinds/widget';
import type { PdfActionNode, PdfActionTree } from '../../src/dto/PdfAction';
import { EngineError } from '../../src/errors/EngineError';
import { EngineErrorCode } from '../../src/errors/EngineErrorCode';
import type { FormField } from '../../src/forms/field';
import type { FormSnapshot } from '../../src/forms/snapshot';
import type { FormFieldRef } from '../../src/identity/FormFieldRef';
import { toPageRef } from '../../src/identity/PageRef';
import { DEFAULT_BUNDLE_LIMITS } from '../../src/transfer/bundleLimits';
import type { FormBundle } from '../../src/transfer/FormBundle';
import { formExportRowsOf } from '../../src/transfer/formExport';
import { planFormImport, planFormValuesImport } from '../../src/transfer/planFormImport';
import { FormTransfer } from '../../src/transfer/FormTransfer';

const page = toPageRef(3);
const size = { width: 300, height: 300 };
const refOf = (objectNumber: number): FormFieldRef => ({ kind: 'objectNumber', objectNumber });
const widgetRef = (objectNumber: number) => ({ kind: 'objectNumber', page, objectNumber }) as const;

/** A node's own data: every member but its `/Next` and raw `/S`. */
type NodeData = PdfActionNode extends infer Node
  ? Node extends PdfActionNode
    ? Omit<Node, 'next' | 'subtype'>
    : never
  : never;

const tree = (node: NodeData): PdfActionTree =>
  ({
    root: { subtype: '', next: [], ...node },
    incomplete: false,
    warnings: [],
  }) as PdfActionTree;

/** A text field as a read returns it, with one widget per number in `widgets`. */
function textField(
  name: string,
  objectNumber: number,
  widgets: number[],
  fields: Record<string, unknown> = {},
): FormField {
  return {
    ref: refOf(objectNumber),
    name,
    kind: 'text',
    origin: 'acroform',
    readOnly: false,
    required: false,
    noExport: false,
    alternateName: null,
    mappingName: null,
    valueEntry: { kind: 'scalar', value: `${name} value` },
    defaultValueEntry: { kind: 'none' },
    assignment: { kind: 'unassigned' },
    lockedBy: null,
    purpose: null,
    placeholder: null,
    createdBy: 'alice',
    createdAt: '2026-10-08T10:42:00Z',
    filledBy: 'alice',
    filledByName: 'Alice',
    filledAt: '2026-10-08T10:43:00Z',
    importedBy: null,
    value: `${name} value`,
    defaultValue: '',
    maxLength: null,
    multiline: false,
    password: false,
    comb: false,
    format: null,
    widgets: widgets.map((number) => ({ ref: widgetRef(number), objectNumber: number, page })),
    ...fields,
  } as unknown as FormField;
}

/** A widget row as a read returns it. */
function widgetRow(
  objectNumber: number,
  field: FormFieldRef,
  fields: Record<string, unknown> = {},
) {
  return {
    subtype: 'widget',
    ref: widgetRef(objectNumber),
    page,
    field,
    rect: { x: 20, y: 20, width: 120, height: 24 },
    strokeWidth: 1,
    borderStyle: 'solid',
    textAlign: 'left',
    color: '#000000',
    interiorColor: null,
    fontFamily: 'helvetica',
    fontSize: 12,
    fontColor: '#000000',
    caption: null,
    layout: null,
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
    ...fields,
  } as unknown as WidgetAnnotation;
}

function bundleOf(
  fields: FormField[],
  widgets: WidgetAnnotation[],
  calculationOrder: FormFieldRef[] = [],
): FormBundle {
  return {
    format: 'embedpdf/form',
    version: 1,
    pages: [{ page, position: 0, size }],
    fields: fields.map((data) => ({ data })),
    widgets: widgets.map((data) => ({ data, resources: {} })),
    calculationOrder,
    resources: {},
  };
}

const target = [{ page, position: 0 }];

function plan(
  bundle: FormBundle,
  options: { taken?: string[]; mayScript?: boolean; values?: boolean } = {},
) {
  return planFormImport({
    bundle,
    target,
    nameTaken: (name) => (options.taken ?? []).includes(name),
    mayScript: options.mayScript ?? true,
    values: options.values ?? true,
  });
}

describe('planFormImport', () => {
  test("a create carries the field's placeholder, and leaves out one no write takes", () => {
    const hinted = textField('iban', 10, [11], { placeholder: 'NL12 ABCD 0123 4567 89' });
    const plain = textField('plain', 12, [13]);
    // An entry another tool left, with space around it: a create would refuse it.
    const padded = textField('padded', 14, [15], { placeholder: ' padded ' });
    const { creates, dropped } = plan(
      bundleOf(
        [hinted, plain, padded],
        [widgetRow(11, hinted.ref), widgetRow(13, plain.ref), widgetRow(15, padded.ref)],
      ),
    );
    expect(dropped).toEqual([]);
    expect(creates.map((create) => [create.draft.name, create.draft.placeholder])).toEqual([
      ['iban', 'NL12 ABCD 0123 4567 89'],
      ['plain', undefined],
      ['padded', undefined],
    ]);
    // It is the author's text, never the value the create sets.
    expect(creates[0]!.value).toEqual({ value: 'iban value' });
  });

  test('makes a create per field, with its widgets placed and its value', () => {
    const name = textField('customer.name', 10, [11]);
    const { creates, dropped } = plan(bundleOf([name], [widgetRow(11, name.ref)]));
    expect(dropped).toEqual([]);
    expect(creates).toHaveLength(1);
    expect(creates[0]).toMatchObject({
      field: 0,
      widgets: [0],
      value: { value: 'customer.name value' },
      draft: {
        kind: 'text',
        name: 'customer.name',
        widgets: [{ page, rect: { x: 20, y: 20, width: 120, height: 24 }, fontSize: 12 }],
      },
    });
    expect(creates[0]!.flags).toEqual([expect.objectContaining({ print: true, hidden: false })]);
    expect(
      plan(bundleOf([name], [widgetRow(11, name.ref)]), { values: false }).creates[0],
    ).not.toHaveProperty('value');
  });

  test('leaves out a taken name, a name the bundle names twice, an unknown kind, a widget without its field', () => {
    const a = textField('a', 10, [11]);
    const again = textField('a', 20, [21]);
    const taken = textField('taken', 30, []);
    const unknown = { ...textField('odd', 40, []), kind: 'unknown' } as FormField;
    const { creates, dropped } = plan(
      bundleOf(
        [a, again, taken, unknown],
        [widgetRow(11, a.ref), widgetRow(21, again.ref), widgetRow(99, refOf(98))],
      ),
      { taken: ['taken'] },
    );
    expect(creates.map((create) => create.draft.name)).toEqual(['a']);
    expect(dropped).toEqual([
      { ref: again.ref, reason: 'name-conflict' },
      { ref: taken.ref, reason: 'name-conflict' },
      { ref: unknown.ref, reason: 'unsupported-kind' },
      { ref: refOf(98), widget: widgetRef(99), reason: 'no-field' },
    ]);
  });

  test("without doc.forms.script, leaves out scripts, submits and links, and keeps the view's own actions", () => {
    const field = textField('total', 10, [11], {
      actions: { calculate: tree({ type: 'javascript', script: 'event.value = 1;' }) },
    });
    const row = widgetRow(11, field.ref, {
      actions: {
        activate: tree({ type: 'uri', uri: 'https://example.com', isMap: false }),
        focus: tree({ type: 'reset-form', fields: null, exclude: false }),
      },
    });
    const bundle = bundleOf([field], [row], [field.ref]);
    const { creates, dropped, calculationOrder } = plan(bundle, { mayScript: false });
    expect(dropped).toEqual([
      { ref: field.ref, field: 'actions.calculate', reason: 'script-not-allowed' },
      { ref: field.ref, widget: row.ref, field: 'actions.activate', reason: 'script-not-allowed' },
    ]);
    expect(creates[0]!.draft.actions).toBeUndefined();
    expect(creates[0]!.draft.widgets![0]!.actions).toEqual({
      focus: { type: 'reset-form', fields: null, exclude: false },
    });
    // Without its calculate script, the copy has no place in the order.
    expect(calculationOrder).toEqual([]);
    expect(plan(bundle).calculationOrder).toEqual([0]);
  });

  test('an image field travels as the fact: no right to write scripts, and the script written once', () => {
    const imports = tree({ type: 'javascript', script: 'event.target.buttonImportIcon();' });
    const button = (name: string, number: number, widgets: number[], takesImage?: boolean) =>
      ({
        ...textField(name, number, widgets),
        kind: 'pushbutton',
        valueEntry: { kind: 'none' },
        hasImage: false,
        ...(takesImage === undefined ? {} : { takesImage }),
      }) as unknown as FormField;
    const photo = button('photo', 10, [11, 12], true);
    // Exported by a version older than the fact: the rows say it.
    const older = button('older', 20, [21]);
    const half = button('half', 30, [31, 32], false);
    const bundle = bundleOf(
      [photo, older, half],
      [
        widgetRow(11, photo.ref, { actions: { activate: imports }, layout: 'image' }),
        widgetRow(12, photo.ref, { actions: { mouseUp: imports }, layout: 'image' }),
        widgetRow(21, older.ref, { actions: { activate: imports }, layout: 'image' }),
        widgetRow(31, half.ref, { actions: { activate: imports }, layout: 'image' }),
        widgetRow(32, half.ref, { layout: 'image' }),
      ],
    );
    const pressOf = (create: { draft: { widgets?: { actions?: unknown }[] } }) =>
      create.draft.widgets!.map((widget) => widget.actions);

    const bare = plan(bundle, { mayScript: false });
    expect(bare.creates.map(({ draft }) => [draft.name, 'takesImage' in draft])).toEqual([
      ['photo', true],
      ['older', true],
      ['half', false],
    ]);
    expect(bare.creates[0]!.draft).toMatchObject({ kind: 'pushbutton', takesImage: true });
    expect(bare.creates.flatMap(pressOf)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    // The one script that is no fact is left out, and said.
    expect(bare.dropped).toEqual([
      {
        ref: half.ref,
        widget: widgetRef(31),
        field: 'actions.activate',
        reason: 'script-not-allowed',
      },
    ]);

    // With the right, each press comes along as it stands and no create names the fact.
    const scripted = plan(bundle);
    expect(scripted.dropped).toEqual([]);
    expect(scripted.creates.some(({ draft }) => 'takesImage' in draft)).toBe(false);
    expect(pressOf(scripted.creates[0]!)).toEqual([
      { activate: { type: 'javascript', script: 'event.target.buttonImportIcon();' } },
      { mouseUp: { type: 'javascript', script: 'event.target.buttonImportIcon();' } },
    ]);
  });

  test('refuses a field whose data a create would refuse, naming it', () => {
    const bad = textField('bad', 10, [], { maxLength: -1 });
    const refused = (() => {
      try {
        plan(bundleOf([bad], []));
        return null;
      } catch (error) {
        return error;
      }
    })();
    expect(EngineError.is(refused, EngineErrorCode.InvalidArg)).toBe(true);
    expect((refused as EngineError).details).toMatchObject({ item: 0, field: 'maxLength' });
  });
});

describe('planFormValuesImport', () => {
  test('fills by full name and leaves out, in bundle order, what it cannot', () => {
    const name = textField('name', 10, []);
    const missing = textField('missing', 20, []);
    const box = textField('box', 30, []);
    const locked = textField('locked', 40, []);
    const empty = textField('empty', 50, [], { valueEntry: { kind: 'none' } });
    const fields = [
      { ref: refOf(110), name: 'name', kind: 'text' as const },
      { ref: refOf(130), name: 'box', kind: 'checkbox' as const },
      { ref: refOf(140), name: 'locked', kind: 'text' as const },
      { ref: refOf(150), name: 'empty', kind: 'text' as const },
    ];
    const { writes, dropped } = planFormValuesImport({
      bundle: bundleOf([name, missing, box, locked, empty], []),
      target: fields,
      refusal: (field) => (field.name === 'locked' ? 'locked' : null),
    });
    expect(writes).toEqual([{ field: 0, target: fields[0], value: { value: 'name value' } }]);
    expect(dropped).toEqual([
      { ref: missing.ref, reason: 'no-field' },
      { ref: box.ref, reason: 'wrong-kind' },
      { ref: locked.ref, reason: 'locked' },
    ]);
  });
});

describe('formExportRowsOf', () => {
  const snapshotOf = (fields: FormField[], widgets: WidgetAnnotation[]): FormSnapshot =>
    ({
      fields,
      widgets,
      calculationOrder: fields.map((field) => field.ref),
    }) as unknown as FormSnapshot;

  test('takes whole fields: a signature unsigned, a field the form does not export without its value', () => {
    const signed = {
      ...textField('sign', 10, []),
      kind: 'signature',
      valueEntry: { kind: 'scalar', value: '12 0 R' },
    } as unknown as FormField;
    const quiet = textField('quiet', 20, [], { noExport: true });
    const { fields, calculationOrder } = formExportRowsOf(snapshotOf([signed, quiet], []), {}, [
      page,
    ]);
    expect(fields[0]!.valueEntry).toEqual({ kind: 'none' });
    expect(fields[1]).toMatchObject({
      value: '',
      valueEntry: { kind: 'none' },
      filledBy: null,
      filledAt: null,
      createdBy: 'alice',
    });
    expect(calculationOrder).toEqual([signed.ref, quiet.ref]);
  });

  test('a push button the form does not export goes without its picture', () => {
    const button = (name: string, number: number, noExport: boolean) =>
      ({
        ...textField(name, number, [], { noExport }),
        kind: 'pushbutton',
        hasImage: true,
        takesImage: false,
      }) as unknown as FormField;
    const { fields } = formExportRowsOf(
      snapshotOf([button('photo', 10, true), button('logo', 20, false)], []),
      {},
      [page],
    );
    expect(
      fields.map((field) => [field.name, field.kind === 'pushbutton' && field.hasImage]),
    ).toEqual([
      ['photo', false],
      ['logo', true],
    ]);
  });

  test('refuses a field or a page the document does not have', () => {
    const snapshot = snapshotOf([textField('a', 10, [])], []);
    expect(() =>
      formExportRowsOf(snapshot, { fields: [{ kind: 'fqn', name: 'b' }] }, [page]),
    ).toThrow(expect.objectContaining({ code: EngineErrorCode.NotFound }));
    expect(() => formExportRowsOf(snapshot, { pages: [toPageRef(9)] }, [page])).toThrow(
      expect.objectContaining({ code: EngineErrorCode.NotFound }),
    );
  });
});

describe('a form bundle through the file', () => {
  const name = textField('name', 10, [11]);
  const bundle = bundleOf([name], [widgetRow(11, name.ref)], [name.ref]);

  test('comes back as the same bundle', async () => {
    expect(await FormTransfer.parse(FormTransfer.stringify(bundle))).toEqual(bundle);
  });

  test('a file from before a field had a purpose and a format reads with both', async () => {
    const script = (code: string) => tree({ type: 'javascript', script: code });
    const dated = { format: script('AFDate_FormatEx("dd/mm/yyyy");') };
    const counted = { format: script('AFNumber_Format(2, 0, 0, 0, "", true);') };
    const now = bundleOf(
      [
        textField('when', 10, [20], {
          purpose: 'date-signed',
          actions: dated,
          format: { kind: 'date', pattern: 'dd/mm/yyyy' },
        }),
        textField('sum', 11, [21], { actions: counted, format: { kind: 'other' } }),
        textField('plain', 12, [22]),
        // A list: a kind that has no format.
        textField('choice', 13, [23], { kind: 'listbox', format: undefined }),
      ],
      [10, 11, 12, 13].map((field, at) => widgetRow(20 + at, refOf(field))),
    );
    // The file as the version before wrote it: the same rows without the two members.
    const older = JSON.parse(FormTransfer.stringify(now)) as {
      fields: { data: Record<string, unknown> }[];
    };
    for (const row of older.fields) {
      delete row.data.purpose;
      delete row.data.format;
    }
    const read = await FormTransfer.parse(JSON.stringify(older));
    const facts = read.fields.map(({ data }) => [
      data.name,
      data.purpose,
      'format' in data ? data.format : 'none',
    ]);
    expect(facts).toEqual([
      // No purpose: nothing older kept one. The format is the one the scripts give.
      ['when', null, { kind: 'date', pattern: 'dd/mm/yyyy' }],
      ['sum', null, { kind: 'other' }],
      ['plain', null, null],
      // A kind without a format gets none.
      ['choice', null, 'none'],
    ]);
    // A file of this version comes back as it is, its purpose kept.
    const same = await FormTransfer.parse(FormTransfer.stringify(now));
    expect(same.fields[0]!.data.purpose).toBe('date-signed');
  });

  test('a file from before a field had a placeholder reads with none, and one is kept', async () => {
    const hebrew = '\u05e9\u05dd \u05de\u05dc\u05d0';
    const now = bundleOf(
      [textField('who', 10, [20], { placeholder: hebrew }), textField('plain', 11, [21])],
      [10, 11].map((field, at) => widgetRow(20 + at, refOf(field))),
    );
    // The file as the version before wrote it: the same rows without the member.
    const older = JSON.parse(FormTransfer.stringify(now)) as {
      fields: { data: Record<string, unknown> }[];
    };
    for (const row of older.fields) delete row.data.placeholder;
    const read = await FormTransfer.parse(JSON.stringify(older));
    expect(read.fields.map(({ data }) => [data.name, data.placeholder])).toEqual([
      ['who', null],
      ['plain', null],
    ]);
    // A file of this version comes back as it is, its placeholder kept as written.
    const same = await FormTransfer.parse(FormTransfer.stringify(now));
    expect(same.fields.map(({ data }) => data.placeholder)).toEqual([hebrew, null]);
  });

  test("a file from before assignments reads each field's from its group, and one is kept", async () => {
    const dana = { kind: 'group', groupId: 'dana' } as const;
    const now = bundleOf(
      [
        textField('ref', 10, [20], { assignment: { kind: 'anyone' } }),
        textField('dana', 11, [21], { groupId: 'dana', assignment: dana }),
      ],
      [10, 11].map((field, at) => widgetRow(20 + at, refOf(field))),
    );
    const older = JSON.parse(FormTransfer.stringify(now)) as {
      fields: { data: Record<string, unknown> }[];
    };
    for (const row of older.fields) delete row.data.assignment;
    const read = await FormTransfer.parse(JSON.stringify(older));
    expect(read.fields.map(({ data }) => [data.name, data.assignment])).toEqual([
      ['ref', { kind: 'unassigned' }],
      ['dana', dana],
    ]);
    const same = await FormTransfer.parse(FormTransfer.stringify(now));
    expect(same.fields.map(({ data }) => data.assignment)).toEqual([{ kind: 'anyone' }, dana]);
  });

  test("refuses another family's file, and one past a limit", async () => {
    const annotations = JSON.stringify({
      ...JSON.parse(FormTransfer.stringify(bundle)),
      format: 'embedpdf/annotations',
    });
    await expect(FormTransfer.parse(annotations)).rejects.toMatchObject({
      code: EngineErrorCode.InvalidArg,
    });
    await expect(
      FormTransfer.parse(FormTransfer.stringify(bundle), {
        limits: { ...DEFAULT_BUNDLE_LIMITS, items: 1 },
      }),
    ).rejects.toMatchObject({ code: EngineErrorCode.PayloadTooLarge, details: { limit: 'items' } });
  });
});
