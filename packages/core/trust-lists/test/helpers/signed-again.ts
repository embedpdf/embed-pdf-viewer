/**
 * A changed copy of a signed list, signed again honestly: its digests and its signature value are
 * worked out anew over the changed text, with the list's own key. Such a copy breaks only the
 * rule its change breaks, never a digest, so each rule of the check can be tested on its own.
 */
import { toArrayBuffer, toBase64 } from '../../src/bytes';
import { canonicalize } from '../../src/xml/canonical';
import { elementChildren, parseXml, type XmlElement } from '../../src/xml/parse';
import type { XmlSigner } from '../../src/xml/sign';
import { DS, XADES } from '../../src/xml/signature';

const SIGNED_PROPERTIES = 'http://uri.etsi.org/01903#SignedProperties';

export async function signedAgain(text: string, signer: XmlSigner): Promise<string> {
  const { signature, root } = signatureIn(text);
  const properties = find(
    signature,
    (element) => element.namespace === XADES && element.localName === 'SignedProperties',
  )!;
  const whole = await digest(canonicalize(root, signature));
  const ofProperties = await digest(canonicalize(properties));
  const withDigests = text.replace(/<ds:Reference\b[^>]*>[\s\S]*?<\/ds:Reference>/g, (reference) =>
    reference.replace(
      /(<ds:DigestValue>)[^<]*(<\/ds:DigestValue>)/,
      `$1${reference.includes(SIGNED_PROPERTIES) ? ofProperties : whole}$2`,
    ),
  );
  const info = find(
    signatureIn(withDigests).signature,
    (element) => element.namespace === DS && element.localName === 'SignedInfo',
  )!;
  const value = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    signer.privateKey,
    toArrayBuffer(canonicalize(info)),
  );
  return withDigests.replace(
    /(<ds:SignatureValue>)[^<]*(<\/ds:SignatureValue>)/,
    `$1${toBase64(new Uint8Array(value))}$2`,
  );
}

/** The signature under the root (the last, when there are more), or the first anywhere. */
function signatureIn(text: string): { root: XmlElement; signature: XmlElement } {
  const { root } = parseXml(new TextEncoder().encode(text), { commentsAroundRoot: true });
  const signature =
    elementChildren(root).filter(isSignature).at(-1) ?? find(root, isSignature) ?? null;
  if (!signature) throw new TypeError('the copy holds no signature');
  return { root, signature };
}

function isSignature(element: XmlElement): boolean {
  return element.namespace === DS && element.localName === 'Signature';
}

function find(from: XmlElement, test: (element: XmlElement) => boolean): XmlElement | null {
  for (const child of elementChildren(from)) {
    if (test(child)) return child;
    const found = find(child, test);
    if (found) return found;
  }
  return null;
}

async function digest(bytes: Uint8Array): Promise<string> {
  return toBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', toArrayBuffer(bytes))));
}
