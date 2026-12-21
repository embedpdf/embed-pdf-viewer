/**
 * The signatures page's State table as code: what `useSignatureState()`
 * returns, and the same fields in every other framework.
 */
import { defineState, type ResourceStatus } from '@embedpdf/core';
import type { DocumentProtection, FormFieldRef } from '@embedpdf/engine-core/runtime';

import {
  SignatureToken,
  type DocumentVerdict,
  type SignatureInfo,
  type SignaturePending,
} from './contract';

/** The signed fields, what they allow, the target, a signing in progress, and whether they're read. */
export interface SignatureState {
  /** The signed fields, in document order, each with its verdict once checked. */
  readonly signatures: readonly SignatureInfo[];
  /** The whole document's verdict from the last check, or `null` before it and when nothing is signed. */
  readonly documentVerdict: DocumentVerdict | null;
  /** What the document's signatures allow, or `null` before they're read. */
  readonly protection: DocumentProtection | null;
  /** The field the next picked mark goes to, or `null`. */
  readonly target: FormFieldRef | null;
  /** Whether a signing or a fill is running. */
  readonly busy: boolean;
  /** Whether a document or trust change is awaiting current verdicts. Hide previous results. */
  readonly verdictsPending: boolean;
  /** Whether validation failed with no current verdicts. Call `validate()` to retry. */
  readonly validationFailed: boolean;
  /** A signature prepared in two steps and not completed, or `null`. */
  readonly pending: SignaturePending | null;
  /** Whether the signatures are read. */
  readonly status: ResourceStatus;
}

const NO_SIGNATURES: readonly SignatureInfo[] = Object.freeze([]);

export const signatureState = defineState(SignatureToken, {
  read: (signature): SignatureState => ({
    signatures: signature.listSignatures(),
    documentVerdict: signature.getDocumentVerdict(),
    protection: signature.getProtection(),
    target: signature.getTarget(),
    busy: signature.isBusy(),
    verdictsPending: signature.hasPendingVerdicts(),
    validationFailed: signature.hasValidationFailed(),
    pending: signature.getPending(),
    status: signature.getStatus(),
  }),
  empty: {
    signatures: NO_SIGNATURES,
    documentVerdict: null,
    protection: null,
    target: null,
    busy: false,
    verdictsPending: false,
    validationFailed: false,
    pending: null,
    status: 'idle',
  },
});
