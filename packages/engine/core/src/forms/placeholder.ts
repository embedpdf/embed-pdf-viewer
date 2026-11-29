/**
 * A field's placeholder: the text the form's author wrote to show in the
 * field while it is empty, such as an example of what to type. It is never
 * the field's value. The engine keeps it with the field and reads nothing
 * into it; which fields show one, and how, is its reader's to decide.
 */
import { checkedFieldText, FIELD_TEXT_MAX_LENGTH, isFieldText } from './fieldText';

/** The most characters a placeholder has. */
export const FIELD_PLACEHOLDER_MAX_LENGTH = FIELD_TEXT_MAX_LENGTH;

/**
 * Whether `placeholder` is one a field takes: 1 to 256 characters, with no
 * white space at its start or its end and no NUL character (`\u0000`) in
 * it. The runtime takes a string up to its first NUL, so a placeholder with
 * one would be stored cut short.
 */
export function isFieldPlaceholder(placeholder: unknown): placeholder is string {
  return isFieldText(placeholder);
}

/**
 * The placeholder a write names: `null` for none, which a draft also says
 * by leaving it out. One that isn't a placeholder
 * ({@link isFieldPlaceholder}) is refused with `InvalidArg`, not trimmed.
 */
export function checkedPlaceholder(placeholder: unknown): string | null {
  return checkedFieldText(placeholder, 'placeholder');
}

/**
 * A field as something older than `placeholder` wrote it (an older server's
 * answer, a bundle kept from an earlier version), made whole: no
 * placeholder, since nothing older kept one. A field that says comes back
 * as it is. It reads a field as it comes, not yet checked, so it takes
 * nothing for granted.
 */
export function withPlaceholder<Field extends Record<string, unknown>>(field: Field): Field {
  if (field.placeholder !== undefined) return field;
  return { ...field, placeholder: null };
}
