/**
 * Signing as a person's last step, the same on every engine. Two people have
 * fields on one page, each a group of their own, and each seals their part
 * with one signature after filling it in:
 *   - a mark drawn into a signature field (`forms.setSignatureAppearance`)
 *     seals nothing and locks nothing, and can be replaced or taken out;
 *   - a signing with no `appearance` keeps what the field shows: the mark
 *     that was drawn in, or nothing for a field that holds none;
 *   - what was written before the signing is inside the signed revision, the
 *     day of signing among it;
 *   - once a signing is prepared the form reads as it will be sealed and takes
 *     no change, until the signing is completed or cancelled: what a last
 *     check of the form reads there is what the signature covers;
 *   - the signature locks its signer's group and leaves the next signer's
 *     fields open;
 *   - after the next signer finished the same way, what changed since the
 *     first signature is permitted, so the first signature still holds.
 *
 * And the one rule for "holds a value" ({@link fieldHoldsValue}), kind by
 * kind: what a signing with no lock locks among the fields anyone fills in
 * is what the rule says of each field as it was read before the signing.
 */
import { appearanceRaster, maxAlpha, maxDifference } from './appearanceRasters';
import { pdfOf } from './pdfOf';
import type { ConformanceTestRunner } from './runMetadataConformance';
import { BANDS_JPEG, BANDS_PNG } from './stampFixtures';
import type { Identity } from '../auth/scope/types';
import type { DocumentHandle } from '../engine/DocumentHandle';
import type { Engine } from '../engine/Engine';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import type { FormField } from '../forms/field';
import { fieldHoldsValue, fieldValueFactsOf } from '../forms/holdsValue';
import type { FormFieldRef } from '../identity/FormFieldRef';
import { toPageRef } from '../identity/PageRef';

/** A DER `SEQUENCE`: what a completion takes as a CMS, without judging it. */
const PLACEHOLDER_CMS = new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02]);

/** One empty 400 × 400 page (object 3). */
const PAGE_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Contents 4 0 R /Resources << >> >>',
  '<< /Length 0 >>\nstream\n\nendstream',
]);

const PAGE = toPageRef(3);
const field = (name: string): FormFieldRef => ({ kind: 'fqn', name });

/**
 * A radio group `pick` (object 4) whose two buttons export what `/Opt` says:
 * an empty string for the first, which is on, and `b` for the second. The
 * runtime reads a button that exports nothing as exporting `Yes`, so a group
 * with a button on never reads an empty value.
 */
const EMPTY_EXPORT_RADIO_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] /DA (/Helv 10 Tf 0 g) ' +
    '/DR << /Font << /Helv << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >> >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Contents 8 0 R /Resources << >> ' +
    '/Annots [5 0 R 6 0 R] >>',
  '<< /FT /Btn /Ff 32768 /T (pick) /Kids [5 0 R 6 0 R] /V /0 /Opt [() (b)] >>',
  '<< /Type /Annot /Subtype /Widget /Parent 4 0 R /Rect [20 340 36 356] /F 4 /P 3 0 R ' +
    '/AS /0 /AP << /N << /0 7 0 R /Off 7 0 R >> >> >>',
  '<< /Type /Annot /Subtype /Widget /Parent 4 0 R /Rect [50 340 66 356] /F 4 /P 3 0 R ' +
    '/AS /Off /AP << /N << /1 7 0 R /Off 7 0 R >> >> >>',
  '<< /Type /XObject /Subtype /Form /BBox [0 0 16 16] /Length 0 >>\nstream\n\nendstream',
  '<< /Length 0 >>\nstream\n\nendstream',
]);

/**
 * One field anyone fills in for each kind and each state, by name, with
 * whether it holds a value. A push button that takes no image and holds no
 * picture holds none: nobody fills it in, and it is no value.
 */
