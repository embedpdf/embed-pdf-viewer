/**
 * An implementation of XML signatures that isn't ours, to check ours against: `xmldsigjs` on
 * `@xmldom/xmldom`. It is a test dependency only. It checks the digests and the signature value
 * with the key in the document, which is all a reference needs to say: whether the bytes we hash
 * are the bytes the signer hashed. Whom to believe is our check's business.
 */
import * as xmldom from '@xmldom/xmldom';
import { setNodeDependencies } from 'xml-core';
import * as xmldsig from 'xmldsigjs';
import xpath from 'xpath';

const DS = 'http://www.w3.org/2000/09/xmldsig#';

setNodeDependencies({
  XMLSerializer: xmldom.XMLSerializer,
  DOMParser: xmldom.DOMParser,
  DOMImplementation: xmldom.DOMImplementation,
  xpath,
});
xmldsig.Application.setEngine('node', globalThis.crypto);

/** Whether the reference finds the signature of `bytes` sound. */
export async function referenceVerifies(bytes: Uint8Array): Promise<boolean> {
  try {
    const document = xmldsig.Parse(new TextDecoder().decode(bytes));
    const signature = document.getElementsByTagNameNS(DS, 'Signature')[0];
    if (!signature) return false;
    const signed = new xmldsig.SignedXml(document);
    signed.LoadXml(signature as Element);
    return await signed.Verify();
  } catch {
    return false;
  }
}
