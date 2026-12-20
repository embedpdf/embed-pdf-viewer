/**
 * The name rows of the signature inspector: whose certificate signed, and the name the file
 * states beside it. The certificate's name is called the signer's only when the signature is
 * valid: its certificate is trusted and was not withdrawn, and the document has no change the
 * signature forbids. In every other case it is the certificate holder's name and no more. The
 * name the file states is never checked, and is shown as what the file states.
 */
import type { SignatureInfo, SignatureVerdict } from '@embedpdf/react/signature';

/** One name row: what the name is, and the name. */
export interface SignatureNameRow {
  readonly kind: 'signed-by' | 'certificate-holder' | 'timestamp-authority' | 'stated-in-pdf';
  readonly name: string;
}

/** A name as it is compared: without the differences of case, spacing and composition. */
const comparable = (name: string): string =>
  name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The name rows of one signature, in the order they are shown.
 *
 * - A signature whose certificate has a name: that name first, as `signed-by` when the
 *   verdict's `summary` is `valid`, as `certificate-holder` in every other case: a signer who
 *   is not trusted or could not be checked, a document changed after signing, a certificate
 *   that was withdrawn. The name the file states follows as `stated-in-pdf`, when it differs.
 * - A signature with no certificate name, or none checked yet: only the name the file states.
 * - A document timestamp: the authority's name as `timestamp-authority`, and nothing else.
 */
export function nameRowsOf(
  signature: Pick<SignatureInfo, 'kind' | 'signer'>,
  verdict: Pick<SignatureVerdict, 'signerName' | 'summary'> | null,
): SignatureNameRow[] {
  const certificateName = verdict?.signerName ?? null;
  if (signature.kind === 'timestamp') {
    return certificateName ? [{ kind: 'timestamp-authority', name: certificateName }] : [];
  }
  const rows: SignatureNameRow[] = [];
  if (verdict && certificateName) {
    const kind = verdict.summary === 'valid' ? 'signed-by' : 'certificate-holder';
    rows.push({ kind, name: certificateName });
  }
  const statedName = signature.signer.name?.trim() ?? '';
  const differs = !certificateName || comparable(statedName) !== comparable(certificateName);
  if (statedName && differs) rows.push({ kind: 'stated-in-pdf', name: statedName });
  return rows;
}
