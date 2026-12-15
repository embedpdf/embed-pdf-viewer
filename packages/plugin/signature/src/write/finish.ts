/**
 * Signing as the last step. `finish()` seals one person's part with one signature: it picks
 * their signature field, writes the day of signing into their `date-signed` fields, writes
 * what they are still typing, checks their fields with the form plugin's `validateValues()`
 * and that the signature field holds a mark, asks for the key, has the engine prepare the
 * signing, checks the form the engine prepared, and only then lets the key sign, through the
 * one-shot sealing of `write/sign.ts`, which keeps the mark the field shows. The signature
 * covers the revision the date was written into, and its lock makes the person's fields final.
 *
 * What is sealed is what was checked, and what the person sees:
 *   - the day of signing is written before anything is checked: a rule or a calculation of the
 *     form may read it, and the day the person started would answer for another form than the
 *     one that is sealed. It is written once more when the key is in hand, which changes
 *     nothing unless the day turned while the key was asked for;
 *   - text typed into a box and not left yet is written next, as a download writes it, and
 *     so is every change still held back (`writeTyping()` of `write/sign.ts`). Typed text the
 *     form's own rules refuse makes the form incomplete: the person meant another value than
 *     the one the field kept. The form plugin keeps such an edit until its person has dealt
 *     with it, so that holds however long before the call the box was left: a press on a
 *     button takes the cursor out of the box well before it arrives as a click. Typed text
 *     whose write fails stays typed, and the next `finish()` writes it;
 *   - the last check is made after the engine has prepared the signing. From the prepare on
 *     the engine refuses every change, whoever makes it, so nothing changes between that check
 *     and the seal;
 *   - that check is of the form as the engine holds it, read from the engine for it
 *     (`validateConfirmed()`): the values, the mark in the signature field, and the fields the
 *     lock names. The form as it shows is not asked: a change shown there may be one the
 *     engine is about to refuse.
 *
 * Whatever can refuse does so before anything is checked or written. The key is asked for
 * only once the form is complete, since a key may ask the person for something. A form found
 * incomplete has the day of signing and the typed text written, and so has one whose key isn't
 * handed over or whose signing fails: it is today's date, and the next `finish()` writes it
 * again. A form found incomplete once the signing is prepared has that signing cancelled, with
 * the key not asked to sign.
 *
 * What the signature locks is the engine's to say for a field in a group (its group) and the
 * field's own for one that carries a `/Lock`. For a field in no group `finish()` says it: the
 * fields in no group that hold a value, so what the person signed stays as they signed it
 * and what is still empty stays open for whoever comes next. The lock is part of what the
 * engine prepares, so it is chosen before the prepare and compared after it with the form the
 * engine holds. Where they differ, a change got in between: the signing is cancelled and
 * prepared again with the lock of the form the engine held.
 */
import { PluginError, snapshotInput } from '@embedpdf/core';
import type { SignerPort } from '@embedpdf/core-signature';
import {
  fieldHoldsValue,
  fieldValueFactsOf,
  type FieldLockSpec,
  type FormField,
  type FormFieldRef,
  type FormSnapshot,
} from '@embedpdf/engine-core/runtime';

import type {
  SignatureCapability,
  SignatureFinishOptions,
  SignatureFinishResult,
} from '../contract';
import type { SignatureReads } from '../read/signatures';
import type { SignatureContext, SignatureServices } from '../services';
import { verb } from '../services/errors';
import type { SignaturesMirror } from '../sync/signatures';
import type { SignatureSigning } from './sign';

type Incomplete = Extract<SignatureFinishResult, { status: 'incomplete' }>;

/**
 * A prepared signing that was cancelled because the form the engine held takes another lock
 * than the one prepared: `filled` are the fields in no group that hold a value in that form.
 */
interface Changed {
  readonly status: 'changed';
  readonly filled: readonly string[];
}

/**
 * How often `finish()` prepares a signing before it gives up: once, and again each time the
 * form the engine prepared takes another lock than the one chosen before the prepare.
 */
const ATTEMPTS = 3;

/**
 * The lock one prepare asks for. `own` are the names `finish()` chose itself, to compare with
 * the prepared form; `null` where the lock isn't its to choose (the call's, the field's own,
 * or the engine's for a group).
 */
interface ChosenLock {
  readonly lock: FieldLockSpec | undefined;
  readonly own: readonly string[] | null;
}

/**
 * Why a prepared signing is stopped before the key signs: the form the engine holds is
 * incomplete, or takes another lock than the one prepared. Thrown from `afterPrepare`, which
 * cancels the signing, and caught in this module.
 */
class Stopped extends Error {
  constructor(readonly outcome: Incomplete | Changed) {
    super('finish() stopped a prepared signing');
  }
}

/** The fields in no group that hold a value, by name: what a signature in no group locks. */
const filledInNoGroup = (fields: readonly FormField[]): string[] =>
  fields
    .filter(
      (each) =>
        each.groupId === null &&
        each.kind !== 'signature' &&
        fieldHoldsValue(fieldValueFactsOf(each)),
    )
    .map((each) => each.name);

