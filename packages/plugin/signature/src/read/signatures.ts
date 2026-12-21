/** Reads over the signature facts and the last validation. The lists are
 *  memoized per snapshot so they stay reference-stable for selectors. */
import { memo, type Mirror } from '@embedpdf/core';
import type { SignatureVerdict } from '@embedpdf/core-signature';
import type {
  AnnotationRef,
  FormFieldRef,
  FormWidget,
  Signature,
} from '@embedpdf/engine-core/runtime';

import type { SignatureCapability, SignatureFieldAddress, SignatureInfo } from '../contract';
import { sameFieldRef, type SignatureRecord } from '../model';
import type { SignatureContext, SignatureServices } from '../services';

const EMPTY_SIGNATURES: readonly SignatureInfo[] = [];
const EMPTY_FIELDS: readonly FormFieldRef[] = [];

/** The widget an address names, or null for a field ref. */
const widgetOf = (
  field: SignatureFieldAddress,
): Extract<AnnotationRef, { kind: 'objectNumber' }> | FormWidget | null => {
  if (!('kind' in field)) return field;
  // An annotation ref names its page; a field ref doesn't.
  if (field.kind === 'objectNumber' && 'page' in field) return field;
  return null;
};

const isFieldRef = (field: SignatureFieldAddress): field is FormFieldRef =>
  'kind' in field &&
  (field.kind === 'fqn' || (field.kind === 'objectNumber' && !('page' in field)));

export function createSignatureReads(
  ctx: SignatureContext,
  { authority, siblings }: Pick<SignatureServices, 'authority' | 'siblings'>,
  signatures: Mirror<SignatureRecord>,
) {
  const { form } = siblings;
  const snapshot = () => signatures.get().snapshot;

  const lists = memo(
    () => [snapshot(), ctx.state.get().verdicts],
    (current, verdicts) => {
      if (!current)
        return { all: EMPTY_SIGNATURES, signed: EMPTY_SIGNATURES, unsigned: EMPTY_FIELDS };
      const verdictOf = (signature: Signature): SignatureVerdict | null =>
        verdicts?.find((verdict) => verdict.signature.index === signature.index) ?? null;
      const all = current.signatures.map(
        (signature): SignatureInfo => ({ ...signature, verdict: verdictOf(signature) }),
      );
      return {
        all,
        signed: all.filter((signature) => signature.signed),
        unsigned: current.signatures
          .filter((signature) => !signature.signed)
          .map((signature) => signature.field),
      };
    },
  );

  /**
   * The signature fields that are the session's to sign and aren't signed, in document order:
   * what `finish()` picks from. Another signer's fields, and a field an earlier signature
   * locked, are left out (`canSign`).
   */
  const listOwnUnsigned = (): readonly FormFieldRef[] =>
    lists().unsigned.filter((field) => authority.canSign(field));

  const findSignature = (field: SignatureFieldAddress): Signature | null => {
    const current = snapshot();
    if (!current) return null;
    const widget = widgetOf(field);
    if (widget) {
      const byWidget = current.signatures.find(
        (signature) => signature.widget?.objectNumber === widget.objectNumber,
      );
      if (byWidget) return byWidget;
      const owner = form.getFieldForWidget(widget);
      return owner ? findSignature(owner.ref) : null;
    }
    if (!isFieldRef(field)) return null;
    return (
      current.signatures.find((signature) =>
        field.kind === 'fqn'
          ? signature.fieldName === field.name
          : sameFieldRef(signature.field, field),
      ) ?? null
    );
  };
  /** A field's facts with its verdict, the same object `listSignatures()` holds for a signed one. */
  const getSignature = (field: SignatureFieldAddress): SignatureInfo | null => {
    const signature = findSignature(field);
    if (!signature) return null;
    return lists().all.find((info) => info.index === signature.index) ?? null;
  };
  /** A field's verdict among `verdicts`, or null. */
  const findVerdict = (
    field: SignatureFieldAddress,
    verdicts: readonly SignatureVerdict[] | null,
  ): SignatureVerdict | null => {
    const signature = findSignature(field);
    if (!signature) return null;
    return verdicts?.find((verdict) => verdict.signature.index === signature.index) ?? null;
  };
  /** A field's verdict in the last validation. */
  const getVerdict = (field: SignatureFieldAddress): SignatureVerdict | null =>
    findVerdict(field, ctx.state.get().verdicts);

  return {
    snapshot,
    findSignature,
    listOwnUnsigned,
    findVerdict,
    api: {
      getSnapshot: snapshot,
      getStatus: signatures.getStatus,
      listSignatures: () => lists().signed,
      listUnsignedFields: () => lists().unsigned,
      getSignature,
      listVerdicts: () => ctx.state.get().verdicts,
      getDocumentVerdict: () => ctx.state.get().documentVerdict,
      hasPendingVerdicts: () => ctx.state.get().verdictsPending,
      hasValidationFailed: () => ctx.state.get().validationFailed,
      getVerdict,
      getProtection: () => snapshot()?.protection ?? null,
      getPending: () => signatures.get().pending,
      isBusy: () => ctx.state.get().busy,
      getMode: authority.mode,
      getTarget: () => ctx.state.get().target,
      canFinish: () => listOwnUnsigned().length > 0,
    } satisfies Partial<SignatureCapability>,
  };
}
export type SignatureReads = ReturnType<typeof createSignatureReads>;
