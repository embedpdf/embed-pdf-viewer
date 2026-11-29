import { describe, expect, test } from 'vitest';

import { EngineError } from '../../src/errors/EngineError';
import { EngineErrorCode } from '../../src/errors/EngineErrorCode';
import {
  checkedPlaceholder,
  FIELD_PLACEHOLDER_MAX_LENGTH,
  isFieldPlaceholder,
  withPlaceholder,
} from '../../src/forms/placeholder';
import { formFieldAfter, formFieldOfDraft } from '../../src/forms/predict';
import { checkedPurpose, FIELD_PURPOSE_MAX_LENGTH } from '../../src/forms/purpose';
import {
  FormFieldDTOSchema,
  FormFieldDraftSchema,
  FormFieldPatchSchema,
} from '../../src/forms/schema';
import type { FormField } from '../../src/shared';
import { FIELD_PLACEHOLDER_SINCE } from '../../src/wire/apiVersion';

/** What a write is refused with: its code, the member it names and its sentence. */
const refusal = (run: () => unknown): { code: string; field: unknown; message: string } | null => {
  try {
    run();
    return null;
  } catch (error) {
    if (!EngineError.is(error)) throw error;
    return {
      code: error.code,
      field: (error.details as { field?: unknown } | undefined)?.field,
      message: error.message,
    };
  }
};

const HEBREW = '\u05e9\u05dd \u05de\u05dc\u05d0';
/** One character outside the basic plane: two code units, a surrogate pair. */
const EMOJI = '\u{1f642}';

const TEXT: FormField = {
  ref: { kind: 'objectNumber', objectNumber: 4 },
  name: 'iban',
  kind: 'text',
  origin: 'acroform',
  readOnly: false,
  required: false,
  noExport: false,
  alternateName: null,
  mappingName: null,
  valueEntry: { kind: 'none' },
  defaultValueEntry: { kind: 'none' },
  groupId: null,
  assignment: { kind: 'unassigned' },
  lockedBy: null,
  purpose: null,
  placeholder: 'NL12 ABCD 0123 4567 89',
  createdBy: null,
  createdAt: null,
  filledBy: null,
  filledByName: null,
  filledAt: null,
  importedBy: null,
  value: '',
  defaultValue: '',
  maxLength: null,
  multiline: false,
  password: false,
  comb: false,
  format: null,
  widgets: [],
};

describe("a field's placeholder", () => {
  test('a placeholder is 1 to 256 characters with no space at either end and no NUL', () => {
    expect(FIELD_PLACEHOLDER_MAX_LENGTH).toBe(256);
    for (const placeholder of [
      'e.g. NL12 ABCD 0123 4567 89',
      'name@example.com',
      'x',
      'p'.repeat(256),
      // Free text in any language, as its author wrote it.
      HEBREW,
      `${EMOJI} ${HEBREW}`,
      EMOJI.repeat(128),
      '\u65e5\u4ed8',
      // Any other character is kept as it is, a line break inside included.
      'two\nlines',
      'a(b)\\c',
    ]) {
      expect(isFieldPlaceholder(placeholder), placeholder).toBe(true);
      expect(checkedPlaceholder(placeholder)).toBe(placeholder);
    }
    for (const placeholder of [
      '',
      ' ',
      ' name',
      'name ',
      'name\n',
      '\tname',
      'p'.repeat(257),
      // 129 characters of two code units each: 258.
      EMOJI.repeat(129),
      // A NUL would cut the placeholder short where it is stored.
      'first\u0000second',
      '\u0000',
      'name\u0000',
      5,
      {},
    ]) {
      expect(isFieldPlaceholder(placeholder), String(placeholder)).toBe(false);
      expect(refusal(() => checkedPlaceholder(placeholder))).toMatchObject({
        code: EngineErrorCode.InvalidArg,
        field: 'placeholder',
      });
    }
  });

  test('left out or null is no placeholder', () => {
    expect(checkedPlaceholder(undefined)).toBe(null);
    expect(checkedPlaceholder(null)).toBe(null);
    expect(isFieldPlaceholder(null)).toBe(false);
  });

  test('it follows the rule a purpose follows, and each refusal names its own member', () => {
    expect(FIELD_PLACEHOLDER_MAX_LENGTH).toBe(FIELD_PURPOSE_MAX_LENGTH);
    const placeholder = refusal(() => checkedPlaceholder(' padded '))!;
    const purpose = refusal(() => checkedPurpose(' padded '))!;
    expect([placeholder.code, placeholder.field]).toEqual([
      EngineErrorCode.InvalidArg,
      'placeholder',
    ]);
    expect([purpose.code, purpose.field]).toEqual([EngineErrorCode.InvalidArg, 'purpose']);
    expect(placeholder.message).toBe(
      "a field's placeholder is 1 to 256 characters with no space at its start or end and no " +
        'NUL character, or null for none',
    );
    expect(purpose.message).toBe(
      "a field's purpose is 1 to 256 characters with no space at its start or end and no NUL " +
        'character, or null for none',
    );
  });

  test('it arrives on the wire in 3.5', () => {
    expect(FIELD_PLACEHOLDER_SINCE).toBe('3.5');
  });
});

