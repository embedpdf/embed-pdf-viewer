/**
 * A short text a field keeps as one of its facts: its purpose, its
 * placeholder. Each follows this one rule, and each refusal names its own
 * member.
 */
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';

/** The most characters such a text has. */
export const FIELD_TEXT_MAX_LENGTH = 256;

/**
 * Whether `text` is one a field keeps: 1 to 256 characters, with no white
 * space at its start or its end and no NUL character (`\u0000`) in it. The
 * runtime takes a string up to its first NUL, so a text with one would be
 * stored cut short.
 */
export function isFieldText(text: unknown): text is string {
  return (
    typeof text === 'string' &&
    text.length >= 1 &&
    text.length <= FIELD_TEXT_MAX_LENGTH &&
    text.trim() === text &&
    !text.includes('\u0000')
  );
}

/**
 * The text a write names for `member`: `null` for none, which a draft also
 * says by leaving it out. One that isn't a text a field keeps
 * ({@link isFieldText}) is refused with `InvalidArg`, not trimmed, and the
 * refusal names `member`.
 */
export function checkedFieldText(text: unknown, member: 'purpose' | 'placeholder'): string | null {
  if (text === undefined || text === null) return null;
  if (!isFieldText(text)) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      `a field's ${member} is 1 to 256 characters with no space at its start or end and no NUL ` +
        'character, or null for none',
      { details: { field: member } },
    );
  }
  return text;
}