const sameNames = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((name) => right.includes(name));

/** Whether a mark is drawn in one of the field's boxes, in a form read from the engine. */
const holdsMarkIn = (snapshot: FormSnapshot, field: FormField): boolean =>
  field.widgets.some((widget) =>
    snapshot.widgets.some(
      (row) =>
        row.hasMark &&
        row.ref.kind === 'objectNumber' &&
        row.ref.objectNumber === widget.objectNumber,
    ),
  );

export function createFinishing(
  ctx: SignatureContext,
  { store, siblings, authority }: Pick<SignatureServices, 'store' | 'siblings' | 'authority'>,
  { snapshot, findSignature, listOwnUnsigned, api: reads }: SignatureReads,
  { mirror }: Pick<SignaturesMirror, 'mirror'>,
  {
    seal,
    writeTyping,
    assertMaySign,
    cancelled,
  }: Pick<SignatureSigning, 'seal' | 'writeTyping' | 'assertMaySign' | 'cancelled'>,
) {
  const { withBusy } = store;
  const { form } = siblings;
  const { resolveKey } = authority;
  const settings = ctx.settings();

  /** Whether a `finish()` of this session is between its checks and its seal. */
  let finishing = false;

  /**
   * The field to sign, with its name: the one named, or the first that is the session's to
   * sign and unsigned.
   */
  const pick = (named: FormFieldRef | undefined): { field: FormFieldRef; name: string } => {
    const address = named ?? listOwnUnsigned()[0];
    if (!address) {
      throw new PluginError('not-found', 'signature', 'no signature field is left for you to sign');
    }
    const signature = findSignature(address);
    if (!signature) {
      throw new PluginError('not-found', 'signature', 'no signature field at that address');
    }
    if (signature.signed) {
      throw new PluginError('conflict', 'signature', `'${signature.fieldName}' is signed`);
    }
    return { field: signature.field, name: signature.fieldName };
  };

  /**
   * What `finish()` resolves for a form with something missing or invalid; `null` for a
   * complete one. `own` is the signature field while it holds no mark: a field that isn't
   * required is no part of `missing`, and `finish()` signs no empty box. `refused` are the
   * fields whose typed text was refused: each is invalid, with no message of its own, since
   * the refusal was reported when the text was written (`onValidationRejected`).
   */
  const incompleteOf = (
    check: { readonly missing: readonly FormField[]; readonly invalid: Incomplete['invalid'] },
    own: FormField | null,
    refused: readonly FormField[],
  ): Incomplete | null => {
    const missing =
      own && !check.missing.some((other) => other.name === own.name)
        ? [...check.missing, own]
        : check.missing;
    const invalid = [
      ...refused
        .filter((typed) => !check.invalid.some((other) => other.field.name === typed.name))
        .map((typed) => ({ field: typed, message: null })),
      ...check.invalid,
    ];
    if (missing.length === 0 && invalid.length === 0) return null;
    return { status: 'incomplete', missing, invalid };
  };

  /**
   * The form as it shows, checked: for the first check, which keeps an incomplete form from
   * costing the person their key, and for typed text the form refused. It decides no seal.
   */
  const incompleteAsShown = async (
    field: FormFieldRef,
    signal: AbortSignal | undefined,
    refused: readonly FormField[],
  ): Promise<Incomplete | null> => {
    const check = await form.validateValues({ signal });
    const own = form.get(field);
    const unmarked = own && !form.getWidgets(field).some((widget) => widget.hasMark) ? own : null;
    return incompleteOf(check, unmarked, refused);
  };

  /**
   * The day of signing, as one change: the signature covers the revision that holds it. Fields
   * that hold today's date already are left, so a second call the same day writes nothing.
   */
  const writeSigningDate = async (signal: AbortSignal | undefined): Promise<void> => {
    const dated = await form.setSigningDate({ signal });
    const undated = dated.failed[0];
    if (!undated) return;
    throw new PluginError(undated.error.code, 'signature', undated.error.message, {
      details: { field: undated.ref },
    });
  };

  /**
   * The lock the signing asks for; none leaves it to the engine. The call's own comes first,
   * and `null` says `finish()` adds none. A field in a group is the engine's: it locks the
   * group. A field that carries a lock of its own keeps it: the engine refuses a signing that
   * asks for another. A field in no group locks the fields in no group that hold a value now
   * (`fieldHoldsValue`, the engine's own rule), the ones anyone fills in among them, which the
   * engine's default would have locked. Signature fields are left out: a locked one can't be
   * signed, and the next person still signs theirs. `filled` are those fields as a prepare of
   * this `finish()` last read them from the engine; before the first prepare, the form as it
   * shows says them.
   */
  const chooseLock = (
    field: FormFieldRef,
    asked: FieldLockSpec | null | undefined,
    filled: readonly string[] | null,
  ): ChosenLock => {
    if (asked !== undefined) return { lock: asked ?? undefined, own: null };
    const signed = form.get(field);
    if (!signed || signed.groupId !== null || findSignature(field)?.lock) {
      return { lock: undefined, own: null };
    }
    const own = filled ?? filledInNoGroup(form.getSnapshot()?.fields ?? []);
    return { lock: own.length > 0 ? { action: 'include', fields: [...own] } : undefined, own };
  };

  /**
   * The last check, with the signing prepared: of the form as the engine holds it, read from
   * the engine now. Resolves why the signing must stop, or `null` when the key may sign.
   */
  const stopOf = async (
    name: string,
    chosen: ChosenLock,
    signal: AbortSignal | undefined,
  ): Promise<Incomplete | Changed | null> => {
    const confirmed = await form.validateConfirmed({ signal });
    const { fields } = confirmed.snapshot;
    const own = fields.find((each) => each.name === name);
    if (!own) throw new PluginError('not-found', 'signature', `'${name}' is no longer a field`);
    const incomplete = incompleteOf(
      confirmed,
      holdsMarkIn(confirmed.snapshot, own) ? null : own,
      [],
    );
    if (incomplete) return incomplete;
    const filled = filledInNoGroup(fields);
    return chosen.own && !sameNames(chosen.own, filled) ? { status: 'changed', filled } : null;
  };

  /**
   * One prepared signing: the typed text written, the lock chosen, the engine's prepare, the
   * last check, and the seal. `changed` when the prepared form takes another lock than the
   * one chosen: nothing is signed, and the caller prepares again with that form's.
   */
  const sealChecked = async (
    field: FormFieldRef,
    name: string,
    key: SignerPort,
    { lock: asked, signal, ...about }: Omit<SignatureFinishOptions, 'field' | 'signingKey'>,
    filled: readonly string[] | null,
  ): Promise<SignatureFinishResult | Changed> => {
    // Typed text the form refuses is known before anything is prepared.
    const refused = await writeTyping();
    const mistyped = refused.length > 0 ? await incompleteAsShown(field, signal, refused) : null;
    if (mistyped) return mistyped;
    const chosen = chooseLock(field, asked, filled);
    try {
      const result = await seal(
        { field, ...about, signingKey: key, ...(chosen.lock ? { lock: chosen.lock } : {}) },
        { signal },
        {
          afterPrepare: async () => {
            const stop = await stopOf(name, chosen, signal);
            if (stop) throw new Stopped(stop);
          },
        },
      );
      return { status: 'signed', field, result };
    } catch (error) {
      if (error instanceof Stopped) return error.outcome;
      throw error;
    }
  };

  const finish = async (options: SignatureFinishOptions = {}): Promise<SignatureFinishResult> => {
    const { signingKey, timestampAuthority, signal, ...data } = options;
    const { field: named, ...facts } = snapshotInput(data, 'signature', 'signature.finish');
    const rest = { ...facts, timestampAuthority, signal };
    if (signal?.aborted) throw cancelled(signal);
    // The fields and the signatures are read before a field is picked from them.
    if (!snapshot()) await ctx.cancellable(signal, mirror.settled());
    if (!form.getSnapshot()) await form.refresh({ signal });

    const { field, name } = pick(named);
    assertMaySign({ field, certify: rest.certify }, 'signature.finish');
    if (finishing) {
      throw new PluginError('conflict', 'signature', 'another finish() is running');
    }
    const pending = reads.getPending();
    if (pending) {
      throw new PluginError(
        'conflict',
        'signature',
        `a signing is pending (${pending.signingId}); complete or cancel it first`,
      );
    }
    // The key itself is asked for once the form is complete; that there is one is known now.
    if (!signingKey && !settings.get().signingKey) {
      throw new PluginError(
        'invalid-input',
        'signature',
        'no key: set the `key` setting or pass one with the call',
      );
    }
    finishing = true;
    try {
      return await withBusy(async () => {
        // First, so the rules that read it are asked with the day that is sealed.
        await writeSigningDate(signal);
        const incomplete = await incompleteAsShown(field, signal, await writeTyping());
        if (incomplete) return incomplete;
        // The key may take its time: a function may ask the person for a PIN. The cryptography
        // loads here too, so the prepared signing doesn't wait for it.
        const key = await ctx.cancellable(signal, resolveKey(signingKey));
        await ctx.cancellable(signal, import('@embedpdf/core-signature'));
        // Again: the day may have turned while the key was asked for. The last check sees it.
        await writeSigningDate(signal);
        let filled: readonly string[] | null = null;
        for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
          const outcome = await sealChecked(field, name, key, rest, filled);
          if (outcome.status !== 'changed') return outcome;
          ({ filled } = outcome);
        }
        throw new PluginError(
          'conflict',
          'signature',
          'the form kept changing while it was being signed; nothing is signed',
        );
      });
    } finally {
      finishing = false;
    }
  };

  return { api: { finish: verb(finish) } satisfies Partial<SignatureCapability> };
}
