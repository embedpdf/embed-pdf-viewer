import { describe, expect, test } from 'vitest';

import type { FormField } from '../../src/forms/field';
import {
  fieldHoldsValue,
  fieldValueFactsOf,
  type FieldValueFacts,
} from '../../src/forms/holdsValue';

/** A field as a read returns it, with only what the rule's facts are read from. */
const read = (field: Record<string, unknown>): FormField => field as unknown as FormField;

describe('whether a field holds a value', () => {
  test('each kind is judged by its one fact', () => {
    const cases: [FieldValueFacts, boolean][] = [
      [{ kind: 'text', value: 'hello' }, true],
      [{ kind: 'text', value: '' }, false],
      // White space is text: the rule reads no meaning into a value.
      [{ kind: 'text', value: ' ' }, true],
      [{ kind: 'combobox', value: 'two' }, true],
      [{ kind: 'combobox', value: '' }, false],
      [{ kind: 'checkbox', checked: true }, true],
      [{ kind: 'checkbox', checked: false }, false],
      [{ kind: 'radio', checked: true }, true],
      [{ kind: 'radio', checked: false }, false],
      [{ kind: 'listbox', selected: true }, true],
      [{ kind: 'listbox', selected: false }, false],
      [{ kind: 'pushbutton', hasImage: true }, true],
      [{ kind: 'pushbutton', hasImage: false }, false],
      [{ kind: 'signature' }, false],
      [{ kind: 'unknown' }, false],
    ];
    for (const [facts, holds] of cases)
      expect([facts, fieldHoldsValue(facts)]).toEqual([facts, holds]);
  });

  test('a read of a field gives the facts', () => {
    expect(fieldValueFactsOf(read({ kind: 'text', value: 'hello' }))).toEqual({
      kind: 'text',
      value: 'hello',
    });
    expect(fieldValueFactsOf(read({ kind: 'combobox', value: '' }))).toEqual({
      kind: 'combobox',
      value: '',
    });
    expect(
      fieldValueFactsOf(read({ kind: 'checkbox', checked: true, widgets: [{ checked: true }] })),
    ).toEqual({ kind: 'checkbox', checked: true });
    expect(fieldValueFactsOf(read({ kind: 'listbox', selectedValues: ['one'] }))).toEqual({
      kind: 'listbox',
      selected: true,
    });
    expect(fieldValueFactsOf(read({ kind: 'listbox', selectedValues: [] }))).toEqual({
      kind: 'listbox',
      selected: false,
    });
    expect(fieldValueFactsOf(read({ kind: 'pushbutton', hasImage: true }))).toEqual({
      kind: 'pushbutton',
      hasImage: true,
    });
  });

  test('a radio group is judged by its buttons, not by the value it exports', () => {
    const off = [{ checked: false }, { checked: false }];
    const on = [{ checked: false }, { checked: true }];
    expect(fieldValueFactsOf(read({ kind: 'radio', value: 'Off', widgets: off }))).toEqual({
      kind: 'radio',
      checked: false,
    });
    expect(fieldValueFactsOf(read({ kind: 'radio', value: 'b', widgets: on }))).toEqual({
      kind: 'radio',
      checked: true,
    });
    // A button that is on counts whatever the group's value reads.
    expect(
      fieldHoldsValue(fieldValueFactsOf(read({ kind: 'radio', value: '', widgets: on }))),
    ).toBe(true);
  });

  test('a signature field holds none, signed or not, and neither does an unknown kind', () => {
    const signed = read({ kind: 'signature', valueEntry: { kind: 'dictionary' } });
    const open = read({ kind: 'signature', valueEntry: { kind: 'none' } });
    expect(fieldValueFactsOf(signed)).toEqual({ kind: 'signature' });
    expect(fieldHoldsValue(fieldValueFactsOf(signed))).toBe(false);
    expect(fieldHoldsValue(fieldValueFactsOf(open))).toBe(false);
    expect(fieldHoldsValue(fieldValueFactsOf(read({ kind: 'unknown' })))).toBe(false);
  });
});