describe("a field's placeholder: the schemas", () => {
  test('a draft and a patch take a placeholder, or null for none, and none with space around it', () => {
    const draft = { kind: 'signature', name: 'sign' };
    for (const schema of [FormFieldDraftSchema, FormFieldPatchSchema]) {
      for (const placeholder of ['Sign here', 'p'.repeat(256), HEBREW, EMOJI, null]) {
        expect(schema.safeParse({ ...draft, placeholder }).success, String(placeholder)).toBe(true);
      }
      for (const placeholder of ['', ' name', 'name ', 'p'.repeat(257), 'a\u0000b', 5]) {
        expect(schema.safeParse({ ...draft, placeholder }).success, String(placeholder)).toBe(
          false,
        );
      }
    }
    expect(FormFieldPatchSchema.parse({ placeholder: null })).toEqual({ placeholder: null });
    expect(FormFieldPatchSchema.parse({ placeholder: HEBREW })).toEqual({ placeholder: HEBREW });
    // Every kind's draft takes one: which kinds show it is no matter of the engine's.
    for (const kind of [
      'text',
      'checkbox',
      'radio',
      'combobox',
      'listbox',
      'pushbutton',
      'signature',
    ]) {
      expect(FormFieldDraftSchema.safeParse({ kind, name: 'x', placeholder: 'hint' }).success).toBe(
        true,
      );
    }
  });

  test('a field is read with its placeholder as it is sent', () => {
    expect(FormFieldDTOSchema.parse(TEXT)).toEqual(TEXT);
    expect(FormFieldDTOSchema.parse({ ...TEXT, placeholder: null })).toMatchObject({
      placeholder: null,
    });
    expect(FormFieldDTOSchema.safeParse({ ...TEXT, placeholder: 5 }).success).toBe(false);
  });

  test('a field from something older than placeholders reads whole, with none', () => {
    const { placeholder: _placeholder, ...older } = TEXT;
    expect(withPlaceholder(older)).toEqual({ ...older, placeholder: null });
    // A field that says comes back as it is, `null` too.
    const whole = { ...TEXT };
    expect(withPlaceholder(whole)).toBe(whole);
    const none = { ...TEXT, placeholder: null };
    expect(withPlaceholder(none)).toBe(none);

    expect(FormFieldDTOSchema.parse(older)).toEqual({ ...TEXT, placeholder: null });
    // A kind this client doesn't know reads as `unknown`, with no placeholder either.
    expect(FormFieldDTOSchema.parse({ ...older, kind: 'barcode' })).toMatchObject({
      kind: 'unknown',
      placeholder: null,
    });
  });
});

describe("a field's placeholder: what a write leaves", () => {
  const context = { objectNumber: 9, widgets: [] };

  test('a create holds the placeholder its draft names, or none', () => {
    const made = (draft: Record<string, unknown>) =>
      formFieldOfDraft({ kind: 'text', name: 'made', ...draft } as never, context).field;
    expect(made({ placeholder: HEBREW }).placeholder).toBe(HEBREW);
    expect(made({ placeholder: null }).placeholder).toBe(null);
    expect(made({}).placeholder).toBe(null);
    // It is no value: the field starts empty.
    expect(made({ placeholder: 'hint' })).toMatchObject({
      value: '',
      valueEntry: { kind: 'none' },
    });
    expect(refusal(() => made({ placeholder: ' hint' }))).toMatchObject({
      code: EngineErrorCode.InvalidArg,
      field: 'placeholder',
    });
  });

  test('an update sets it, keeps it when left out, and null takes it away', () => {
    const after = (patch: Record<string, unknown>) =>
      formFieldAfter({ field: TEXT, widgets: [] }, patch as never).field;
    expect(after({ placeholder: EMOJI }).placeholder).toBe(EMOJI);
    expect(after({ required: true })).toMatchObject({
      placeholder: 'NL12 ABCD 0123 4567 89',
      required: true,
    });
    expect(after({ placeholder: null }).placeholder).toBe(null);
    // A purpose beside it is another fact: each write leaves the other alone.
    expect(after({ purpose: 'iban' })).toMatchObject({
      purpose: 'iban',
      placeholder: 'NL12 ABCD 0123 4567 89',
    });
    expect(refusal(() => after({ placeholder: '' }))).toMatchObject({
      code: EngineErrorCode.InvalidArg,
      field: 'placeholder',
    });
  });
});
