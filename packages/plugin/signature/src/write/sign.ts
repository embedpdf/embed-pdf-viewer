/**
 * The act of sealing. One-shot: `sign` (prepare, the key, complete,
 * through `@embedpdf/core-signature`). Two-phase: `prepareSignature` parks
 * the signing and hands out the digest; `completeSignature` seals it with a
 * detached CMS; `cancelPending` cancels. The parked signing, the sealed
 * field's facts and `onSigned` come from the confirmed events the engine
 * publishes for each step (`sync/signatures.ts`), for every session alike.
 * A seal is followed by its validation data when the settings ask for it
 * (`write/validation-info.ts`).
 */
import { PluginError, type OperationOptions } from '@embedpdf/core';
import type { CmsSigner } from '@embedpdf/core-signature';
import type {
  DocumentHandle,
  FormFieldRef,
  SignaturePrepared,
} from '@embedpdf/engine-core/runtime';

import type {
  PrepareSignatureInput,
  SignatureCapability,
  SignFieldInput,
  SignFieldResult,
} from '../contract';
import type { SignatureReads } from '../read/signatures';
import type { SignatureContext, SignatureServices } from '../services';
import { verb } from '../services/errors';
import type { SignaturesMirror } from '../sync/signatures';
import type { SignatureValidationInfo } from './validation-info';

