/**
 * The name rows of the signature inspector: whose certificate signed, and the name the file
 * states beside it. The certificate's name is called the signer's only when the signature is
 * valid: its certificate is trusted and was not withdrawn, and the document has no change the
 * signature forbids. In every other case it is the certificate holder's name and no more. A
 * document timestamp's name is called its authority's by the same rule, and so is the name
 * under the time of a signature's own timestamp ({@link timestampAuthorityOf}). The name the
 * file states is never checked, and is shown as what the file states.
 */
import type { SignatureInfo, SignatureVerdict, TimestampVerdict } from '@embedpdf/react/signature';

/** One name row: what the name is, and the name. */
export interface SignatureNameRow {
  readonly kind: 'signed-by' | 'certificate-holder' | 'timestamp-authority' | 'stated-in-pdf';
  readonly name: string;
}

/**
 * The one rule of every name a certificate carries: a verdict vouches for it only when its
 * `summary` is `valid`. A signature's verdict and a timestamp's each have their own.
 */
const vouchesForName = (verdict: { readonly summary: SignatureVerdict['summary'] }): boolean =>
  verdict.summary === 'valid';

/** A name as it is compared: without the differences of case, spacing and composition. */
const comparable = (name: string): string =>
  name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The name rows of one signature, in the order they are shown.
 *
 * The first row is the certificate's name, when it has one. Its kind vouches for the name only
 * when the verdict's `summary` is `valid`, and is `certificate-holder` in every other case: a
 * certificate that is not trusted or could not be checked, a document changed after signing, a
 * certificate that was withdrawn.
 *
 * - A signature: `signed-by` when valid. The name the file states follows as `stated-in-pdf`,
 *   when it differs.
 * - A signature with no certificate name, or none checked yet: only the name the file states.
 * - A document timestamp: `timestamp-authority` when valid, and no other row.
 */
export function nameRowsOf(
  signature: Pick<SignatureInfo, 'kind' | 'signer'>,
  verdict: Pick<SignatureVerdict, 'signerName' | 'summary'> | null,
): SignatureNameRow[] {
  const certificateName = verdict?.signerName ?? null;
  const timestamp = signature.kind === 'timestamp';
  const rows: SignatureNameRow[] = [];
  if (verdict && certificateName) {
    const vouching = timestamp ? 'timestamp-authority' : 'signed-by';
    const kind = vouchesForName(verdict) ? vouching : 'certificate-holder';
    rows.push({ kind, name: certificateName });
  }
  if (timestamp) return rows;
  const statedName = signature.signer.name?.trim() ?? '';
  const differs = !certificateName || comparable(statedName) !== comparable(certificateName);
  if (statedName && differs) rows.push({ kind: 'stated-in-pdf', name: statedName });
  return rows;
}

/**
 * The name under the time of a signature's own timestamp: its authority's, when that timestamp
 * is valid. That takes a token that checks out and an authority the app trusts. In every other
 * case there is no name, and the time stands alone: nothing vouches for the authority's name.
 *
 * A document timestamp has no name here: its first row has it ({@link nameRowsOf}).
 */
export function timestampAuthorityOf(
  signature: Pick<SignatureInfo, 'kind'>,
  timestamp: Pick<TimestampVerdict, 'authorityName' | 'summary'> | null,
): string | null {
  if (signature.kind === 'timestamp' || !timestamp) return null;
  return vouchesForName(timestamp) ? timestamp.authorityName : null;
}
