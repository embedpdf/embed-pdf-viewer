/**
 * A date or a time field's own check, where its scripts don't run. A format is two scripts in
 * the file: one that refuses text that is no date, one that writes the date the way the pattern
 * says. Without JavaScript neither runs, so the plugin does both itself, with the code those
 * scripts run (`parseDate`, `formatDate`): the field then holds the same value and shows the
 * same text as with JavaScript on. A format only its script knows (`other`) is left to that
 * script.
 *
 * With JavaScript on, one of the two still doesn't run: a dropdown's keystroke script
 * ({@link standsInForKeystroke}). The check stands in for it there too.
 */
import {
  formatDate,
  parseDate,
  type DatePartsInput,
  type ScriptDiagnostic,
} from '@embedpdf/core-acrojs';
import {
  isKeystrokeOfFormat,
  isWritableFormat,
  takesFormat,
  type ChangeOp,
  type FormField,
  type FormFieldFormat,
  type FormFieldValue,
} from '@embedpdf/engine-core/runtime';

import { shownTextOf } from '../model';

/** What the field's own check made of a value: the ops that show it formatted, or why it is refused. */
export type OwnFormatOutcome =
  | { readonly status: 'accepted'; readonly ops: readonly ChangeOp[] }
  | {
      readonly status: 'rejected';
      readonly message: string;
      readonly diagnostic: ScriptDiagnostic;
    };

/** A field's format when it is a date or a time, the two the plugin can check itself. */
function datedFormatOf(field: FormField): { readonly pattern: string } | null {
  if (!takesFormat(field.kind)) return null;
  const { format } = field as { format: FormFieldFormat | null };
  return format && format.kind !== 'other' ? format : null;
}

/**
 * Whether the field's own check stands in for its keystroke script where the document's scripts
 * run: a dropdown whose keystroke script is the one its date or time format goes with. The
 * pipeline runs a text field's keystroke script and no dropdown's: Acrobat hands a dropdown's
 * the chosen option's export value (`changeEx`), which a text field's event doesn't have. A
 * dropdown with a format script and another keystroke script, or none, asks for a way to show
 * its value and for no date check: it is left to its scripts.
 */
export function standsInForKeystroke(field: FormField): boolean {
  if (field.kind !== 'combobox' || !isWritableFormat(field.format)) return false;
  return isKeystrokeOfFormat(field.format, field.actions?.keystroke);
}

/**
 * Check `value` for `field` against the field's date or time format, as its keystroke script
 * does, and format it as its format script does. `null` for a field with no such format, and
 * for a value that is no text: nothing to check. An empty text is no date and no mistake. A
 * dropdown is checked, and shown, by what it shows for the value (`shownTextOf`).
 * `today` fills in what the text leaves out, as the scripts' own today does: the day
 * `ctx.clock.today()` says.
 */
export function ownFormatOf(
  field: FormField,
  value: FormFieldValue,
  today: DatePartsInput,
): OwnFormatOutcome | null {
  const format = datedFormatOf(field);
  if (!format || !('value' in value)) return null;
  const stored = value.value ?? '';
  const text = field.kind === 'combobox' ? shownTextOf(field.options, stored) : stored;
  if (text === '') return { status: 'accepted', ops: [] };
  const date = parseDate(text, format.pattern, today);
  if (!date) {
    // The keystroke script's own words (`AFDate_KeystrokeEx`), so an app shows one message.
    const message = `Invalid date/time: please ensure that the date/time exists. Field [ ${field.name} ] should match format ${format.pattern}`;
    return { status: 'rejected', message, diagnostic: { code: 'invalid-field-value', message } };
  }
  return {
    status: 'accepted',
    ops: [
      {
        type: 'forms.setAppearanceText',
        field: field.ref,
        text: formatDate(date, format.pattern),
      },
    ],
  };
}
