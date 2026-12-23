import { childrenOf, readElement } from '../../src/cms/splice';

/**
 * The signed attributes of a CMS's one signer as they are written, tagged as the set they are.
 * In a SignerInfo they sit under `[0]`, so `derProblem()` on the whole CMS never checks their
 * order. RFC 5652 has them signed as a set in DER.
 *
 *     ContentInfo ::= sequence { contentType, content [0] explicit SignedData }
 *     SignedData  ::= sequence { ..., signerInfos set of SignerInfo }
 *     SignerInfo  ::= sequence { version, sid, digestAlgorithm, signedAttrs [0] implicit, ... }
 */
export function signedAttributesAsSet(cms: Uint8Array): Uint8Array {
  const contentInfo = readElement(cms, 0, cms.length);
  const signedData = childrenOf(cms, childrenOf(cms, contentInfo)[1]!)[0]!;
  const signerInfo = childrenOf(cms, childrenOf(cms, signedData).at(-1)!)[0]!;
  const signed = childrenOf(cms, signerInfo).find((member) => member.tag === 0xa0);
  if (!signed) throw new Error('the signer has no signed attributes');
  const set = cms.slice(signed.start, signed.end);
  set[0] = 0x31;
  return set;
}
