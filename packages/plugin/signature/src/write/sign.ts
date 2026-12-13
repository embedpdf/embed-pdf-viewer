/**
 * The act of sealing. One-shot: `sign` (prepare, the key, complete,
 * through `@embedpdf/core-signature`). Two-phase: `prepareSignature` parks
 * the signing and hands out the digest; `completeSignature` seals it with a
 * detached CMS; `cancelPending` cancels. The parked signing, the sealed
 * field's facts and `onSigned` come from the confirmed events the engine
 * publishes for each step (`sync/signatures.ts`), for every session alike.
 * A seal is followed by its validation data when the settings ask for it
 * (`write/validation-info.ts`).
 *
 * A signing seals what the person sees. Text typed into a box and not left yet is no part of
 * the document until it is written, so `sign()` and `prepareSignature()` write it right before
 * the engine prepares the signing, as a download writes it before it reads the file, with
 * every change still held back. Typed text the form's own rules refuse rejects the signing:
 * the person meant another value than the one the field kept. The form plugin keeps such an
 * edit, and tells every signing of it, until its person has dealt with it.
 *
 * A signing that is cancelled writes nothing from then on and doesn't use the key: the caller's
 * signal is asked while the key is waited for, before the typed text is written, once the
 * engine has prepared the signing, and right before the seal.
 */