const HOLDS_A_VALUE: Readonly<Record<string, boolean>> = {
  text_filled: true,
  text_empty: false,
  check_on: true,
  check_off: false,
  radio_chosen: true,
  radio_none: false,
  drop_chosen: true,
  drop_none: false,
  list_chosen: true,
  list_none: false,
  image_filled: true,
  image_empty: false,
  button_plain: false,
};

/** What every party may do: open, look, read the form and download the file. */
const SEE = ['doc.open', 'doc.render', 'doc.download', 'doc.forms.read'] as const;
/** A signer's permissions: their own group's fields to fill in and to sign. */
const signerScope = (group: string): string[] => [
  ...SEE,
  `fields:fill:group=${group}`,
  `fields:sign:group=${group}`,
];

const BUYER: Identity = { userId: 'u_381', displayName: 'Dana Smith' };
const SELLER: Identity = { userId: 'u_204', displayName: 'Ada Lovelace' };

/** What a signing in this suite names: the field, and never an appearance. */
export interface SigningFlowSigning {
  field: FormFieldRef;
}

export interface SigningFlowConformanceOptions {
  label: string;
  makeEngine: () => Promise<Engine> | Engine;
  /** Open a fresh copy of `bytes` with `scope`, acting for `identity`. */
  open: (
    engine: Engine,
    scope: readonly string[],
    identity: Identity,
    bytes: Uint8Array,
  ) => Promise<DocumentHandle>;
  /**
   * Sign and complete `signing` on `doc`, with no appearance. Left out:
   * prepare, then complete with a placeholder CMS, which an engine that
   * judges the CMS refuses.
   */
  sign?: (doc: DocumentHandle, signing: SigningFlowSigning) => Promise<void>;
}

