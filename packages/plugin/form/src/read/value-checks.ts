/**
 * The whole form checked against its own rules, with nothing written: `validateValues()`.
 *
 * A value is checked when it is entered (write/fill.ts). One that got into the form another way
 * wasn't: a batch (`setValues()`, `importValues()`), a value that came with the file, one
 * written while the `validation` setting was `'none'`, one whose rule reads a field that changed
 * since. This check asks, for each field of the user's that holds something, what entering its
 * value now would be told:
 *
 * - where the document's scripts run, the field's keystroke and validate scripts
 *   (`FormScripts.check`);
 * - where they don't, a date or a time field's own check (write/own-format.ts), the one a write
 *   makes there.
 *
 * It is the app's own question, so the `validation` setting, which says what a write runs,
 * doesn't switch it off. It takes its turn on the form's queue, after the fills on their way:
 * their scripts have run, and the form shows what they wrote.
 */
import { PluginError, toPluginError, type OperationOptions } from '@embedpdf/core';
import type { FormField } from '@embedpdf/engine-core/runtime';

import type {
  FormCapability,
  FormInvalidValue,
  FormValidation,
  FormValuesValidation,
} from '../contract';
import { isSigningDate, type FieldIndex } from '../model';
import type { FormContext, FormServices } from '../services';
import { throwIfCancelled } from '../write/cancelled';
import { ownFormatOf } from '../write/own-format';
import { isEmptyIn, valueOf } from './fields';

/** Whether a field has a script a check runs: a validate script, or a text field's keystroke script. */
const hasRule = (field: FormField): boolean =>
  !!(field.actions?.validate || (field.kind === 'text' && field.actions?.keystroke));

export function createValueChecks(
  ctx: FormContext,
  {
    fields,
    rights,
    scripting,
    enqueue,
  }: Pick<FormServices, 'fields' | 'rights' | 'scripting' | 'enqueue'>,
  reads: {
    /** The required-field check, as the form shows now. */
    validate(): FormValidation;
    /** Fields in page order. */
    inPageOrder(list: readonly FormField[]): FormField[];
  },
) {
  /**
   * The fields whose value a rule could refuse, in page order: the user's own that hold
   * something. An empty field breaks no rule (whether it must have a value is `missing`), and
   * nobody types the day of signing, so nobody is told it is wrong.
   */
  const held = (index: FieldIndex): FormField[] =>
    reads.inPageOrder(
      (index.snapshot?.fields ?? []).filter(
        (field) => rights.mayFill(field) && !isSigningDate(field) && !isEmptyIn(index, field),
      ),
    );

  /** A date or a time field's own check of the value it holds: where no script runs. */
  const ownCheck = (field: FormField): FormInvalidValue | null => {
    const value = valueOf(field);
    const outcome = value ? ownFormatOf(field, value, ctx.clock.today()) : null;
    return outcome?.status === 'rejected' ? { field, message: outcome.message } : null;
  };

  /** The values a rule refuses, as the form shows now. */
  const check = async (options?: OperationOptions): Promise<FormInvalidValue[]> => {
    const index = fields.view();
    const form = index.snapshot;
    if (!form) return [];
    const mine = held(index);
    const pipeline = scripting.checker(index);
    if (!pipeline) {
      return mine.flatMap((field) => {
        const refused = ownCheck(field);
        return refused ? [refused] : [];
      });
    }
    const scripted = mine.filter(hasRule);
    if (scripted.length === 0) return [];
    // One realm transaction: every field is checked against the same form.
    return pipeline.transaction(async (scripts) => {
      const invalid: FormInvalidValue[] = [];
      for (const field of scripted) {
        throwIfCancelled(options);
        const result = await scripts.check(form, field.ref);
        if (result.status === 'failed') {
          throw new PluginError(
            'operation-failed',
            'form',
            result.error?.message ?? `the rules of field '${field.name}' could not be run`,
          );
        }
        if (result.status === 'rejected') invalid.push({ field, message: result.message });
      }
      return invalid;
    });
  };

  const validateValues: FormCapability['validateValues'] = async (options) => {
    throwIfCancelled(options);
    if (!fields.view().snapshot) await fields.settled();
    try {
      return await ctx.cancellable(
        options?.signal,
        enqueue(async (): Promise<FormValuesValidation> => {
          const invalid = await check(options);
          // Read in the same turn as the values were checked: one form, both answers.
          const required = reads.validate();
          return { ...required, valid: required.valid && invalid.length === 0, invalid };
        }, options),
      );
    } catch (error) {
      throw toPluginError('form', error);
    }
  };

  return { api: { validateValues } satisfies Partial<FormCapability> };
}
