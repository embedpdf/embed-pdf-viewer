/**
 * Signing as the last step. `finish()` seals one person's part with one signature: it picks
 * their signature field, checks their fields with the form plugin's `validateValues()` and that
 * the signature field holds a mark, asks for the key, checks again, writes the day of signing
 * into their `date-signed` fields, and signs through the one-shot sealing of `write/sign.ts`,
 * which keeps the mark the field shows. The signature covers the revision the date was written
 * into, and its lock makes the person's fields final.
 *
 * Whatever can refuse does so before anything is checked or written. The key is asked for
 * only once the form is complete, since a key may ask the person for something, and the form
 * is checked again after it, since they may have changed it meanwhile: a form that is no
 * longer complete resolves `incomplete`, and a key that isn't handed over rejects, with
 * nothing written either way. Once the date is written, a signing that fails leaves it: it
 * is today's date, and the next `finish()` writes it again.
 *
 * What the signature locks is the engine's to say for a field in a group (its group) and the
 * field's own for one that carries a `/Lock`. For a field in no group `finish()` says it: the
 * fields in no group that hold a value, so what the person signed stays as they signed it
 * and what is still empty stays open for whoever comes next.
 */
import { PluginError } from '@embedpdf/core';
import {
  fieldHoldsValue,
  fieldValueFactsOf,
  type FieldLockSpec,
  type FormField,
  type FormFieldRef,
} from '@embedpdf/engine-core/runtime';

import type {
  SignatureCapability,
  SignatureFinishOptions,
  SignatureFinishResult,
} from '../contract';
import { sameFieldRef } from '../model';
import type { SignatureReads } from '../read/signatures';
import type { SignatureContext, SignatureServices } from '../services';
import { verb } from '../services/errors';
import type { SignaturesMirror } from '../sync/signatures';
import type { SignatureSigning } from './sign';

export function createFinishing(
  ctx: SignatureContext,
  { store, siblings, authority }: Pick<SignatureServices, 'store' | 'siblings' | 'authority'>,
  { snapshot, findSignature, listOwnUnsigned, api: reads }: SignatureReads,
  { mirror }: Pick<SignaturesMirror, 'mirror'>,
  {
    seal,
    assertMaySign,
    cancelled,
  }: Pick<SignatureSigning, 'seal' | 'assertMaySign' | 'cancelled'>,
) {
  const { withBusy } = store;
  const { form } = siblings;
  const { resolveKey } = authority;
  const settings = ctx.settings();

  /** Whether a `finish()` of this session is between its checks and its seal. */
  let finishing = false;

  /** The field to sign: the one named, or the first that is the session's to sign and unsigned. */
  const pick = (named: FormFieldRef | undefined): FormFieldRef => {
    if (!named) {
      const [first] = listOwnUnsigned();
      if (first) return first;
      throw new PluginError('not-found', 'signature', 'no signature field is left for you to sign');
    }
    const signature = findSignature(named);
    if (!signature) {
      throw new PluginError('not-found', 'signature', 'no signature field at that address');
    }
    if (signature.signed) {
      throw new PluginError('conflict', 'signature', `'${signature.fieldName}' is signed`);
    }
    return signature.field;
  };

  /** Whether a mark is drawn in one of the field's boxes: what the signature will show. */
  const holdsMark = (field: FormFieldRef): boolean =>
    form.getWidgets(field).some((widget) => widget.hasMark);

  /**
   * What the form still asks for, with the signature field itself while it holds no mark: a
   * field that isn't required is no part of `missing`, and `finish()` signs no empty box.
   */
  const missingWith = (
    missing: readonly FormField[],
    field: FormFieldRef,
  ): readonly FormField[] => {
    if (holdsMark(field)) return missing;
    const own = form.get(field);
    if (!own || missing.some((other) => sameFieldRef(other.ref, own.ref))) return missing;
    return [...missing, own];
  };

  /** What is still missing or invalid, as `finish()` resolves it; `null` for a complete form. */
  const incompleteOf = async (
    field: FormFieldRef,
    signal: AbortSignal | undefined,
  ): Promise<Extract<SignatureFinishResult, { status: 'incomplete' }> | null> => {
    const check = await form.validateValues({ signal });
    const missing = missingWith(check.missing, field);
    if (missing.length === 0 && check.invalid.length === 0) return null;
    return { status: 'incomplete', missing, invalid: check.invalid };
  };

  /**
   * The lock the signing asks for; none leaves it to the engine. The call's own comes first,
   * and `null` says `finish()` adds none. A field in a group is the engine's: it locks the
   * group. A field that carries a lock of its own keeps it: the engine refuses a signing that
   * asks for another. A field in no group locks the fields in no group that hold a value now
   * (`fieldHoldsValue`, the engine's own rule), the ones anyone fills in among them, which the
   * engine's default would have locked. Signature fields are left out: a locked one can't be
   * signed, and the next person still signs theirs.
   */
  const lockFor = (
    field: FormFieldRef,
    asked: FieldLockSpec | null | undefined,
  ): FieldLockSpec | undefined => {
    if (asked !== undefined) return asked ?? undefined;
    const own = form.get(field);
    if (!own || own.groupId !== null || findSignature(field)?.lock) return undefined;
    const fields = (form.getSnapshot()?.fields ?? [])
      .filter(
        (each) =>
          each.groupId === null &&
          each.kind !== 'signature' &&
          fieldHoldsValue(fieldValueFactsOf(each)),
      )
      .map((each) => each.name);
    return fields.length > 0 ? { action: 'include', fields } : undefined;
  };

  const finish = async (options: SignatureFinishOptions = {}): Promise<SignatureFinishResult> => {
    const { field: named, signal, signingKey, lock: asked, ...about } = options;
    if (signal?.aborted) throw cancelled(signal);
    // The fields and the signatures are read before a field is picked from them.
    if (!snapshot()) await ctx.cancellable(signal, mirror.settled());
    if (!form.getSnapshot()) await form.refresh({ signal });

    const field = pick(named);
    assertMaySign({ field, certify: about.certify }, 'signature.finish');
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
        const incomplete = await incompleteOf(field, signal);
        if (incomplete) return incomplete;
        // The key may take its time: a function may ask the person for a PIN. The cryptography
        // loads here too, so nothing but the date stands between the last check and the seal.
        const key = await ctx.cancellable(signal, resolveKey(signingKey));
        await ctx.cancellable(signal, import('@embedpdf/core-signature'));
        // The form may have changed while the key was asked for: what is signed is checked.
        const changed = await incompleteOf(field, signal);
        if (changed) return changed;
        // The day of signing, as one change: the signature covers the revision that holds it.
        const dated = await form.setSigningDate({ signal });
        const refused = dated.failed[0];
        if (refused) {
          throw new PluginError(refused.error.code, 'signature', refused.error.message, {
            details: { field: refused.ref },
          });
        }
        const lock = lockFor(field, asked);
        const result = await seal(
          { field, ...about, signingKey: key, ...(lock ? { lock } : {}) },
          { signal },
        );
        return { status: 'signed', field, result };
      });
    } finally {
      finishing = false;
    }
  };

  return { api: { finish: verb(finish) } satisfies Partial<SignatureCapability> };
}
