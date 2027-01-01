import type { Coordinates } from '../pageSpace/coordinates';
import type { DocCapability } from '../auth/scope/types';
import type {
  DocMdpPermission,
  DocumentFieldLock,
  DocumentProtection,
  FieldLockSpec,
  FieldSignatureLock,
  ModificationLevel,
  Signature,
} from './types';

/**
 * Bumped whenever the derivation below (or a judgement rule) changes meaning.
 * Rides every protection and every analysis. On the cloud it is a rule of the
 * `analysis` engine value, so raising it gives every cached analysis a new URL
 * and refuses no client. The current policy is calibrated on the 102 Acrobat
 * observations in `packages/engine/main/test/fixtures/signature-compat`:
 * each signature is judged on the net state of the document against the
 * revision it sealed; an object written again with the sealed value is not
 * a modification; an approval signature permits commenting; field
 * properties are judged per level; a lock binds only the signature that
 * declares it; a changed shared resource must be allowed by every use.
 *
 * Version 5 adds the Acrobat observations in `fixtures/signature-long-term`:
 * a certification that allows no changes allows no later revision, validation
 * data and document timestamps included; a document timestamp added after one
 * is still judged on its own; and a page's /Annots may move into an object of
 * its own when a signature field is added.
 *
 * Version 6 adds the Acrobat observations in `fixtures/signature-compat/v4/`:
 * a new appearance on a signature field that is not signed, with nothing else
 * on the field changed and all of the drawing new, keeps an earlier approval
 * signature (Acrobat: "not modified") and a certification that allows form
 * filling (Acrobat: "permitted by the Certifying party").
 *
 * Version 7 recognizes equivalent catalog and resource dictionaries and the
 * extension declaration accompanying a document timestamp. Version 8 checks
 * their original revision when a later update adds validation data.
 *
 * Version 9 adds the Acrobat observations in `fixtures/signature-later-changes`.
 * A lock covers the names of signature fields that are added later. An object a
 * comment points at is judged as part of the comment only when nothing else
 * uses it: a page is not its own comment's.
 *
 * Version 10 adds the Acrobat observations in `fixtures/signature-reused`,
 * `fixtures/signature-form-moved` and `fixtures/signature-field-list`:
 *
 * - A signature signs the fields that hold it in the revision it seals. A field
 *   that is given it later isn't signed by it, and the file was altered.
 * - A form that a revision keeps in another object is compared with the form it
 *   replaces. One that moves between the catalog and an object is refused.
 * - The form's field list is judged the same way whether it is inside the form
 *   or an object of its own: it may gain new signature fields, at its end. A
 *   form that points at another list is refused.
 * - An entry of a dictionary is compared under any name a file can give it.
 *
 * and those in `fixtures/signature-validation-data`: validation data, and the
 * document information, metadata, catalog and form entries that may change
 * with it, are no change of the document. A window with nothing else is
 * `unchanged`. A field's drawing that changes is one. An object written again
 * as it was changes no verdict: not that of a change beside it, and it hides
 * none. Only a certification that allows no changes refuses it, as Acrobat
 * does.
 *
 * The number moves once per release, not once per change. When it is already
 * above the last release tag's, a change keeps it and adds to that version's
 * note. See "Who raises one" in docs/conventions/api-evolution.md.
 */
export const SIGNATURE_POLICY_VERSION = 10;

/**
 * How a validator reads an approval signature. ISO 32000 defines permitted
 * changes only for certification signatures; Acrobat reads an approval
 * signature as "Form Fill-in, Signing and Commenting are allowed" (its own
 * permission text under every such signature) and keeps it valid through a
 * Square annotation added, deleted or recoloured afterwards (fixtures
 * `signature-compat/v3/88`, `/90` and `/91`: "Annotations Created/Deleted/
 * Modified", signature valid). pyHanko judges stricter (fill only); Acrobat
 * is the validator recipients use, so the baseline is `annotate`.
 */
export const APPROVAL_BASELINE: ModificationLevel = 'annotate';

const LEVEL_RANK: Record<ModificationLevel, number> = { none: 0, lta: 1, fill: 2, annotate: 3 };

