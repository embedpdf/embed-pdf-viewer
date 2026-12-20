/**
 * The mode and the key, read from the settings where they're used, so a change
 * applies at once; and who may sign or fill in which field, by the field's
 * group and by the lock an earlier signature put on it (`ctx.allowsField`,
 * given the whole field), as the engine checks it.
 */
import { PluginError } from '@embedpdf/core';
import type { CmsSigner, SignerPort, TrustPort } from '@embedpdf/core-signature';
import type { FormFieldRef } from '@embedpdf/engine-core/runtime';

import type { SigningKey, SignatureMode } from '../contract';
import type { SignatureContext } from './context';
import type { SignatureSiblings } from './siblings';

export function createAuthority(ctx: SignatureContext, { form }: Pick<SignatureSiblings, 'form'>) {
  const settings = ctx.settings();
  const mode = (): SignatureMode => {
    const { mode: chosen, signingKey } = settings.get();
    return chosen ?? (signingKey ? 'sign' : 'visual');
  };
  const resolveKey = async (override?: SigningKey): Promise<SignerPort> => {
    const key = override ?? settings.get().signingKey;
    if (!key) {
      throw new PluginError(
        'invalid-input',
        'signature',
        'no key: set the `key` setting or pass one with the call',
      );
    }
    return typeof key === 'function' ? key() : key;
  };
  /** The timestamp authority of one sealing: the call's, else the setting's; `null` for none. */
  const resolveTimestampAuthority = (override?: CmsSigner | null): CmsSigner | null =>
    override === undefined ? settings.get().timestampAuthority : override;
  /**
   * Who may timestamp what this plugin seals: the `timestampTrust` setting, else `trust`, when
   * there is one. An app that says who it trusts never seals a timestamp from someone else.
   */
  const timestampTrust = (): TrustPort | undefined => {
    const { timestampTrust: own, trust } = settings.get();
    return own ?? trust ?? undefined;
  };
  /**
   * Whether the session may `action` this field; `false` for a field the form doesn't have, and
   * for one a signed signature locked: the field is passed whole, so the engine finds the lock.
   */
  const allowsField = (action: 'fill' | 'sign', ref: FormFieldRef): boolean => {
    const field = form.get(ref);
    return field !== null && ctx.allowsField(action, field);
  };
  /** Refuse a write to this field the session may not make, before anything starts. */
  const assertAllowedField = (action: 'fill' | 'sign', ref: FormFieldRef, operation: string) => {
    const field = form.get(ref);
    // A field the form doesn't show yet is the engine's to answer (`not-found`).
    if (field) ctx.assertAllowedField(action, field, operation);
  };
  return {
    mode,
    resolveKey,
    resolveTimestampAuthority,
    timestampTrust,
    assertAllowedField,
    canSign: (field: FormFieldRef) => allowsField('sign', field),
    // A mark in a signature field is its signer's to place: what the engine asks for.
    canFill: (field: FormFieldRef) => allowsField('sign', field),
    canCertify: () => settings.get().allowCertify && ctx.allows('doc.sign.certify'),
    canReadRevision: () => ctx.allows('doc.download'),
    /** Whether validation data can be added: someone to ask, someone to trust, and `doc.sign`. */
    canAddValidationInfo: () => {
      const { revocation, trust } = settings.get();
      return revocation !== null && trust !== null && ctx.allows('doc.sign');
    },
  };
}
export type SignatureAuthority = ReturnType<typeof createAuthority>;
