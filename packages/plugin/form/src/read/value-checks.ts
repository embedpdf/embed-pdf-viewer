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
 *   (`FormScripts.check`), in a realm of the check's own (services/scripting.ts): the form's
 *   scripts are after it as they were before it. A dropdown's date or time rule is no script
 *   the pipeline runs, so the field's own check stands in for it, as in a write;
 * - where they don't, a date or a time field's own check (write/own-format.ts), the one a write
 *   makes there.
 *
 * It is the app's own question, so the `validation` setting, which says what a write runs,
 * doesn't switch it off. It takes its turn on the form's queue, after the fills on their way:
 * their scripts have run, and the form shows what they wrote. Every part of its answer is of
 * the form as it shows when that turn comes. A form that could not be read, or whose last read
 * failed by then, has no answer: the check reads it again, rejects when that fails, and never
 * calls it valid.
 *
 * `validateConfirmed()` is the same check of another form: the one the engine holds, read from
 * it for the check, with nothing of this session's pending changes in it. It is for a caller
 * that has made the engine refuse changes (the signature plugin, with a signing prepared) and
 * must judge exactly what is about to be sealed. `validateValues()` can't be that: it checks
 * the form as the user sees it, and a change shown there may still be refused.
 */
import { PluginError, toPluginError, type OperationOptions } from '@embedpdf/core';
import type { FormField } from '@embedpdf/engine-core/runtime';

import type {
  FormCapability,
  FormInvalidValue,
  FormValidation,
  FormValuesValidation,
} from '../contract';
import type { FormHostCapability } from '../host-contract';
import { emptyFieldIndex, indexLoadedFields, isSigningDate, type FieldIndex } from '../model';
import type { FormContext, FormServices } from '../services';
import { throwIfCancelled } from '../write/cancelled';
import { ownFormatOf, standsInForKeystroke } from '../write/own-format';
import { isEmptyIn, valueOf } from './fields';

const OPERATION = 'form.validateValues';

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
    /** The required-field check of one form. */
    validationOf(index: FieldIndex): FormValidation;
    /** Fields in page order. */
    inPageOrder(list: readonly FormField[]): FormField[];
  },
) {
  /**
   * The form's fields, read, and no read of them failed since. A read that failed is made
   * again, and its failure is the check's. An unread form has no field to name, so its empty
   * lists would say "valid"; a form whose last read failed (a refresh, a reload after an event)
   * keeps what it had, which may be behind the document.
   */
  const formRead = async (): Promise<void> => {
    if (fields.getStatus() === 'ready') return;
    await fields.settled();
    if (fields.getStatus() === 'ready') return;
    await fields.ensureLoaded();
    if (fields.getStatus() === 'ready') return;
    // A session that may not read the form: the read is never made, so it never fails.
    ctx.assertAllowed('doc.forms.read', OPERATION);
    throw new PluginError('not-ready', 'form', 'the form has not been read');
  };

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

  /** The values of `index` a rule refuses. */
  const check = async (
    index: FieldIndex,
    options?: OperationOptions,
  ): Promise<FormInvalidValue[]> => {
    const form = index.snapshot;
    if (!form) return [];
    const mine = held(index);
    const inOwnRealm = scripting.checker(index);
    if (!inOwnRealm) {
      return mine.flatMap((field) => {
        const refused = ownCheck(field);
        return refused ? [refused] : [];
      });
    }
    // A rule the pipeline doesn't run comes first, as in a write: a value it refuses never
    // reaches the field's scripts.
    const refused = new Map<FormField, FormInvalidValue>();
    for (const field of mine) {
      const own = standsInForKeystroke(field) ? ownCheck(field) : null;
      if (own) refused.set(field, own);
    }
    const scripted = mine.filter((field) => !refused.has(field) && hasRule(field));
    if (scripted.length > 0) {
      // One realm for the whole check, the fields in page order: every rule reads the same
      // form, and one that keeps something in a variable leaves it for the rules after it.
      await inOwnRealm(async (scripts) => {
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
          if (result.status === 'rejected') refused.set(field, { field, message: result.message });
        }
      });
    }
    return mine.flatMap((field) => refused.get(field) ?? []);
  };

  const validateValues: FormCapability['validateValues'] = async (options) => {
    throwIfCancelled(options);
    try {
      // A write made before the form is first read waits for its fields before it takes its
      // place in the queue (write/values.ts). The check waits the same way, so it stays behind
      // the writes asked for before it.
      if (!fields.view().snapshot) await ctx.cancellable(options?.signal, fields.settled());
      return await ctx.cancellable(
        options?.signal,
        enqueue(async (): Promise<FormValuesValidation> => {
          // Whether the form is read is asked when the check's turn comes, not when the check
          // is asked for: a read that failed while it waited is made again here.
          await formRead();
          // One form for the whole answer: what is required and missing is read from the form
          // the rules are given, before the first of them runs. A fill made while they run is
          // shown at once, and is no part of this check.
          const index = fields.view();
          const required = reads.validationOf(index);
          const invalid = await check(index, options);
          return { ...required, valid: required.valid && invalid.length === 0, invalid };
        }, options),
      );
    } catch (error) {
      throw toPluginError('form', error);
    }
  };

  const validateConfirmed: FormHostCapability['validateConfirmed'] = async (options) => {
    throwIfCancelled(options);
    try {
      // Read from the engine, not from the mirror: the mirror's view shows this session's
      // pending changes, and its confirmed value waits for events that may still be on their
      // way. It takes no turn on the queue either: a fill on its way is no part of this form.
      const snapshot = await ctx.cancellable(options?.signal, ctx.doc.forms.list());
      const index = indexLoadedFields(emptyFieldIndex(), snapshot);
      const required = reads.validationOf(index);
      const invalid = await check(index, options);
      return { ...required, valid: required.valid && invalid.length === 0, invalid, snapshot };
    } catch (error) {
      throw toPluginError('form', error);
    }
  };

  return {
    api: { validateValues } satisfies Partial<FormCapability>,
    host: { validateConfirmed } satisfies Partial<FormHostCapability>,
  };
}