/**
 * DocMDP `/P` → the modification level it permits. `lta` is named after what
 * ISO 32000-2 lets follow a `/P 1` certification: validation data and
 * document timestamps. Acrobat lets nothing follow one, so nothing is judged
 * permitted and nothing is written at that level.
 */
export function levelFromPermission(permission: DocMdpPermission): ModificationLevel {
  return permission === 1 ? 'lta' : permission === 2 ? 'fill' : 'annotate';
}

export function minLevel(a: ModificationLevel, b: ModificationLevel): ModificationLevel {
  return LEVEL_RANK[a] <= LEVEL_RANK[b] ? a : b;
}

/** Whether `level` (null = unsigned, everything allowed) permits changes of kind `needed`. */
export function levelAllows(level: ModificationLevel | null, needed: ModificationLevel): boolean {
  return level === null || LEVEL_RANK[level] >= LEVEL_RANK[needed];
}

/** Hierarchical name match: `group` covers `group.total`. */
export function lockNameCovers(lockedName: string, fieldName: string): boolean {
  return fieldName === lockedName || fieldName.startsWith(`${lockedName}.`);
}

export function lockCovers(spec: FieldLockSpec, fieldName: string): boolean {
  switch (spec.action) {
    case 'all':
      return true;
    case 'include':
      return spec.fields.some((name) => lockNameCovers(name, fieldName));
    case 'exclude':
      return !spec.fields.some((name) => lockNameCovers(name, fieldName));
  }
}

/**
 * Derive what the signatures already in a document mean for what comes
 * after. Pure and versioned (`SIGNATURE_POLICY_VERSION`); the same function
 * runs in the browser worker, on the native server, and in the conformance
 * suite.
 *
 *   enforced = min(certification P, every signed field's /Lock /P), or null
 *              when nothing was declared. What the engine refuses.
 *   judged   = enforced, or the approval baseline when signatures exist
 *              without a declaration, or null when nothing is signed. What
 *              the revision analysis judges later changes against. A
 *              declaration governs the judgement too: a P=3 certifier really
 *              did allow annotations.
 *   fieldLocks = every signed signature's FieldMDP and the /Lock of every
 *              signed field. Unsigned fields' /Lock entries describe a
 *              future signature and lock nothing yet.
 */
export function deriveProtection(signatures: ReadonlyArray<Signature>): DocumentProtection {
  let signed = false;
  let enforced: ModificationLevel | null = null;
  let certification: DocumentProtection['certification'] = null;
  const fieldLocks: DocumentFieldLock[] = [];

  for (const sig of signatures) {
    if (!sig.signed) continue;
    signed = true;
    if (sig.catalogCertification && sig.docMdp !== null && certification === null) {
      certification = { signatureIndex: sig.index, permission: sig.docMdp };
      enforced = minLevel(enforced ?? 'annotate', levelFromPermission(sig.docMdp));
    }
    if (sig.fieldMdp) {
      fieldLocks.push({ signatureIndex: sig.index, source: 'fieldmdp', spec: sig.fieldMdp });
    }
    if (sig.lock) {
      fieldLocks.push({ signatureIndex: sig.index, source: 'lock', spec: sig.lock });
      if (sig.lock.permission !== undefined) {
        enforced = minLevel(enforced ?? 'annotate', levelFromPermission(sig.lock.permission));
      }
    }
  }

  const judged = signed ? (enforced ?? APPROVAL_BASELINE) : null;
  return { enforced, judged, certification, fieldLocks, policyVersion: SIGNATURE_POLICY_VERSION };
}

/** The lock that freezes `fieldName`, if any. */
export function fieldLockFor(
  protection: DocumentProtection,
  fieldName: string,
): DocumentFieldLock | null {
  for (const lock of protection.fieldLocks) {
    if (lockCovers(lock.spec, fieldName)) return lock;
  }
  return null;
}

/**
 * The lock that refuses `action` on form field `fieldName`, or `null`: a
 * signed signature's lock that covers the field ({@link fieldLockFor}). A
 * signing is refused whatever the policy, as the runtime authors no
 * signature into a locked field. A fill is refused only where the engine
 * enforces the document's signatures (`enforced`: `signedDocumentPolicy:
 * 'protect'`), as every write then is.
 */
