/**
 * The name rows of the signature inspector: whose certificate signed, and the name the file
 * states beside it. Trust vouches for the certificate's holder and nothing else, so the
 * certificate's name is called the signer's only when the signature matches the certificate
 * and the certificate is trusted. The name the file states is never checked, and is shown as
 * what the file states.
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
 *   signature matches the certificate and the certificate is trusted, as `certificate-holder`
 *   otherwise. The name the file states follows as `stated-in-pdf`, when it differs.
 * - A signature with no certificate name, or none checked yet: only the name the file states.
 * - A document timestamp: the authority's name as `timestamp-authority`, and nothing else.
 */
export function nameRowsOf(
  signature: Pick<SignatureInfo, 'kind' | 'signer'>,
  verdict: Pick<SignatureVerdict, 'signerName' | 'trust' | 'cryptography'> | null,
): SignatureNameRow[] {
  const certificateName = verdict?.signerName ?? null;
  if (signature.kind === 'timestamp') {
    return certificateName ? [{ kind: 'timestamp-authority', name: certificateName }] : [];
  }
  const rows: SignatureNameRow[] = [];
  if (verdict && certificateName) {
    const vouchedFor = verdict.trust === 'trusted' && verdict.cryptography === 'valid';
    rows.push({ kind: vouchedFor ? 'signed-by' : 'certificate-holder', name: certificateName });
  }
  const statedName = signature.signer.name?.trim() ?? '';
  const differs = !certificateName || comparable(statedName) !== comparable(certificateName);
  if (statedName && differs) rows.push({ kind: 'stated-in-pdf', name: statedName });
  return rows;
}