import { PluginError, snapshotInput, type OperationOptions } from '@embedpdf/core';
import type { CmsSigner } from '@embedpdf/core-signature';
import type {
  DocumentHandle,
  FormField,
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
  {
    store,
    authority,
    marks,
    siblings,
  }: Pick<SignatureServices, 'store' | 'authority' | 'marks' | 'siblings'>,
  { api: reads }: Pick<SignatureReads, 'api'>,
  target: { clearIfTarget(field: FormFieldRef): void },
  signatures: Pick<SignaturesMirror, 'disown'>,
  { afterSeal }: Pick<SignatureValidationInfo, 'afterSeal'>,
) {
  const { withBusy, requireSignatures } = store;
  const { resolveKey, resolveTimestampAuthority, timestampTrust, assertAllowedField } = authority;
  const { bytesOf, markBytes } = marks;
  const { form } = siblings;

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
   * Write what the person is still typing, and send every change that is held back. Resolves
   * the fields whose typed text the form's own rules refused, which kept the value they had:
   * text refused now, and text refused when its box was left and not dealt with since.
   */
  const writeTyping = async (): Promise<readonly FormField[]> => {
    ctx.changes.sendHolds();
    const written = await form.commitDraftTexts();
    return written.filter((write) => write.status === 'rejected').map((write) => write.field);
  };

  /**
   * `writeTyping()` for a signing that has no way to say the form is incomplete: typed text
   * the form refuses rejects it, before anything is prepared.
   */
  const requireTypingWritten = async (): Promise<void> => {
    const refused = await writeTyping();
    if (refused.length === 0) return;
    const names = refused.map((field) => `'${field.name}'`).join(', ');
    throw new PluginError(
      'invalid-input',
      'signature',
      `the form refuses what is typed in ${names}; nothing is signed`,
      { details: { fields: refused.map((field) => field.ref) } },
    );
  };

  /**
   * One-shot signing, without the busy bracket and the permission check: `sign()` and
   * `finish()` both seal through it, each after its own refusals. `beforePrepare` runs with
   * the key and the mark in hand, so nothing waits between it and the engine's prepare.
   * `afterPrepare` runs once the engine has prepared the signing and refuses every change,
   * before the key signs: what rejects there cancels the signing and comes out of `seal()` as
   * it is.
   *
   * The key may take its time (a function may ask the person for a PIN), and so may the mark's
   * bytes. A signal that fires meanwhile rejects at once; nothing is written after it, and the
   * key isn't used for a signing nobody waits for.
   */
  const seal = async (
    input: SignFieldInput,
    options?: OperationOptions,
    steps: { beforePrepare?: () => Promise<void>; afterPrepare?: () => Promise<void> } = {},
  ): Promise<SignFieldResult> => {
    const signal = options?.signal;
    const doc = sealUnlessCancelled(signal);
    // The cryptography loads the first time someone signs.
    const { certificateCommonName, sign: signDocument } = await ctx.cancellable(
      signal,
      import('@embedpdf/core-signature'),
    );
    const key = await ctx.cancellable(signal, resolveKey(input.signingKey));
    // The certificate's subject is the default /Name; the caller's facts win.
    const subject =
      key.kind === 'raw' && key.certificateChain[0]
        ? certificateCommonName(key.certificateChain[0])
        : null;
    const signer = { ...(subject ? { name: subject } : {}), ...input.signer };
    // The appearance is the mark: the engine draws it into the widget. With none, the engine
    // draws nothing, and the widget keeps the appearance it has.
    const appearance = await ctx.cancellable(signal, appearanceOf(input));
    const timestampAuthority = resolveTimestampAuthority(input.timestampAuthority);
    await steps.beforePrepare?.();
    // With a signal, a look at it once the engine has prepared: a signing cancelled while it
    // was prepared is given up there, before the key signs.
    const afterPrepare =
      signal || steps.afterPrepare
        ? async (): Promise<void> => {
            if (signal?.aborted) throw cancelled(signal);
            await steps.afterPrepare?.();
          }
        : null;
    const result = await signDocument(doc, {
      field: input.field,
      key,
      signer,
      certify: input.certify,
      lock: input.lock,
      ...(appearance ? { appearance } : {}),
      // Left out, `sign()` of core-signature works it out from the key and the authority.
      ...(input.contentsSizeBytes !== undefined
        ? { contentsSizeBytes: input.contentsSizeBytes }
        : {}),
      ...(timestampAuthority ? { timestampAuthority, timestampTrust: timestampTrust() } : {}),
      ...(afterPrepare ? { afterPrepare } : {}),
    });
    target.clearIfTarget(input.field);
    return afterSeal(result, signal);
  };

  const sign = async (
    input: SignFieldInput,
    options?: OperationOptions,
  ): Promise<SignFieldResult> => {
    const { signingKey, timestampAuthority, ...data } = input;
    input = {
      ...snapshotInput(data, 'signature', 'signature.sign'),
      signingKey,
      timestampAuthority,
    };
    assertMaySign(input, 'signature.sign');
    if (options?.signal?.aborted) throw cancelled(options.signal);
    return withBusy(() => seal(input, options, { beforePrepare: requireTypingWritten }));
  };

  const prepareSignature = async (
    input: PrepareSignatureInput,
    options?: OperationOptions,
  ): Promise<SignaturePrepared> => {
    const { timestampAuthority: authorityPort, ...data } = input;
    input = {
      ...snapshotInput(data, 'signature', 'signature.prepareSignature'),
      timestampAuthority: authorityPort,
    };
    assertMaySign(input, 'signature.prepareSignature');
    const signal = options?.signal;
    if (signal?.aborted) throw cancelled(signal);
    return withBusy(async () => {
      const signatures = requireSignatures();
      // The mark's bytes may take their time: cancelled meanwhile, nothing is written.
      const appearance = await ctx.cancellable(signal, appearanceOf(input));
      const timestampAuthority = resolveTimestampAuthority(input.timestampAuthority);
      // The token has to fit the room reserved now: the completion can't make more.
      const contentsSizeBytes =
        input.contentsSizeBytes ?? (timestampAuthority ? TIMESTAMPED_CONTENTS_SIZE : undefined);
      await requireTypingWritten();
      const pending = signatures.prepare({
        field: input.field,
        signer: input.signer,
        certify: input.certify,
        lock: input.lock,
        subFilter: input.subFilter,
        digest: input.digest,
        ...(appearance ? { appearance } : {}),
        ...(contentsSizeBytes !== undefined ? { contentsSizeBytes } : {}),
      });
      const result = await ctx.cancellable(signal, pending);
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
    writeTyping,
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
