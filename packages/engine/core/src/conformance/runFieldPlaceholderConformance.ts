import { pdfOf, sealedPdfOf, SIGNATURE_SLOT } from './pdfOf';
import type { ConformanceTestRunner } from './runMetadataConformance';
import type { Identity } from '../auth/scope/types';
import type { DocumentHandle } from '../engine/DocumentHandle';
import type { Engine } from '../engine/Engine';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import type { FormFieldDraft } from '../forms/draft';
import type { FormField } from '../forms/field';
import type { FormFieldPatch } from '../forms/patch';
import type { FormFieldRef } from '../identity/FormFieldRef';
import { toPageRef } from '../identity/PageRef';

/**
 * A fact about a form field, the same on every engine: its placeholder, the
 * text the form's author wrote to show in the field while it is empty. Any
 * kind of field has one or none, kept in the field's
 * `/EMBD_Metadata /Placeholder`. It is never the field's value, and the
 * engine reads nothing into it.
 *
 * It is form design (`doc.forms.modify`), as a purpose is: a design write
 * writes it and a fill never does. It follows a field through a save, an
 * undo, a copy and an import, and a field a signature locked takes none.
 *
 * It runs on {@link FIELD_PLACEHOLDER_PDF} and, for what a signature
 * allows, on {@link FIELD_PLACEHOLDER_SIGNED_PDF}.
 */

/** Free text in a script written right to left. */
const HEBREW = '\u05e9\u05dd \u05de\u05dc\u05d0';
/** One character outside the basic plane: two code units, a surrogate pair. */
const EMOJI = '\u{1f642}';
/** The longest placeholder, with both in it: 256 code units. */
const LONGEST = `${EMOJI}${HEBREW}`.repeat(32);

/** `text` as the hexadecimal string a file holds it in: UTF-16, big-endian, after its mark. */
const utf16Hex = (text: string) =>
  `<FEFF${Array.from({ length: text.length }, (_, at) =>
    text.charCodeAt(at).toString(16).padStart(4, '0').toUpperCase(),
  ).join('')}>`;

/** A field of the fixture: its name, what makes it its kind, and its private entry. */
interface FixtureField {
  readonly name: string;
  /** `/FT` and what goes with it; a text field when left out. */
  readonly family?: string;
  /** Its `/EMBD_Metadata`, without the schema version. */
  readonly metadata?: string;
}

const FIXTURE_FIELDS: readonly FixtureField[] = [
  // A group beside it, and a purpose beside it: each is a fact of its own.
  { name: 'iban', metadata: '/GroupID (attendee) /Placeholder (NL12 ABCD 0123 4567 89)' },
  { name: 'email', metadata: '/Purpose (email) /Placeholder (name@example.com)' },
  { name: 'plain' },
  // No placeholder a write takes: space around it.
  { name: 'spaced', metadata: '/Placeholder ( padded )' },
  // As another writer stores text outside Latin.
  { name: 'hebrew', metadata: `/Placeholder ${utf16Hex(HEBREW)}` },
  {
    name: 'choice',
    family: '/FT /Ch /Ff 131072 /Opt [(mon) (tue)]',
    metadata: '/Placeholder (Pick a day)',
  },
  { name: 'sign_here', family: '/FT /Sig', metadata: '/Placeholder (Sign here)' },
];

/** The placeholder each field of the fixture reads. */
const FIXTURE_PLACEHOLDERS: Readonly<Record<string, string | null>> = {
  iban: 'NL12 ABCD 0123 4567 89',
  email: 'name@example.com',
  plain: null,
  spaced: null,
  hebrew: HEBREW,
  choice: 'Pick a day',
  sign_here: 'Sign here',
};

const ACRO_FORM_DEFAULTS =
  '/DA (/Helv 10 Tf 0 g) ' +
  '/DR << /Font << /Helv << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>';

/**
 * One page of fields that differ in their kind and their `/EMBD_Metadata`:
 * a placeholder beside a group, beside a purpose, with space around it, in
 * Hebrew as another writer stores it, on a dropdown and on a signature
 * field, and a field with none.
 */
