import { describe, expect, test } from 'vitest';

import type { FormField } from '../../src/forms/field';
import { addedToggleStates } from '../../src/forms/widgets';

/** A radio group whose buttons have these values and on-state names, its values in a list or not. */
const group = (hasValuesList: boolean, ...buttons: readonly (readonly [string, string])[]) =>
  ({
    kind: 'radio',
    hasValuesList,
    widgets: buttons.map(([exportValue, onState], at) => ({
      objectNumber: 10 + at,
      exportValue,
      onState,
      checked: false,
    })),
  }) as unknown as FormField;

describe('addedToggleStates', () => {
  test('names a new widget by its value where the field names its widgets so', () => {
    const named = group(false, ['yes', 'yes'], ['no', 'no']);
    expect(addedToggleStates(named, ['no', 'maybe', 'maybe'])).toEqual(['no', 'maybe', 'maybe']);
  });

  test('keys a widget by number where a list in the field names the values (/Opt)', () => {
    const listed = group(true, ['pick-a', '0'], ['pick-b', '1'], ['pick-a', '0']);
    // A value the group has takes its on-state; a new one the lowest free number, once.
    expect(addedToggleStates(listed, ['pick-b', 'pick-c', 'pick-d', 'pick-c'])).toEqual([
      '1',
      '2',
      '3',
      '2',
    ]);
    // A number taken by a name other than its place is skipped.
    expect(addedToggleStates(group(true, ['a', '0'], ['b', '2']), ['c', 'd'])).toEqual(['1', '3']);
  });

  test('goes by the fact, also when the list repeats the on-state names', () => {
    // `/Opt [(0) (1)]` over on-states 0 and 1: the values read the same as the names.
    const buttons = [
      ['0', '0'],
      ['1', '1'],
    ] as const;
    expect(addedToggleStates(group(true, ...buttons), ['pick-c'])).toEqual(['2']);
    expect(addedToggleStates(group(false, ...buttons), ['pick-c'])).toEqual(['pick-c']);
  });

  test('keeps the name given for a widget, as a repeat keeps its source', () => {
    const listed = group(true, ['same', '0'], ['same', '1']);
    expect(addedToggleStates(listed, ['same', 'same'], ['1', undefined])).toEqual(['1', '0']);
    // A value first seen with a given name takes that name for the next.
    expect(addedToggleStates(listed, ['new', 'new'], ['7', undefined])).toEqual(['7', '7']);
  });
});