export function runSigningFlowConformance(
  runner: ConformanceTestRunner,
  options: SigningFlowConformanceOptions,
): void {
  const { describe, test, beforeAll, afterAll, expect } = runner;

  describe(`signing flow conformance: ${options.label}`, () => {
    let engine: Engine;
    /** The contract as its sender left it: each signer's fields placed, nothing filled in. */
    let contract: Uint8Array;

    beforeAll(async () => {
      engine = await options.makeEngine();
      const author = await options.open(engine, ['*'], {}, PAGE_PDF);
      try {
        const text = (name: string, groupId: string, y: number, more: object = {}) =>
          author.forms.create({
            kind: 'text',
            name,
            groupId,
            widgets: [{ page: PAGE, rect: { x: 20, y, width: 160, height: 22 } }],
            ...more,
          });
        const signatureField = (name: string, groupId: string, x: number) =>
          author.forms.create({
            kind: 'signature',
            name,
            groupId,
            purpose: 'signature',
            required: true,
            widgets: [{ page: PAGE, rect: { x, y: 300, width: 150, height: 50 } }],
          });
        await text('buyer_name', 'buyer', 20, { required: true, purpose: 'name' });
        await text('buyer_date', 'buyer', 60, { readOnly: true, purpose: 'date-signed' });
        await signatureField('buyer_sig', 'buyer', 20);
        await text('seller_name', 'seller', 140, { required: true, purpose: 'name' });
        await text('seller_date', 'seller', 180, { readOnly: true, purpose: 'date-signed' });
        await signatureField('seller_sig', 'seller', 220);
        contract = await author.download();
      } finally {
        await author.close();
      }
    });

    afterAll(async () => {
      await engine?.destroy();
    });

    const withDoc = async <T>(
      scope: readonly string[],
      identity: Identity,
      bytes: Uint8Array,
      run: (doc: DocumentHandle) => Promise<T>,
    ): Promise<T> => {
      const doc = await options.open(engine, scope, identity, bytes);
      try {
        return await run(doc);
      } finally {
        await doc.close();
      }
    };

    const sign = async (doc: DocumentHandle, signing: SigningFlowSigning) => {
      if (options.sign) return options.sign(doc, signing);
      const prepared = await doc.signatures.prepare(signing);
      await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: PLACEHOLDER_CMS,
        expectedVersion: prepared.expectedVersion,
      });
    };

    /** `'resolved'`, or the code a refused `attempt` failed with. */
    const outcome = (attempt: Promise<unknown>): Promise<string> =>
      attempt.then(
        () => 'resolved',
        (error: unknown) => (EngineError.is(error) ? error.code : String(error)),
      );

    /** A signature field's one box, as the form lists it. */
    const boxOf = async (doc: DocumentHandle, name: string) => {
      const { fields, widgets } = await doc.forms.list();
      const own = fields.find((each) => each.name === name)!;
      return widgets.find(
        (row) =>
          row.ref.kind === 'objectNumber' && row.ref.objectNumber === own.widgets[0]!.objectNumber,
      )!;
    };

    /** What a field's box draws. */
    const pictureOf = async (doc: DocumentHandle, name: string) =>
      appearanceRaster(doc.page(PAGE), (await boxOf(doc, name)).ref, 'forms');

    /** Each field's lock, by name: the index of the signature that locked it, or `null`. */
    const locksOf = async (doc: DocumentHandle): Promise<Record<string, number | null>> =>
      Object.fromEntries(
        (await doc.forms.list()).fields.map((each) => [
          each.name,
          each.lockedBy?.signatureIndex ?? null,
        ]),
      );

    /**
     * One signer's part: their name, their mark, the day of signing as the last write, then
     * one signature with no appearance. Resolves the file as it is after.
     */
    const finishAs = (
      party: 'buyer' | 'seller',
      identity: Identity,
      day: string,
      bytes: Uint8Array,
    ): Promise<Uint8Array> =>
      withDoc(signerScope(party), identity, bytes, async (doc) => {
        await doc.forms.setValue(field(`${party}_name`), { value: identity.displayName! });
        await doc.forms.setSignatureAppearance(field(`${party}_sig`), BANDS_PNG);
        await doc.apply({
          ops: [{ type: 'forms.setValue', field: field(`${party}_date`), value: { value: day } }],
        });
        await sign(doc, { field: field(`${party}_sig`) });
        return doc.download();
      });

    test('a mark drawn in seals nothing, and is replaced or taken out before the signing', async () => {
      await withDoc(signerScope('buyer'), BUYER, contract, async (doc) => {
        await doc.forms.setSignatureAppearance(field('buyer_sig'), BANDS_PNG);
        expect((await boxOf(doc, 'buyer_sig')).hasMark).toBe(true);
        expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
        // Nothing is locked: the other fields are still theirs to fill in.
        expect(await locksOf(doc)).toMatchObject({ buyer_name: null, buyer_date: null });
        expect(await outcome(doc.forms.setValue(field('buyer_name'), { value: 'Dana' }))).toBe(
          'resolved',
        );
        // Another mark takes its place, and `null` takes it out.
        const first = await pictureOf(doc, 'buyer_sig');
        await doc.forms.setSignatureAppearance(field('buyer_sig'), BANDS_JPEG);
        expect((await boxOf(doc, 'buyer_sig')).hasMark).toBe(true);
        await doc.forms.setSignatureAppearance(field('buyer_sig'), null);
        expect((await boxOf(doc, 'buyer_sig')).hasMark).toBe(false);
        expect(maxAlpha(first) > 0).toBe(true);
        // The other signer's field is not theirs to mark.
        expect(
          await outcome(doc.forms.setSignatureAppearance(field('seller_sig'), BANDS_PNG)),
        ).toBe(EngineErrorCode.Forbidden);
      });
    });

    test('a signing with no appearance keeps the mark the field shows', async () => {
      await withDoc(signerScope('buyer'), BUYER, contract, async (doc) => {
        await doc.forms.setSignatureAppearance(field('buyer_sig'), BANDS_PNG);
        const drawn = await pictureOf(doc, 'buyer_sig');
        await sign(doc, { field: field('buyer_sig') });
        const signed = (await doc.signatures.list()).signatures.find(
          (each) => each.fieldName === 'buyer_sig',
        )!;
        expect(signed.signed).toBe(true);
        expect((await boxOf(doc, 'buyer_sig')).hasMark).toBe(true);
        const shown = await pictureOf(doc, 'buyer_sig');
        expect([shown.width, shown.height]).toEqual([drawn.width, drawn.height]);
        expect(maxDifference(shown, drawn)).toBe(0);
      });
    });

    test('a field that holds no mark is signed with nothing to show', async () => {
      await withDoc(signerScope('buyer'), BUYER, contract, async (doc) => {
        await sign(doc, { field: field('buyer_sig') });
        const signed = (await doc.signatures.list()).signatures.find(
          (each) => each.fieldName === 'buyer_sig',
        )!;
        expect(signed.signed).toBe(true);
        // A signed field reads as holding a mark, and this one draws nothing at all.
        expect((await boxOf(doc, 'buyer_sig')).hasMark).toBe(true);
        expect(maxAlpha(await pictureOf(doc, 'buyer_sig'))).toBe(0);
      });
    });

    test('the day written before the signing is in the signed revision, and the signer’s fields are locked', async () => {
      await withDoc(signerScope('buyer'), BUYER, contract, async (doc) => {
        await doc.forms.setValue(field('buyer_name'), { value: 'Dana Smith' });
        await doc.forms.setSignatureAppearance(field('buyer_sig'), BANDS_PNG);
        await doc.apply({
          ops: [
            { type: 'forms.setValue', field: field('buyer_date'), value: { value: '2026-11-30' } },
          ],
        });
        await sign(doc, { field: field('buyer_sig') });

        const { signatures, revisions } = await doc.signatures.list();
        const signed = signatures.find((each) => each.fieldName === 'buyer_sig')!;
        expect(signed.coverage).toBe('whole-revision');
        // The bytes the signature covers, read on their own, hold the date and the name.
        const sealed = await doc.signatures.downloadRevision(revisions.length - 1);
        await withDoc(['*'], {}, sealed, async (revision) => {
          const read = Object.fromEntries(
            (await revision.forms.list()).fields.map((each) => [
              each.name,
              'value' in each ? each.value : null,
            ]),
          );
          expect(read).toMatchObject({ buyer_name: 'Dana Smith', buyer_date: '2026-11-30' });
        });

        // Their fields are final; the next signer's are not.
        expect(await locksOf(doc)).toEqual({
          buyer_name: signed.index,
          buyer_date: signed.index,
          buyer_sig: null,
          seller_name: null,
          seller_date: null,
          seller_sig: null,
        });
        const buyerName = await doc.forms.get(field('buyer_name'));
        expect(doc.security.allowsField('fill', buyerName)).toBe(false);
        expect(await outcome(doc.forms.setValue(buyerName.ref, { value: 'Someone else' }))).toBe(
          EngineErrorCode.ProtectedDocument,
        );
        expect(
          await outcome(
            doc.apply({
              ops: [
                {
                  type: 'forms.setValue',
                  field: field('buyer_date'),
                  value: { value: '2027-01-01' },
                },
              ],
            }),
          ),
        ).toBe(EngineErrorCode.ProtectedDocument);
      });
    });

    test('a prepared signing: the form reads as it will be sealed, and takes no change until it is cancelled', async () => {
      await withDoc(signerScope('buyer'), BUYER, contract, async (doc) => {
        await doc.forms.setValue(field('buyer_name'), { value: 'Dana Smith' });
        await doc.forms.setSignatureAppearance(field('buyer_sig'), BANDS_PNG);
        const prepared = await doc.signatures.prepare({ field: field('buyer_sig') });

        /** The name and whether the signature field holds a mark, as the form lists them now. */
        const held = async () => {
          const name = await doc.forms.get(field('buyer_name'));
          return ['value' in name ? name.value : null, (await boxOf(doc, 'buyer_sig')).hasMark];
        };
        // What was written before the prepare reads back, the mark among it.
        expect(await held()).toEqual(['Dana Smith', true]);
        // A value, a change with one op, and the mark taken out are each refused.
        expect(await outcome(doc.forms.setValue(field('buyer_name'), { value: '' }))).toBe(
          EngineErrorCode.SigningPending,
        );
        expect(
          await outcome(
            doc.apply({
              ops: [
                { type: 'forms.setValue', field: field('buyer_name'), value: { value: 'Other' } },
              ],
            }),
          ),
        ).toBe(EngineErrorCode.SigningPending);
        expect(await outcome(doc.forms.setSignatureAppearance(field('buyer_sig'), null))).toBe(
          EngineErrorCode.SigningPending,
        );
        // None of them reads back: the form is still the one that was prepared.
        expect(await held()).toEqual(['Dana Smith', true]);

        // Cancelled, the same change goes through.
        expect((await doc.signatures.cancel(prepared.signingId)).status).toBe('cancelled');
        expect(await outcome(doc.forms.setValue(field('buyer_name'), { value: '' }))).toBe(
          'resolved',
        );
        expect(await held()).toEqual(['', true]);
      });
    });

    /** What the rule says of each field anyone fills in, as a read gives the field, by name. */
    const ruleOf = (fields: readonly FormField[]): Record<string, boolean> =>
      Object.fromEntries(
        fields
          .filter((each) => each.assignment.kind === 'anyone')
          .map((each) => [each.name, fieldHoldsValue(fieldValueFactsOf(each))]),
      );

    /** Whether a signature locked each field anyone fills in, by name. */
    const lockedOf = (fields: readonly FormField[]): Record<string, boolean> =>
      Object.fromEntries(
        fields
          .filter((each) => each.assignment.kind === 'anyone')
          .map((each) => [each.name, each.lockedBy !== null]),
      );

    test('what holds a value, kind by kind, is what a signing with no lock locks', async () => {
      const anyone = { assignment: { kind: 'anyone' as const } };
      let row = 0;
      const at = (width = 120, height = 18) => ({
        page: PAGE,
        rect: { x: 200, y: 10 + 26 * row++, width, height },
      });
      const options = [
        { label: 'One', value: 'one' },
        { label: 'Two', value: 'two' },
      ];
      const buttons = () => [
        { ...at(16, 16), exportValue: 'a' },
        { ...at(16, 16), exportValue: 'b' },
      ];
      const form = await withDoc(['*'], {}, contract, async (author) => {
        for (const name of ['text_filled', 'text_empty']) {
          await author.forms.create({ kind: 'text', name, ...anyone, widgets: [at()] });
        }
        for (const name of ['check_on', 'check_off']) {
          await author.forms.create({ kind: 'checkbox', name, ...anyone, widgets: [at(16, 16)] });
        }
        for (const name of ['radio_chosen', 'radio_none']) {
          await author.forms.create({ kind: 'radio', name, ...anyone, widgets: buttons() });
        }
        for (const name of ['drop_chosen', 'drop_none']) {
          await author.forms.create({
            kind: 'combobox',
            name,
            ...anyone,
            options,
            widgets: [at()],
          });
        }
        for (const name of ['list_chosen', 'list_none']) {
          await author.forms.create({
            kind: 'listbox',
            name,
            ...anyone,
            options,
            widgets: [at(120, 30)],
          });
        }
        for (const name of ['image_filled', 'image_empty']) {
          await author.forms.create({
            kind: 'pushbutton',
            name,
            takesImage: true,
            ...anyone,
            widgets: [at(60, 30)],
          });
        }
        await author.forms.create({
          kind: 'pushbutton',
          name: 'button_plain',
          ...anyone,
          widgets: [at(60, 18)],
        });
        await author.forms.setValue(field('text_filled'), { value: 'hello' });
        await author.forms.setValue(field('check_on'), { checked: true });
        await author.forms.setValue(field('radio_chosen'), { value: 'b' });
        await author.forms.setValue(field('drop_chosen'), { value: 'two' });
        await author.forms.setValue(field('list_chosen'), { selectedValues: ['one'] });
        await author.forms.setButtonImage(field('image_filled'), BANDS_PNG);
        return author.download();
      });

      await withDoc(['*'], BUYER, form, async (doc) => {
        const before = (await doc.forms.list()).fields;
        // The rule, on each field as a read gives it: every kind and state as named.
        expect(ruleOf(before)).toEqual(HOLDS_A_VALUE);
        // The buyer signs with no lock: the engine's own default locks the fields anyone
        // fills in that hold a value, and leaves the others open.
        await sign(doc, { field: field('buyer_sig') });
        expect(lockedOf((await doc.forms.list()).fields)).toEqual(HOLDS_A_VALUE);
      });
    });

    test('a radio group whose chosen button exports nothing in the file holds a value', async () => {
      const form = await withDoc(['*'], {}, EMPTY_EXPORT_RADIO_PDF, async (author) => {
        await author.forms.update(field('pick'), { assignment: { kind: 'anyone' } });
        await author.forms.create({
          kind: 'signature',
          name: 'buyer_sig',
          groupId: 'buyer',
          widgets: [{ page: PAGE, rect: { x: 20, y: 300, width: 150, height: 50 } }],
        });
        return author.download();
      });
      await withDoc(['*'], BUYER, form, async (doc) => {
        const pick = await doc.forms.get(field('pick'));
        // Its first button is on, and reads as exporting `Yes` where the file says nothing.
        expect(pick).toMatchObject({ kind: 'radio', value: 'Yes' });
        expect(pick.kind === 'radio' && pick.widgets.map((widget) => widget.checked)).toEqual([
          true,
          false,
        ]);
        expect(fieldHoldsValue(fieldValueFactsOf(pick))).toBe(true);
        await sign(doc, { field: field('buyer_sig') });
        expect((await doc.forms.get(field('pick'))).lockedBy === null).toBe(false);
      });
    });

    test('the next signer finishes the same way, and the first signature still holds', async () => {
      const afterBuyer = await finishAs('buyer', BUYER, '2026-11-30', contract);
      // The seller opens what the buyer left: the buyer's part is final for them too.
      await withDoc(signerScope('seller'), SELLER, afterBuyer, async (doc) => {
        const locks = await locksOf(doc);
        expect(locks.buyer_name !== null).toBe(true);
        expect(locks.seller_name).toBe(null);
        const sellerSig = await doc.forms.get(field('seller_sig'));
        expect(doc.security.allowsField('sign', sellerSig)).toBe(true);
        expect(doc.security.allowsField('fill', await doc.forms.get(field('seller_name')))).toBe(
          true,
        );
      });
      const afterSeller = await finishAs('seller', SELLER, '2026-12-01', afterBuyer);

      await withDoc(['*'], {}, afterSeller, async (doc) => {
        const { signatures } = await doc.signatures.list();
        const signed = signatures.filter((each) => each.signed).map((each) => each.fieldName);
        expect(signed.sort()).toEqual(['buyer_sig', 'seller_sig']);
        const first = signatures.find((each) => each.fieldName === 'buyer_sig')!;
        // What the seller did after the buyer's signature is what a later signer may do.
        const analysis = await doc.signatures.analyze({ since: { signatureIndex: first.index } });
        expect(analysis.verdict).toBe('permitted');
        // Both marks show, and every field of both is final.
        expect((await boxOf(doc, 'buyer_sig')).hasMark).toBe(true);
        expect((await boxOf(doc, 'seller_sig')).hasMark).toBe(true);
        const locks = await locksOf(doc);
        const unlocked = Object.keys(locks).filter(
          (name) => !name.endsWith('_sig') && locks[name] === null,
        );
        expect(unlocked).toEqual([]);
      });
    });
  });
}
