import type { CmsSigner } from '../sign';

/**
 * A `CmsSigner` over the customer's own signing service, HSM or timestamp
 * authority: the engine's digest goes out, a finished detached CMS (or, for
 * `'ETSI.RFC3161'`, an RFC 3161 token) comes back. Nothing but the digest
 * (and which hash and profile it is for) ever leaves the runtime.
 *
 * The digest tells the service nothing about the document: every signing's
 * revision holds 16 new random bytes (the second half of the trailer's
 * `/ID`), so the same document and inputs never give the same digest twice,
 * and a guess at a templated document's values can't be confirmed from it.
 */
export function remoteSigner(input: {
  sign: (request: {
    digest: Uint8Array;
    algorithm: 'sha256' | 'sha384' | 'sha512';
    subFilter: 'adbe.pkcs7.detached' | 'ETSI.CAdES.detached' | 'ETSI.RFC3161';
  }) => Promise<Uint8Array>;
  /** The largest CMS the service returns, in bytes: {@link CmsSigner.maxCmsBytes}. */
  maxCmsBytes?: number;
}): CmsSigner {
  return {
    kind: 'cms',
    ...(input.maxCmsBytes !== undefined ? { maxCmsBytes: input.maxCmsBytes } : {}),
    sign: (request) => input.sign(request),
  };
}
