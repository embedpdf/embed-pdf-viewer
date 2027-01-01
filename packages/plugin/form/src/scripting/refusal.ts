/**
 * What of a script's writes the form can take, as the engine checks each op of a change. A
 * change is written whole or not at all, so the scripts' writes that the engine would refuse are
 * left out of it: what the user typed is never lost to a script that also writes to another
 * signer's field, to one a signature locked, or an option a dropdown doesn't have.
 */
import {
  EngineError,
  fieldValueWriteOf,
  travelsWithOwnFill,
  type FormField,
  type FormSnapshot,
} from '@embedpdf/engine-core/runtime';

import type { WriteRefusal } from './controller';
import { refKey, type FieldEffect } from './overlay';

/** Whether the form's scripts calculate `field`: it has a calculate script, and a turn. */
const isCalculated = (form: FormSnapshot, field: FormField): boolean =>
  field.actions?.calculate !== undefined &&
  form.calculationOrder.some((ref) => ref !== null && refKey(ref) === refKey(field.ref));

const notWritable = (field: FormField, why: string): WriteRefusal => ({
  code: 'field-write-refused',
  message: `a script can't write to '${field.name}': ${why}`,
});

/**
 * Why `field` can't take `effect` in a change that fills in a field of the session's own, or
 * `null` when it can. `mayFill` is the session's answer for a field (its permissions, and no
 * lock on it).
 */
export function refusalOf(
  form: FormSnapshot,
  field: FormField,
  effect: FieldEffect,
  mayFill: (field: FormField) => boolean,
): WriteRefusal | null {
  if (field.lockedBy !== null) return notWritable(field, 'a signature locked it');
  if (!mayFill(field) && !travelsWithOwnFill(effect.kind, isCalculated(form, field))) {
    return notWritable(field, 'the session may not fill it in');
  }
  if (effect.kind === 'setAppearanceText' && field.kind !== 'text' && field.kind !== 'combobox') {
    return notWritable(field, `a ${field.kind} field shows no text of its own`);
  }
  if (effect.kind === 'setValue') {
    try {
      fieldValueWriteOf(field, effect.value);
    } catch (error) {
      if (!EngineError.is(error)) throw error;
      return {
        code: 'invalid-field-value',
        message: `a script gave '${field.name}' a value it can't hold: ${error.message}`,
      };
    }
  }
  return null;
}
