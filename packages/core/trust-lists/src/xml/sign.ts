/**
 * Signing a document as the law signs a trusted list: one enveloped signature, the last child
 * of the root, over the whole document in exclusive canonical form, with its XAdES properties
 * naming the certificate. Only test lists are made with it, so it signs with RSA and SHA-256.
 */
import { toArrayBuffer, toBase64 } from '../bytes';
import { canonicalize } from './canonical';
import { childrenNamed, elementChildren, parseXml, type XmlElement } from './parse';
import { DS, XADES } from './signature';

const EXCLUSIVE = 'http://www.w3.org/2001/10/xml-exc-c14n#';
const ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';
const SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256';
const RSA_SHA256 = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';

/** A key that signs, and its certificate (DER). */
export interface XmlSigner {
  certificate: Uint8Array;
  privateKey: CryptoKey;
}

/**
 * Sign the document `root` (its start tag, which declares what `body` uses) holding `body`.
 * `xmlns:ds` and `xmlns:xades` are declared on the signature itself.
 */
export async function signEnveloped(input: {
  root: string;
  body: string;
  signer: XmlSigner;
  signingTime?: string;
}): Promise<Uint8Array> {
  const rootName = /^<([^\s>]+)/.exec(input.root)?.[1];
  if (!rootName) throw new TypeError('`root` is a start tag');
  const certificate = toBase64(input.signer.certificate);
  const certificateDigest = await digest(input.signer.certificate);
  const signingTime = (input.signingTime ?? new Date().toISOString()).replace(/\.\d{3}Z$/, 'Z');
  const document = (signedInfo: string, signatureValue: string) =>
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      input.root,
      input.body,
      `<ds:Signature xmlns:ds="${DS}" Id="signature">`,
      signedInfo,
      `<ds:SignatureValue>${signatureValue}</ds:SignatureValue>`,
      `<ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certificate}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>`,
      `<ds:Object><xades:QualifyingProperties xmlns:xades="${XADES}" Target="#signature"><xades:SignedProperties Id="signed-properties"><xades:SignedSignatureProperties>`,
      `<xades:SigningTime>${signingTime}</xades:SigningTime>`,
      `<xades:SigningCertificateV2><xades:Cert><xades:CertDigest><ds:DigestMethod Algorithm="${SHA256}"/><ds:DigestValue>${certificateDigest}</ds:DigestValue></xades:CertDigest></xades:Cert></xades:SigningCertificateV2>`,
      `</xades:SignedSignatureProperties></xades:SignedProperties></xades:QualifyingProperties></ds:Object>`,
      `</ds:Signature>`,
      `</${rootName}>`,
    ].join('\n');
  const signedInfo = (wholeDigest: string, propertiesDigest: string) =>
    [
      `<ds:SignedInfo>`,
      `<ds:CanonicalizationMethod Algorithm="${EXCLUSIVE}"/>`,
      `<ds:SignatureMethod Algorithm="${RSA_SHA256}"/>`,
      `<ds:Reference Id="reference" URI=""><ds:Transforms><ds:Transform Algorithm="${ENVELOPED}"/><ds:Transform Algorithm="${EXCLUSIVE}"/></ds:Transforms><ds:DigestMethod Algorithm="${SHA256}"/><ds:DigestValue>${wholeDigest}</ds:DigestValue></ds:Reference>`,
      `<ds:Reference Type="http://uri.etsi.org/01903#SignedProperties" URI="#signed-properties"><ds:Transforms><ds:Transform Algorithm="${EXCLUSIVE}"/></ds:Transforms><ds:DigestMethod Algorithm="${SHA256}"/><ds:DigestValue>${propertiesDigest}</ds:DigestValue></ds:Reference>`,
      `</ds:SignedInfo>`,
    ].join('\n');

  // The digests don't depend on what `SignedInfo` holds: one draft gives both.
  const draft = parse(document(signedInfo('', ''), ''));
  const signature = elementChildren(draft).at(-1)!;
  const properties = path(signature, [
    [DS, 'Object'],
    [XADES, 'QualifyingProperties'],
    [XADES, 'SignedProperties'],
  ]);
  const info = signedInfo(
    await digest(canonicalize(draft, signature)),
    await digest(canonicalize(properties)),
  );
  const withInfo = parse(document(info, ''));
  const value = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    input.signer.privateKey,
    toArrayBuffer(canonicalize(path(elementChildren(withInfo).at(-1)!, [[DS, 'SignedInfo']]))),
  );
  return new TextEncoder().encode(document(info, toBase64(new Uint8Array(value))));
}

function parse(text: string): XmlElement {
  return parseXml(new TextEncoder().encode(text)).root;
}

function path(from: XmlElement, steps: readonly (readonly [string, string])[]): XmlElement {
  let element = from;
  for (const [namespace, localName] of steps)
    element = childrenNamed(element, namespace, localName)[0]!;
  return element;
}

async function digest(bytes: Uint8Array): Promise<string> {
  return toBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', toArrayBuffer(bytes))));
}