export function fieldLockRefusing(
  action: 'fill' | 'sign',
  fieldName: string,
  protection: DocumentProtection | null,
  enforced: boolean,
): DocumentFieldLock | null {
  if (protection === null || (action === 'fill' && !enforced)) return null;
  return fieldLockFor(protection, fieldName);
}

/** `lock` as a field reads it (`FormField.lockedBy`): which signature, and by what. */
export function fieldSignatureLockOf(lock: DocumentFieldLock | null): FieldSignatureLock | null {
  return lock === null ? null : { signatureIndex: lock.signatureIndex, source: lock.source };
}

/**
 * Every capability a protection can remove: the most it ever takes away.
 * A check of any other capability never needs the document's protection.
 */
export const PROTECTABLE_CAPABILITIES = [
  'doc.download.flattened',
  'doc.pages.modify',
  'doc.pages.assemble',
  'doc.redact',
  'doc.attachments.modify',
  'doc.outline.modify',
  'doc.forms.modify',
  'doc.forms.script',
  'doc.annotate.modify',
  'doc.annotate.import',
  'doc.forms.fill',
  'doc.forms.import',
  'doc.metadata.modify',
  'doc.sign',
] as const satisfies readonly DocCapability[];

export type ProtectableCapability = (typeof PROTECTABLE_CAPABILITIES)[number];

const PROTECTABLE: ReadonlySet<DocCapability> = new Set(PROTECTABLE_CAPABILITIES);

/** Whether a protection can ever remove `capability`. */
export function isProtectableCapability(
  capability: DocCapability,
): capability is ProtectableCapability {
  return PROTECTABLE.has(capability);
}

/**
 * The capabilities a protection removes from every caller, admin scope
 * included — document-derived authority, exactly like encryption bits.
 *
 * Only what was declared is refused: a refusal is a promise a signer made,
 * never a guess about a validator. A certification (or a lock with /P)
 * declares what may follow, and everything outside that — page edits,
 * redaction, field authoring, attachments, the outline, and below P=3 annotations, below
 * P=2 form fill — is refused. At P=1 that is everything that writes: the
 * metadata, and signing too, a document timestamp included, because Acrobat
 * reports such a certification as altered once any revision follows it. A plain
 * approval signature declares nothing:
 * the same edits stay possible and are then judged, the verdict saying the
 * signature no longer holds, exactly as Acrobat does. The one exception is a
 * rewrite: it does not invalidate signatures, it erases them, so any signed
 * document refuses it. Per-field locks are enforced by the form mutator.
 */
export function protectedCapabilities(protection: DocumentProtection | null): Set<DocCapability> {
  const out = new Set<DocCapability>();
  if (!protection || protection.judged === null) return out;
  out.add('doc.download.flattened');
  if (protection.enforced === null) return out; // nothing declared: judged, not refused
  out.add('doc.pages.modify');
  out.add('doc.pages.assemble');
  out.add('doc.redact');
  out.add('doc.attachments.modify');
  out.add('doc.outline.modify');
  out.add('doc.forms.modify');
  out.add('doc.forms.script');
  if (!levelAllows(protection.enforced, 'annotate')) {
    out.add('doc.annotate.modify');
    out.add('doc.annotate.import');
  }
  if (!levelAllows(protection.enforced, 'fill')) {
    out.add('doc.forms.fill');
    out.add('doc.forms.import');
    out.add('doc.metadata.modify');
    out.add('doc.sign');
  }
  return out;
}

/** Why `protection` refuses `capability`: the message of a `ProtectedDocument` refusal. */
export function describeProtection(
  capability: DocCapability,
  protection: DocumentProtection,
): string {
  const cause = protection.certification
    ? `certification signature ${protection.certification.signatureIndex} (permission ${protection.certification.permission})`
    : `an existing signature (declared level '${protection.enforced ?? 'none declared'}')`;
  return `the document is signed: ${cause} forbids '${capability}'`;
}