export const FIELD_PLACEHOLDER_PDF = (() => {
  const first = 4;
  const refs = FIXTURE_FIELDS.map((_, at) => `${first + at} 0 R`).join(' ');
  const fields = FIXTURE_FIELDS.map((field, at) => {
    const top = 770 - at * 40;
    return (
      `<< /Type /Annot /Subtype /Widget ${field.family ?? '/FT /Tx'} /T (${field.name}) ` +
      `/Rect [330 ${top - 24} 530 ${top}] /F 4 /P 3 0 R` +
      (field.metadata ? ` /EMBD_Metadata << /SchemaVersion 1 ${field.metadata} >>` : '') +
      ' >>'
    );
  });
  return pdfOf([
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${refs}] ${ACRO_FORM_DEFAULTS} >> >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${first + fields.length} 0 R ` +
      `/Resources << >> /Annots [${refs}] >>`,
    ...fields,
    '<< /Length 0 >>\nstream\n\nendstream',
  ]);
})();

/** A signature's contents no engine judges on a read: a few bytes of DER. */
const SEALING_CMS = new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02]);

/**
 * One page a signature seals: the signed field `signed`, whose `/Lock`
 * names `locked`, and two text fields that each hold a purpose and a
 * placeholder: `locked`, which the signature froze, and `open`, which it
 * covers and leaves open.
 */
export const FIELD_PLACEHOLDER_SIGNED_PDF = (() => {
  const text = (name: string, top: number, metadata: string) =>
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (${name}) /Rect [330 ${top - 24} 530 ${top}] ` +
    `/F 4 /P 3 0 R /EMBD_Metadata << /SchemaVersion 1 ${metadata} >> >>`;
  return sealedPdfOf(
    [
      '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R 6 0 R] /SigFlags 3 ' +
        `${ACRO_FORM_DEFAULTS} >> >>`,
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 8 0 R /Resources << >> ' +
        '/Annots [4 0 R 5 0 R 6 0 R] >>',
      '<< /Type /Annot /Subtype /Widget /FT /Sig /T (signed) /Rect [330 646 530 690] /F 4 ' +
        '/P 3 0 R /V 7 0 R ' +
        '/Lock << /Type /SigFieldLock /Action /Include /Fields [(locked)] >> >>',
      text('locked', 770, '/Purpose (name) /Placeholder (Full name)'),
      text('open', 730, '/Purpose (email) /Placeholder (name@example.com)'),
      `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached ${SIGNATURE_SLOT} >>`,
      '<< /Length 0 >>\nstream\n\nendstream',
    ],
    SEALING_CMS,
  );
})();

/** The tokens the suite opens its fixtures with. */
export const FIELD_PLACEHOLDER_TOKENS = {
  everything: ['*'],
  /** Designs the form. */
  designer: ['doc.open', 'doc.render', 'doc.download', 'doc.forms.modify'],
  /** Fills the form in. */
  filler: ['doc.open', 'doc.render', 'doc.download', 'doc.forms.fill'],
  /** Reads the form. */
  reader: ['doc.open', 'doc.render', 'doc.forms.read'],
} as const satisfies Record<string, readonly string[]>;

export type FieldPlaceholderToken = keyof typeof FIELD_PLACEHOLDER_TOKENS;

export interface FieldPlaceholderConformanceOptions {
  label: string;
  makeEngine: () => Promise<Engine> | Engine;
  /** Open a fresh copy of `bytes` (default {@link FIELD_PLACEHOLDER_PDF}) with `scope`, acting for `identity`. */
  open: (
    engine: Engine,
    scope: readonly string[],
    identity: Identity,
    bytes?: Uint8Array,
  ) => Promise<DocumentHandle>;
}

const PAGE = toPageRef(3);
const named = (name: string): FormFieldRef => ({ kind: 'fqn', name });
const rect = (row: number) => ({ x: 40, y: 40 + row * 30, width: 200, height: 24 });

export function runFieldPlaceholderConformance(
  runner: ConformanceTestRunner,
  options: FieldPlaceholderConformanceOptions,
): void {
  const { describe, test, beforeAll, afterAll, expect } = runner;

  describe(`field placeholder conformance: ${options.label}`, () => {
    let engine: Engine;

    beforeAll(async () => {
      engine = await options.makeEngine();
    });

    afterAll(async () => {
      if (engine) await engine.destroy();
    });

    const as = async (
      token: FieldPlaceholderToken,
      body: (doc: DocumentHandle) => Promise<void>,
      bytes?: Uint8Array,
    ) => {
      const doc = await options.open(engine, FIELD_PLACEHOLDER_TOKENS[token], {}, bytes);
      try {
        await body(doc);
      } finally {
        await doc.close();
      }
    };

    const refusal = (attempt: Promise<unknown>): Promise<unknown> =>
      attempt.then(
        () => null,
        (error: unknown) => error,
      );
    const codeOf = (error: unknown) =>
      EngineError.is(error) ? error.code : error === null ? 'resolved' : String(error);
    /** The code a write is refused with, or `'resolved'`. */
    const refused = async (attempt: Promise<unknown>) => codeOf(await refusal(attempt));

    const read = async (doc: DocumentHandle, name: string) => doc.forms.get(named(name));
    const placeholderOf = async (doc: DocumentHandle, name: string) =>
      (await read(doc, name)).placeholder;
    /** Every field's placeholder, by the field's name. */
    const placeholdersOf = async (doc: DocumentHandle) =>
      Object.fromEntries(
        (await doc.forms.list()).fields.map((field) => [field.name, field.placeholder]),
      );
    const update = (doc: DocumentHandle, name: string, patch: FormFieldPatch) =>
      doc.apply({ ops: [{ type: 'forms.update', field: named(name), patch }] });
    /** A patch as untyped code could send it: what the types refuse and the engine must too. */
    const loose = (patch: Record<string, unknown>) => patch as FormFieldPatch;
    /** A text field's value; `undefined` for another kind. */
    const valueOf = (field: FormField) => (field.kind === 'text' ? field.value : undefined);

    /* ── reading ──────────────────────────────────────────────────────────── */

    test('a placeholder reads from /EMBD_Metadata, on any kind of field', async () => {
      await as('reader', async (doc) => {
        // One with space around it is none a write takes, so it reads as none.
        expect(await placeholdersOf(doc)).toEqual(FIXTURE_PLACEHOLDERS);
        // The facts beside it are their own.
        const iban = await read(doc, 'iban');
        expect([iban.groupId, iban.purpose]).toEqual(['attendee', null]);
        expect((await read(doc, 'email')).purpose).toBe('email');
        // It is no value: the field is empty.
        expect([valueOf(iban), iban.valueEntry]).toEqual(['', { kind: 'none' }]);
      });
    });

    /* ── writing ──────────────────────────────────────────────────────────── */

    test('a create names a placeholder on every kind, and it survives a save', async () => {
      let saved: Uint8Array | null = null;
      const expected = {
        made_text: 'e.g. NL12 ABCD 0123 4567 89',
        made_checkbox: 'Tick to agree',
        made_radio: 'Pick one',
        made_dropdown: 'Pick a day',
        made_list: 'Pick any',
        made_button: 'Your initials',
        made_signature: 'Sign here',
        made_plain: null,
        made_none: null,
      };
      await as('designer', async (doc) => {
        const drafts: FormFieldDraft[] = [
          { kind: 'text', name: 'made_text', placeholder: expected.made_text },
          { kind: 'checkbox', name: 'made_checkbox', placeholder: expected.made_checkbox },
          { kind: 'radio', name: 'made_radio', placeholder: expected.made_radio },
          { kind: 'combobox', name: 'made_dropdown', placeholder: expected.made_dropdown },
          { kind: 'listbox', name: 'made_list', placeholder: expected.made_list },
          { kind: 'pushbutton', name: 'made_button', placeholder: expected.made_button },
          { kind: 'signature', name: 'made_signature', placeholder: expected.made_signature },
          { kind: 'text', name: 'made_plain' },
          { kind: 'text', name: 'made_none', placeholder: null },
        ];
        const created: FormField[] = [];
        for (const [row, draft] of drafts.entries()) {
          // A radio button says what it exports.
          const exportValue = draft.kind === 'radio' ? { exportValue: 'one' } : {};
          const widgets = [{ page: PAGE, rect: rect(row), ...exportValue }];
          created.push((await doc.forms.create({ ...draft, widgets })).field);
        }
        expect(Object.fromEntries(created.map((field) => [field.name, field.placeholder]))).toEqual(
          expected,
        );
        // The new text field is empty: its placeholder is not its value.
        expect([valueOf(created[0]!), created[0]!.valueEntry]).toEqual(['', { kind: 'none' }]);
        saved = await doc.download();
      });
      await as(
        'reader',
        async (doc) => {
          expect(await placeholdersOf(doc)).toEqual({ ...FIXTURE_PLACEHOLDERS, ...expected });
        },
        saved!,
      );
    });

    test('an update sets a placeholder, keeps it when left out, and null takes it away', async () => {
      let saved: Uint8Array | null = null;
      await as('designer', async (doc) => {
        const set = await doc.forms.update(named('plain'), { placeholder: 'Your answer' });
        expect(set.field.placeholder).toBe('Your answer');
        // Another one replaces it.
        const other = await doc.forms.update(named('plain'), { placeholder: 'One line' });
        expect(other.field.placeholder).toBe('One line');
        const kept = await doc.forms.update(named('plain'), { required: true });
        expect([kept.field.placeholder, kept.field.required]).toEqual(['One line', true]);
        // A field in a group she has no right to assign: a placeholder is form design alone.
        const removed = await doc.forms.update(named('iban'), { placeholder: null });
        expect([removed.field.placeholder, removed.field.groupId]).toEqual([null, 'attendee']);
        // None to take away is no change, on a field whose stored entry reads as none too.
        for (const name of ['iban', 'spaced']) {
          const none = await doc.forms.update(named(name), { placeholder: null });
          expect(none.field.placeholder).toBe(null);
        }
        // A purpose and a placeholder are two facts: a write of one keeps the other.
        const purposed = await doc.forms.update(named('email'), { purpose: 'work-email' });
        expect([purposed.field.purpose, purposed.field.placeholder]).toEqual([
          'work-email',
          'name@example.com',
        ]);
        const hinted = await doc.forms.update(named('email'), { placeholder: 'you@work.example' });
        expect([hinted.field.purpose, hinted.field.placeholder]).toEqual([
          'work-email',
          'you@work.example',
        ]);
        // A signature field and a dropdown have one like any other.
        for (const name of ['sign_here', 'choice']) {
          const changed = await doc.forms.update(named(name), { placeholder: 'Changed' });
          expect(changed.field.placeholder).toBe('Changed');
        }
        saved = await doc.download();
      });
      await as(
        'reader',
        async (doc) => {
          expect(await placeholdersOf(doc)).toEqual({
            ...FIXTURE_PLACEHOLDERS,
            plain: 'One line',
            iban: null,
            email: 'you@work.example',
            sign_here: 'Changed',
            choice: 'Changed',
          });
        },
        saved!,
      );
    });

    test('a placeholder that is none is refused, and nothing is written', async () => {
      await as('designer', async (doc) => {
        const none = [
          '',
          ' ',
          ' hint',
          'hint ',
          '\thint',
          'hint\n',
          'p'.repeat(257),
          'first\u0000second',
          7,
          {},
        ];
        for (const placeholder of none) {
          expect(await refused(doc.forms.update(named('iban'), loose({ placeholder })))).toBe(
            EngineErrorCode.InvalidArg,
          );
          expect(await refused(update(doc, 'iban', loose({ placeholder })))).toBe(
            EngineErrorCode.InvalidArg,
          );
          const draft = {
            kind: 'text',
            name: 'never_made',
            placeholder,
          } as unknown as FormFieldDraft;
          expect(await refused(doc.forms.create(draft))).toBe(EngineErrorCode.InvalidArg);
        }
        expect(await placeholderOf(doc, 'iban')).toBe('NL12 ABCD 0123 4567 89');
        expect(await refused(doc.forms.get(named('never_made')))).toBe(EngineErrorCode.NotFound);
      });
    });

    test('text in any language survives a write, a save and a reopen', async () => {
      const texts = {
        // Right to left, a surrogate pair, and the longest one, with both in it.
        made_hebrew: HEBREW,
        made_emoji: `${EMOJI} ${EMOJI}`,
        made_longest: LONGEST,
        made_latin: 'p'.repeat(256),
        made_mixed: `e.g. ${HEBREW} (${EMOJI}) \u65e5\u4ed8 caf\u00e9`,
        // Any character but a NUL is kept as it was written.
        made_syntax: 'a(b)\\c <d> [e] /f %g',
        made_lines: 'two\nlines',
        made_control: 'a\u0001b',
      };
      expect(LONGEST.length).toBe(256);
      let saved: Uint8Array | null = null;
      await as('designer', async (doc) => {
        for (const [row, [name, placeholder]] of Object.entries(texts).entries()) {
          // Half by a create, half by an update of a field made without one.
          const widgets = [{ page: PAGE, rect: rect(row) }];
          if (row % 2 === 0) {
            const { field } = await doc.forms.create({ kind: 'text', name, placeholder, widgets });
            expect(field.placeholder).toBe(placeholder);
          } else {
            await doc.forms.create({ kind: 'text', name, widgets });
            const { field } = await doc.forms.update(named(name), { placeholder });
            expect(field.placeholder).toBe(placeholder);
          }
          expect(await placeholderOf(doc, name)).toBe(placeholder);
        }
        // The fixture's own, stored by another writer, goes through a write unchanged.
        await doc.forms.update(named('hebrew'), { required: true });
        saved = await doc.download();
      });
      await as(
        'reader',
        async (doc) => {
          expect(await placeholdersOf(doc)).toEqual({ ...FIXTURE_PLACEHOLDERS, ...texts });
        },
        saved!,
      );
    });

    test('a fill leaves the placeholder, and it is never the value', async () => {
      let saved: Uint8Array | null = null;
      await as('filler', async (doc) => {
        const { field: filled } = await doc.forms.setValue(named('email'), {
          value: 'dana@example.com',
        });
        expect([valueOf(filled), filled.placeholder]).toEqual([
          'dana@example.com',
          'name@example.com',
        ]);
        // Emptied again, the field holds no value: the placeholder never fills it in.
        const { field: emptied } = await doc.forms.setValue(named('email'), { value: '' });
        expect([valueOf(emptied), emptied.placeholder]).toEqual(['', 'name@example.com']);
        await doc.forms.setValue(named('hebrew'), { value: 'Dana' });
        saved = await doc.download();
      });
      await as(
        'reader',
        async (doc) => {
          expect(await placeholdersOf(doc)).toEqual(FIXTURE_PLACEHOLDERS);
          expect(valueOf(await read(doc, 'hebrew'))).toBe('Dana');
          expect(valueOf(await read(doc, 'email'))).toBe('');
        },
        saved!,
      );
    });

    /* ── changes ──────────────────────────────────────────────────────────── */

    test('undo puts a placeholder back, and its undo sets it again', async () => {
      await as('designer', async (doc) => {
        const changed = await update(doc, 'iban', { placeholder: HEBREW });
        expect(changed.meta.undoable).toBe(true);
        const undone = await doc.apply({ undoOf: changed.meta.opId });
        expect(await placeholderOf(doc, 'iban')).toBe('NL12 ABCD 0123 4567 89');
        await doc.apply({ undoOf: undone.meta.opId });
        expect(await placeholderOf(doc, 'iban')).toBe(HEBREW);

        // After a later change to the field, the undo puts the placeholder back by value.
        const removed = await update(doc, 'sign_here', { placeholder: null });
        await update(doc, 'sign_here', { required: true });
        await doc.apply({ undoOf: removed.meta.opId });
        const restored = await read(doc, 'sign_here');
        expect([restored.placeholder, restored.required]).toEqual(['Sign here', true]);

        // The undo of a create with one takes the field away, and its undo makes it again.
        const made = await doc.apply({
          ops: [
            {
              type: 'forms.create',
              draft: {
                kind: 'text',
                name: 'made',
                placeholder: EMOJI,
                widgets: [{ page: PAGE, rect: rect(0) }],
              },
            },
          ],
        });
        const unmade = await doc.apply({ undoOf: made.meta.opId });
        expect(await refused(doc.forms.get(named('made')))).toBe(EngineErrorCode.NotFound);
        await doc.apply({ undoOf: unmade.meta.opId });
        expect(await placeholderOf(doc, 'made')).toBe(EMOJI);
      });
    });

    test('an update that expects a placeholder applies only to a field that has it', async () => {
      await as('designer', async (doc) => {
        const expecting = (name: string, placeholder: string | null) =>
          doc.apply({
            ops: [
              {
                type: 'forms.update',
                field: named(name),
                patch: { placeholder: 'Changed' },
                expect: { placeholder },
              },
            ],
          });
        expect(await refused(expecting('iban', null))).toBe(EngineErrorCode.ChangeConflict);
        expect(await refused(expecting('iban', 'another'))).toBe(EngineErrorCode.ChangeConflict);
        expect(await placeholderOf(doc, 'iban')).toBe('NL12 ABCD 0123 4567 89');
        await expecting('iban', 'NL12 ABCD 0123 4567 89');
        expect(await placeholderOf(doc, 'iban')).toBe('Changed');
        // A field with none is expected as `null`.
        await expecting('plain', null);
        expect(await placeholderOf(doc, 'plain')).toBe('Changed');
      });
    });

    /* ── copies ───────────────────────────────────────────────────────────── */

    test('a copy keeps a placeholder', async () => {
      await as('designer', async (doc) => {
        await doc.forms.update(named('plain'), { placeholder: LONGEST });
        const copied = await doc.forms.copy([
          named('email'),
          named('plain'),
          named('hebrew'),
          named('spaced'),
          named('sign_here'),
        ]);
        expect(copied.fields.map((field) => [field.purpose, field.placeholder])).toEqual([
          ['email', 'name@example.com'],
          [null, LONGEST],
          [null, HEBREW],
          [null, null],
          [null, 'Sign here'],
        ]);
        expect(copied.dropped).toEqual([]);
      });
    });

    test('an export and an import keep a placeholder, with form design alone', async () => {
      type Bundle = Awaited<ReturnType<DocumentHandle['forms']['export']>>;
      let ungrouped: Bundle | null = null;
      let everything: Bundle | null = null;
      let blank: Uint8Array | null = null;
      await as('everything', async (doc) => {
        await doc.forms.update(named('plain'), { placeholder: `${EMOJI} ${HEBREW}` });
        const fields = [named('plain'), named('spaced'), named('sign_here')];
        ungrouped = await doc.forms.export({ fields });
        // With a field in a group the designer may not assign, for the restore below.
        everything = await doc.forms.export({ fields: [named('iban'), ...fields] });
        // A bundle's field is the field as a read returns it.
        expect(everything.fields.map(({ data }) => [data.name, data.placeholder])).toEqual([
          ['iban', 'NL12 ABCD 0123 4567 89'],
          ['plain', `${EMOJI} ${HEBREW}`],
          ['spaced', null],
          ['sign_here', 'Sign here'],
        ]);
        for (const { ref } of (await doc.forms.list()).fields) await doc.forms.delete(ref);
        blank = await doc.download();
      });
      const expected = {
        plain: `${EMOJI} ${HEBREW}`,
        spaced: null,
        sign_here: 'Sign here',
      };
      let saved: Uint8Array | null = null;
      await as(
        'designer',
        async (doc) => {
          const imported = await doc.forms.import(ungrouped!, { attribution: 'stamp' });
          expect(
            Object.fromEntries(imported.fields.map((field) => [field.name, field.placeholder])),
          ).toEqual(expected);
          expect(imported.dropped).toEqual([]);
          saved = await doc.download();
        },
        blank!,
      );
      await as(
        'reader',
        async (doc) => {
          expect(await placeholdersOf(doc)).toEqual(expected);
        },
        saved!,
      );
      await as(
        'everything',
        async (doc) => {
          const restored = await doc.forms.import(everything!, { attribution: 'restore' });
          const iban = restored.fields.find((field) => field.name === 'iban')!;
          expect([iban.placeholder, iban.groupId]).toEqual(['NL12 ABCD 0123 4567 89', 'attendee']);
        },
        blank!,
      );
    });

    /* ── rights ───────────────────────────────────────────────────────────── */

    test('it takes form design: enough on its own, and refused without it', async () => {
      await as('filler', async (doc) => {
        const writes: (() => Promise<unknown>)[] = [
          () => doc.forms.update(named('plain'), { placeholder: 'hint' }),
          () => doc.forms.update(named('iban'), { placeholder: null }),
          () => update(doc, 'plain', { placeholder: 'hint' }),
          () => doc.forms.create({ kind: 'text', name: 'never_made', placeholder: 'hint' }),
        ];
        for (const write of writes) {
          const error = await refusal(write());
          expect(codeOf(error)).toBe(EngineErrorCode.Forbidden);
          expect((error as EngineError).details).toMatchObject({ required: 'doc.forms.modify' });
        }
        // She reads it.
        expect(await placeholderOf(doc, 'iban')).toBe('NL12 ABCD 0123 4567 89');
      });
      await as('reader', async (doc) => {
        expect(await refused(doc.forms.update(named('plain'), { placeholder: 'hint' }))).toBe(
          EngineErrorCode.Forbidden,
        );
        expect(await placeholderOf(doc, 'iban')).toBe('NL12 ABCD 0123 4567 89');
      });
    });

    /* ── signatures ───────────────────────────────────────────────────────── */

    test('a field a signature locked takes no placeholder, as it takes no purpose', async () => {
      await as(
        'everything',
        async (doc) => {
          expect(await placeholdersOf(doc)).toEqual({
            signed: null,
            locked: 'Full name',
            open: 'name@example.com',
          });
          const writes: FormFieldPatch[] = [
            { placeholder: 'Changed' },
            { placeholder: null },
            { purpose: 'changed' },
            { purpose: null },
          ];
          for (const patch of writes) {
            expect(await refused(doc.forms.update(named('locked'), patch))).toBe(
              EngineErrorCode.ProtectedDocument,
            );
            expect(await refused(update(doc, 'locked', patch))).toBe(
              EngineErrorCode.ProtectedDocument,
            );
          }
          const locked = await read(doc, 'locked');
          expect([locked.purpose, locked.placeholder]).toEqual(['name', 'Full name']);
        },
        FIELD_PLACEHOLDER_SIGNED_PDF,
      );
    });

    test('on a field a signature covers and leaves open, it is written and judged as a purpose is', async () => {
      /** What the signature makes of the field `open` after `patch`: the verdict and the rules behind it. */
      const judged = async (patch: FormFieldPatch) => {
        let judgement: { verdict: string; findings: string[] } | null = null;
        await as(
          'everything',
          async (doc) => {
            const { field } = await doc.forms.update(named('open'), patch);
            expect(field).toMatchObject({ ...patch });
            const analysis = await doc.signatures.analyze({
              since: { signatureIndex: 0 },
              until: 'working-copy',
            });
            judgement = {
              verdict: analysis.verdict,
              findings: analysis.current.findings
                .map((finding) => `${finding.rule}: ${finding.verdict}`)
                .sort(),
            };
          },
          FIELD_PLACEHOLDER_SIGNED_PDF,
        );
        return judgement!;
      };
      const placeholder = await judged({ placeholder: 'Changed' });
      const purpose = await judged({ purpose: 'changed' });
      expect(placeholder).toEqual(purpose);
      // Both are a change of the form's design after the signature: not a fill.
      expect(placeholder.verdict).toBe('forbidden');
    });
  });
}
