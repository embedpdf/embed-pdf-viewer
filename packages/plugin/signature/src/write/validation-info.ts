/**
 * Keeping a signature checkable with no network: the validation data the `revocation` setting
 * asks for, and the document timestamp after it. One routine serves two doors.
 * `addValidationInfo()` rejects when a signature can't be covered. The follow-up to a seal
 * never does: the signature is already in the document, so its result carries the failure.
 *
 * A seal and a document timestamp each make a new version of the document. Both doors end by
 * waiting for the reads of it (`whenVersionRead()` of `sync/signatures.ts`). A failed
 * read leaves the seal in place and the mirror in its error state.
 */
import { PluginError, toPluginError, type OperationOptions } from '@embedpdf/core';
import type { FormFieldRef, SignatureCompleteResult } from '@embedpdf/engine-core/runtime';

import type {
  SignatureCapability,
  SignatureFieldAddress,
  SignFieldResult,
  ValidationInfoAdded,
} from '../contract';
import { sameFieldRef } from '../model';
import type { SignatureReads } from '../read/signatures';
import type { SignatureContext, SignatureServices } from '../services';
import { verb } from '../services/errors';
import type { SignaturesMirror } from '../sync/signatures';
import type { SignatureValidation } from '../sync/validation';

export function createValidationInfo(
  ctx: SignatureContext,
  { store, authority }: Pick<SignatureServices, 'store' | 'authority'>,
  { findSignature }: Pick<SignatureReads, 'findSignature'>,
  { validateNow }: Pick<SignatureValidation, 'validateNow'>,
  { whenVersionRead, forSigning }: Pick<SignaturesMirror, 'whenVersionRead' | 'forSigning'>,
) {
  const settings = ctx.settings();
  const { withBusy } = store;
  const { timestampTrust } = authority;

  /** The settings both steps need, or the reason nothing can be added. */
  const requireSettings = () => {
    ctx.assertAllowed('doc.sign', 'signature.addValidationInfo');
    const { revocation, trust, documentTimestamp, timestampAuthority } = settings.get();
    if (!revocation || !trust) {
      throw new PluginError(
        'invalid-input',
        'signature',
        'adding validation data needs the `revocation` and `trust` settings',
      );
    }
    if (documentTimestamp && !timestampAuthority) {
      throw new PluginError(
        'invalid-input',
        'signature',
        'the `documentTimestamp` setting needs the `timestampAuthority` setting',
      );
    }
    return { revocation, trust, stampWith: documentTimestamp ? timestampAuthority : null };
  };

  /**
   * The two steps, in order: ask for the answers `fields` lack (every signature's without
   * `fields`) and store them, then timestamp the document when that is set and the answers
   * aren't covered by a timestamp. `stored` hears of the first step when it is done, so a
   * caller knows what is in the file when the second one fails.
   */
  const add = async (
    fields: readonly FormFieldRef[] | undefined,
    signal: AbortSignal | undefined,
    stored?: (added: ValidationInfoAdded) => void,
  ): Promise<ValidationInfoAdded> => {
    const { revocation, trust, stampWith } = requireSettings();
    // The cryptography loads the first time it is needed.
    const core = await ctx.cancellable(signal, import('@embedpdf/core-signature'));
    const { added, verdicts } = await ctx.cancellable(
      signal,
      core.addValidationInfo(ctx.doc, { trust, revocation, ...(fields ? { fields } : {}) }),
    );
    stored?.({ added, documentTimestamp: null });
    if (!stampWith) return { added, documentTimestamp: null };

    // The signatures the answers are for: each one named, or every one that isn't itself a
    // document timestamp.
    const covered = verdicts.filter(({ signature }) =>
      fields
        ? fields.some((field) =>
            field.kind === 'fqn'
              ? signature.fieldName === field.name
              : sameFieldRef(signature.field, field),
          )
        : signature.kind === 'signature',
    );
    // New answers have no timestamp over them yet, and neither has a signature that never had
    // one. Otherwise the last timestamp still covers everything, and another proves no more.
    const uncovered =
      added.certificates + added.ocspResponses + added.crls > 0 ||
      covered.some((verdict) => verdict.longTerm.documentTimestampedAt === null);
    if (!uncovered) return { added, documentTimestamp: null };
    // Stop waiting for the authority on cancellation. Once complete starts, only
    // the engine can say whether the timestamp was installed.
    const result = await core.sign(forSigning(signal), {
      kind: 'timestamp',
      key: {
        kind: 'cms',
        hash: stampWith.hash,
        maxCmsBytes: stampWith.maxCmsBytes,
        sign: (input) => ctx.cancellable(signal, stampWith.sign(input)),
      },
      timestampTrust: timestampTrust(),
      afterPrepare: () => {
        if (signal?.aborted)
          throw new PluginError('operation-cancelled', 'signature', 'timestamp cancelled', {
            cause: signal.reason,
          });
      },
    });
    return { added, documentTimestamp: result.signature.field };
  };

  const addValidationInfo = async (
    field?: SignatureFieldAddress,
    options?: OperationOptions,
  ): Promise<ValidationInfoAdded> => {
    let fields: FormFieldRef[] | undefined;
    if (field) {
      const signature = findSignature(field);
      if (!signature?.signed) {
        throw new PluginError('not-found', 'signature', 'no signed field at that address');
      }
      fields = [signature.field];
    }
    return withBusy(async () => {
      try {
        const added = await add(fields, options?.signal);
        // A document timestamp is a signing too: its field is listed once the version is read.
        await whenVersionRead(options?.signal);
        return added;
      } finally {
        // Whatever was stored changes what the verdicts say: read them again at once.
        if (ctx.isOpen()) validateNow();
      }
    });
  };

  /**
   * The validation data for the signature just made, when the settings ask for it and the
   * session may add it. It never rejects.
   */
  const withValidationInfo = async (
    result: SignatureCompleteResult,
    signal: AbortSignal | undefined,
  ): Promise<SignFieldResult> => {
    if (!ctx.isOpen() || !settings.get().revocation || !ctx.allows('doc.sign')) {
      return { ...result, validationInfo: null, validationInfoError: null };
    }
    let validationInfo: ValidationInfoAdded | null = null;
    try {
      validationInfo = await add([result.signature.field], signal, (stored) => {
        validationInfo = stored;
      });
      return { ...result, validationInfo, validationInfoError: null };
    } catch (error) {
      return { ...result, validationInfo, validationInfoError: toPluginError('signature', error) };
    } finally {
      if (ctx.isOpen()) validateNow();
    }
  };

  /**
   * What follows a seal: its validation data, then the read of the version the seal made, and
   * of the one a document timestamp made after it. It never rejects.
   */
  const afterSeal = async (
    result: SignatureCompleteResult,
    signal: AbortSignal | undefined,
  ): Promise<SignFieldResult> => {
    const sealed = await withValidationInfo(result, signal);
    await whenVersionRead(signal);
    return sealed;
  };

  return {
    afterSeal,
    api: {
      addValidationInfo: verb(addValidationInfo),
    } satisfies Partial<SignatureCapability>,
  };
}
export type SignatureValidationInfo = ReturnType<typeof createValidationInfo>;