export function createSigning(
  ctx: SignatureContext,
  { store, authority, marks }: Pick<SignatureServices, 'store' | 'authority' | 'marks'>,
  { api: reads }: Pick<SignatureReads, 'api'>,
  target: { clearIfTarget(field: FormFieldRef): void },
  signatures: Pick<SignaturesMirror, 'disown'>,
  { afterSeal }: Pick<SignatureValidationInfo, 'afterSeal'>,
) {
  const { withBusy, requireSignatures } = store;
  const { resolveKey, resolveTimestampAuthority, timestampTrust, assertAllowedField } = authority;
  const { bytesOf, markBytes } = marks;

  /**
   * Two-phase signings this session prepared: what each one must complete against, and the
   * timestamp authority it was prepared with room for.
   */
  const prepared = new Map<
    string,
    { prepared: SignaturePrepared; timestampAuthority: CmsSigner | null }
  >();

  /** The room a signature needs when it will carry a timestamp token. */
  const TIMESTAMPED_CONTENTS_SIZE = 16384;

  const cancelled = (signal: AbortSignal): PluginError =>
    new PluginError('operation-cancelled', 'signature', 'signing cancelled', {
      cause: signal.reason,
    });

  /**
   * The document as one-shot signing sees it, with the caller's signal checked
   * right before the seal: a signal that fired by then leaves nothing signed
   * (the signing gives the prepared candidate up), and after it the seal is
   * done.
   */
  const sealUnlessCancelled = (signal: AbortSignal | undefined): DocumentHandle => {
    const signatures = requireSignatures();
    if (!signal) return ctx.doc;
    return {
      signatures: {
        prepare: (input: Parameters<typeof signatures.prepare>[0]) => signatures.prepare(input),
        cancel: (signingId: string) => signatures.cancel(signingId),
        complete: (input: Parameters<typeof signatures.complete>[0]) => {
          if (signal.aborted) return Promise.reject(cancelled(signal));
          return signatures.complete(input);
        },
      },
    } as unknown as DocumentHandle;
  };

  /**
   * Refused before anything starts: signing the field (`doc.sign`, or
   * `fields:sign` for its group), and `doc.sign.certify` for a certification.
   */
  const assertMaySign = (
    input: { field: FormFieldRef; certify?: unknown },
    operation: string,
  ): void => {
    assertAllowedField('sign', input.field, operation);
    if (input.certify) ctx.assertAllowed('doc.sign.certify', operation);
  };

  const appearanceOf = async (input: {
    mark?: SignFieldInput['mark'];
    appearance?: SignFieldInput['appearance'];
  }) => {
    if (input.appearance) return bytesOf(input.appearance);
    if (input.mark) return markBytes(input.mark);
    return null;
  };

  /**
   * One-shot signing, without the busy bracket and the permission check: `sign()` and
   * `finish()` both seal through it, each after its own refusals. `afterPrepare` runs once the
   * engine has prepared the signing and refuses every change, before the key signs: what
   * rejects there cancels the signing and comes out of `seal()` as it is.
   */
  const seal = async (
    input: SignFieldInput,
    options?: OperationOptions,
    steps: { afterPrepare?: () => Promise<void> } = {},
  ): Promise<SignFieldResult> => {
    const doc = sealUnlessCancelled(options?.signal);
    // The cryptography loads the first time someone signs.
    const { certificateCommonName, sign: signDocument } = await import('@embedpdf/core-signature');
    const key = await resolveKey(input.signingKey);
    // The certificate's subject is the default /Name; the caller's facts win.
    const subject =
      key.kind === 'raw' && key.certificateChain[0]
        ? certificateCommonName(key.certificateChain[0])
        : null;
    const signer = { ...(subject ? { name: subject } : {}), ...input.signer };
    // The appearance is the mark: the engine draws it into the widget. With none, the engine
    // draws nothing, and the widget keeps the appearance it has.
    const appearance = await appearanceOf(input);
    const timestampAuthority = resolveTimestampAuthority(input.timestampAuthority);
    const result = await signDocument(doc, {
      field: input.field,
      key,
      signer,
      certify: input.certify,
      lock: input.lock,
      ...(appearance ? { appearance } : {}),
      ...(timestampAuthority ? { timestampAuthority, timestampTrust: timestampTrust() } : {}),
      ...(steps.afterPrepare ? { afterPrepare: steps.afterPrepare } : {}),
    });
    target.clearIfTarget(input.field);
    return afterSeal(result, options?.signal);
  };

  const sign = async (
    input: SignFieldInput,
    options?: OperationOptions,
  ): Promise<SignFieldResult> => {
    assertMaySign(input, 'signature.sign');
    if (options?.signal?.aborted) throw cancelled(options.signal);
    return withBusy(() => seal(input, options));
  };

  const prepareSignature = async (
    input: PrepareSignatureInput,
    options?: OperationOptions,
  ): Promise<SignaturePrepared> => {
    assertMaySign(input, 'signature.prepareSignature');
    return withBusy(async () => {
      const signatures = requireSignatures();
      const appearance = await appearanceOf(input);
      const timestampAuthority = resolveTimestampAuthority(input.timestampAuthority);
      const pending = signatures.prepare({
        field: input.field,
        signer: input.signer,
        certify: input.certify,
        lock: input.lock,
        subFilter: input.subFilter,
        digest: input.digest,
        ...(appearance ? { appearance } : {}),
        // The token has to fit the room reserved now: the completion can't make more.
        ...(timestampAuthority ? { contentsSizeBytes: TIMESTAMPED_CONTENTS_SIZE } : {}),
      });
      const result = await ctx.cancellable(options?.signal, pending);
      prepared.set(result.signingId, { prepared: result, timestampAuthority });
      return result;
    });
  };

  const completeSignature = async (
    signingId: string,
    cms: Uint8Array,
    options?: OperationOptions,
  ): Promise<SignFieldResult> => {
    // Its field was checked when it was prepared; the engine checks it again.
    if (options?.signal?.aborted) throw cancelled(options.signal);
    return withBusy(async () => {
      const signatures = requireSignatures();
      const parked = prepared.get(signingId);
      if (!parked) {
        throw new PluginError(
          'not-found',
          'signature',
          `no signing '${signingId}' was prepared in this session`,
        );
      }
      // The second half of the package's `sign()`: the CMS is checked against what was
      // prepared, timestamped, checked again, then completed. A failure leaves it parked.
      const { completeSignature: complete } = await import('@embedpdf/core-signature');
      const { timestampAuthority } = parked;
      const result = await complete({ signatures } as unknown as DocumentHandle, {
        prepared: parked.prepared,
        cms,
        ...(timestampAuthority ? { timestampAuthority, timestampTrust: timestampTrust() } : {}),
      });
      prepared.delete(signingId);
      target.clearIfTarget(result.signature.field);
      return afterSeal(result, options?.signal);
    });
  };

  const cancelPending = async (options?: OperationOptions): Promise<void> => {
    const pending = reads.getPending();
    if (!pending) return;
    assertAllowedField('sign', pending.field, 'signature.cancelPending');
    const { status } = await ctx.cancellable(
      options?.signal,
      requireSignatures().cancel(pending.signingId),
    );
    prepared.delete(pending.signingId);
    // A cancel or a completion clears the signing through its event; an
    // unknown signing has none.
    if (status === 'unknown') await signatures.disown(pending.signingId);
  };

  return {
    sign,
    seal,
    assertMaySign,
    cancelled,
    api: {
      sign: verb(sign),
      prepareSignature: verb(prepareSignature),
      completeSignature: verb(completeSignature),
      cancelPending: verb(cancelPending),
    } satisfies Partial<SignatureCapability>,
  };
}
export type SignatureSigning = ReturnType<typeof createSigning>;
