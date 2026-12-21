/**
 * The signature plugin's state, in two kinds. Session state (the last
 * validation, the sign-here target, the busy flag) changes only through the
 * pure transitions below. The signature facts (the snapshot and the parked
 * two-phase signing) are engine data: a mirror folds them from confirmed
 * document events with {@link foldSignatureEvent}.
 */
import { reload, type MirrorReload } from '@embedpdf/core';
import type { DocumentVerdict, SignatureVerdict } from '@embedpdf/core-signature';
import type {
  DocumentEvent,
  FormFieldRef,
  SignatureCompleteResult,
  SignatureSnapshot,
} from '@embedpdf/engine-core/runtime';

import type { SignaturePending } from './contract';

export interface SignatureModel {
  /** The last validation; null until one ran. */
  readonly verdicts: readonly SignatureVerdict[] | null;
  /** The whole document's verdict from the last validation; null until one ran and when nothing is signed. */
  readonly documentVerdict: DocumentVerdict | null;
  /** A document or trust change still needs current verdicts, even if the first check failed. */
  readonly verdictsPending: boolean;
  /** A check failed before any verdicts for the current document and trust could be published. */
  readonly validationFailed: boolean;
  /** The field the user chose to sign next ("select the field, then pick a mark"). */
  readonly target: FormFieldRef | null;
  /** A sign or fill call is in flight. */
  readonly busy: boolean;
}

export const initialSignatureModel = (): SignatureModel => ({
  verdicts: null,
  documentVerdict: null,
  verdictsPending: false,
  validationFailed: false,
  target: null,
  busy: false,
});

export const sameFieldRef = (left: FormFieldRef, right: FormFieldRef): boolean =>
  left.kind === 'objectNumber' && right.kind === 'objectNumber'
    ? left.objectNumber === right.objectNumber
    : left.kind === 'fqn' && right.kind === 'fqn'
      ? left.name === right.name
      : false;

// ── transitions ──

/**
 * Publishing current verdicts, with the whole document's verdict made from them, clears any
 * pending or failed check.
 */
export function setVerdicts(
  state: SignatureModel,
  verdicts: readonly SignatureVerdict[] | null,
  documentVerdict: DocumentVerdict | null,
): SignatureModel {
  return state.verdicts === verdicts &&
    state.documentVerdict === documentVerdict &&
    !state.verdictsPending &&
    !state.validationFailed
    ? state
    : { ...state, verdicts, documentVerdict, verdictsPending: false, validationFailed: false };
}

/** A change invalidates the previous check, including a failure with no saved verdicts. */
export function markVerdictsPending(state: SignatureModel): SignatureModel {
  return state.verdictsPending && !state.validationFailed
    ? state
    : { ...state, verdictsPending: true, validationFailed: false };
}

/** Keep stale results hidden. A concurrent successful check takes precedence over a failure. */
export function markValidationFailed(state: SignatureModel): SignatureModel {
  return state.validationFailed || (state.verdicts !== null && !state.verdictsPending)
    ? state
    : { ...state, validationFailed: true };
}

/** Name the sign-here target; the same field (by ref) changes nothing. */
export function setTarget(state: SignatureModel, field: FormFieldRef | null): SignatureModel {
  const current = state.target;
  if (current === field || (current && field && sameFieldRef(current, field))) return state;
  return { ...state, target: field };
}

export function setBusy(state: SignatureModel, busy: boolean): SignatureModel {
  return state.busy === busy ? state : { ...state, busy };
}

// ── projections ──

/**
 * The verdicts that turned invalid because of unsaved edits: a save would
 * invalidate them (`invalidationPredicted`), and they were not already
 * invalid in the previous validation (a signature that held, or was never
 * judged).
 */
export function newlyInvalidated(
  previous: readonly SignatureVerdict[] | null,
  next: readonly SignatureVerdict[],
): SignatureVerdict[] {
  return next.filter((verdict) => {
    if (!verdict.invalidationPredicted) return false;
    const before = previous?.find((earlier) => earlier.signature.index === verdict.signature.index);
    return !before || before.summary !== 'invalid';
  });
}

// ── the signatures mirror ──

/** The mirrored signature facts: every signature field, and the parked signing. */
export interface SignatureRecord {
  /** Every signature field and its facts; null until the first load, or without engine support. */
  readonly snapshot: SignatureSnapshot | null;
  /** A signing candidate is parked (here or, on the cloud, elsewhere): the document is read-only. */
  readonly pending: SignaturePending | null;
}

export const emptySignatureRecord = (): SignatureRecord => ({ snapshot: null, pending: null });

export const hasSignedField = (snapshot: SignatureSnapshot | null): boolean =>
  snapshot?.signatures.some((signature) => signature.signed) ?? false;

type SignatureCompletedEvent = Extract<DocumentEvent, { type: 'signatures.completed' }>;

/** The result a `signatures.completed` event carries, without the event envelope. */
export const completeResultOf = (event: SignatureCompletedEvent): SignatureCompleteResult => ({
  status: event.status,
  signature: event.signature,
  version: event.version,
  previous: event.previous,
  protection: event.protection,
  meta: event.meta,
});

/**
 * A completed signing, applied to the snapshot: the sealed field's facts and
 * the protection now in force. The revisions change as well; the
 * `document.versioned` event that follows every completion reloads them.
 */
function withCompletedSignature(
  snapshot: SignatureSnapshot | null,
  event: SignatureCompletedEvent,
): SignatureSnapshot | null {
  if (!snapshot) return null;
  const sealed = event.signature;
  return {
    ...snapshot,
    signatures: snapshot.signatures.map((signature) =>
      sameFieldRef(signature.field, sealed.field) ? sealed : signature,
    ),
    protection: event.protection,
  };
}

/** Events that change which signature fields exist; the snapshot lists fields, so it is re-read. */
const FIELD_SET_EVENTS: ReadonlySet<DocumentEvent['type']> = new Set([
  'forms.created',
  'forms.deleted',
  'forms.widgetAdded',
  'forms.widgetRemoved',
  'forms.repaired',
]);

/** Apply one confirmed document event to the signature facts. Pure, the same for every origin. */
export function foldSignatureEvent(
  record: SignatureRecord,
  event: DocumentEvent,
): SignatureRecord | MirrorReload {
  switch (event.type) {
    case 'signatures.prepared':
      return { ...record, pending: { signingId: event.signingId, field: event.field } };
    case 'signatures.cancelled':
      return record.pending ? { ...record, pending: null } : record;
    case 'signatures.completed':
      return { snapshot: withCompletedSignature(record.snapshot, event), pending: null };
    default:
      return FIELD_SET_EVENTS.has(event.type) ? reload() : record;
  }
}
