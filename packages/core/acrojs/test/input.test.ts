import { describe, expect, it } from 'vitest';
import { toPageRef, type FormField, type FormSnapshot } from '@embedpdf/engine-core/runtime';

import { scriptFieldsFromSnapshot } from '../src/input';

function snapshotWith(field: FormField): FormSnapshot {
  return {
    formKind: 'acroform',
    needsAppearances: false,
    fields: [field],
    widgets: [],
    calculationOrder: [],
  };
}

describe('scriptFieldsFromSnapshot', () => {
  it.each(['checkbox', 'radio'] as const)(
    'exposes an absent %s value and default as Acrobat Off tokens',
    (kind) => {
      const field = {
        ref: { kind: 'objectNumber', objectNumber: 5 },
        name: 'toggle',
        kind,
        valueEntry: { kind: 'none' },
        defaultValueEntry: { kind: 'none' },
        readOnly: false,
        required: false,
        widgets: [],
      } as unknown as FormField;

      expect(scriptFieldsFromSnapshot(snapshotWith(field))[0]).toMatchObject({
        value: 'Off',
        defaultValue: 'Off',
      });
    },
  );

  it("shows a toggle's export value, not its on-state name", () => {
    const widget = (onState: string, exportValue: string) => ({ onState, exportValue });
    const field = {
      ref: { kind: 'objectNumber', objectNumber: 7 },
      name: 'size',
      kind: 'radio',
      valueEntry: { kind: 'scalar', value: '1' },
      defaultValueEntry: { kind: 'scalar', value: '0' },
      readOnly: false,
      required: false,
      widgets: [widget('0', 'Small'), widget('1', 'Large')],
    } as unknown as FormField;

    expect(scriptFieldsFromSnapshot(snapshotWith(field))[0]).toMatchObject({
      value: 'Large',
      defaultValue: 'Small',
      exportValues: ['Small', 'Large'],
    });
  });

  it('shows a field without a value as an empty text', () => {
    const field = {
      ref: { kind: 'objectNumber', objectNumber: 6 },
      name: 'text',
      kind: 'text',
      valueEntry: { kind: 'none' },
      defaultValueEntry: { kind: 'none' },
      readOnly: false,
      required: false,
    } as FormField;

    expect(scriptFieldsFromSnapshot(snapshotWith(field))[0]).toMatchObject({
      value: '',
      defaultValue: '',
    });
  });

  it('shows a field as its first widget shows', () => {
    const field = {
      ref: { kind: 'objectNumber', objectNumber: 8 },
      name: 'vip',
      kind: 'text',
      valueEntry: { kind: 'none' },
      defaultValueEntry: { kind: 'none' },
      readOnly: false,
      required: false,
      widgets: [{ objectNumber: 9 }, { objectNumber: 10 }],
    } as unknown as FormField;
    const row = (objectNumber: number, flags: object) => ({
      ref: { kind: 'objectNumber', objectNumber },
      hidden: false,
      noView: false,
      print: true,
      ...flags,
    });
    const displayWith = (flags: object) =>
      scriptFieldsFromSnapshot({
        ...snapshotWith(field),
        widgets: [row(9, flags), row(10, {})] as unknown as FormSnapshot['widgets'],
      })[0]!.display;

    expect(displayWith({})).toBe('visible');
    expect(displayWith({ hidden: true })).toBe('hidden');
    expect(displayWith({ print: false })).toBe('noPrint');
    expect(displayWith({ noView: true })).toBe('noView');
    expect(scriptFieldsFromSnapshot(snapshotWith(field))[0]!.display).toBe('visible');
  });

  it("gives the page of each widget, by the document's pages", () => {
    const field = {
      ref: { kind: 'objectNumber', objectNumber: 8 },
      name: 'initials',
      kind: 'text',
      valueEntry: { kind: 'none' },
      defaultValueEntry: { kind: 'none' },
      readOnly: false,
      required: false,
      widgets: [{ page: toPageRef(30) }, { page: null }, { page: toPageRef(10) }],
    } as unknown as FormField;
    const pages = [10, 20, 30].map((objectNumber) => ({ ref: toPageRef(objectNumber) }));

    expect(scriptFieldsFromSnapshot(snapshotWith(field), pages)[0]!.pages).toEqual([2, -1, 0]);
    expect(scriptFieldsFromSnapshot(snapshotWith(field))[0]).not.toHaveProperty('pages');
  });
});
