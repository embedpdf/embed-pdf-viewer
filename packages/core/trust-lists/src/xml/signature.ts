/**
 * The check of the signature on a trusted list. The law fixes how a list is signed
 * (ETSI TS 119 612 §5.7 and Annex B, with Implementing Decision (EU) 2025/2164): one enveloped
 * XAdES signature, the last child of the root, over the whole document in exclusive canonical form,
 * carrying the one certificate that signed. Anything else is refused, whatever an XML signature
 * would allow: the signature is found by its place and never by a search, the key is the one an
 * allowed certificate holds, and the certificate inside the document is only compared with it.
 *
 * The digests and the signature value are computed here with WebCrypto.
 */
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

import { bytesEqual, fromBase64, toArrayBuffer } from '../bytes';
import { canonicalize } from './canonical';
import {
  attributeOf,
  childrenNamed,
  elementChildren,
  textOf,
  type XmlDocument,
  type XmlElement,
} from './parse';

export const DS = 'http://www.w3.org/2000/09/xmldsig#';
export const XADES = 'http://uri.etsi.org/01903/v1.3.2#';

const EXCLUSIVE = 'http://www.w3.org/2001/10/xml-exc-c14n#';
const ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';
const SIGNED_PROPERTIES = 'http://uri.etsi.org/01903#SignedProperties';

const DIGESTS: Readonly<Record<string, 'SHA-256' | 'SHA-512'>> = {
  'http://www.w3.org/2001/04/xmlenc#sha256': 'SHA-256',
  'http://www.w3.org/2001/04/xmlenc#sha512': 'SHA-512',
};

type Method =
  | { name: 'RSASSA-PKCS1-v1_5'; hash: 'SHA-256' | 'SHA-512' }
  | { name: 'RSA-PSS'; hash: 'SHA-256'; saltLength: 32 }
  | { name: 'ECDSA'; hash: 'SHA-256' | 'SHA-512' };

/** The five signature algorithms the European Union's lists are signed with, and no others. */
const METHODS: Readonly<Record<string, Method>> = {
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256': {
    name: 'RSASSA-PKCS1-v1_5',
    hash: 'SHA-256',
  },
  'http://www.w3.org/2001/04/xmldsig-more#rsa-sha512': {
    name: 'RSASSA-PKCS1-v1_5',
    hash: 'SHA-512',
  },
  'http://www.w3.org/2007/05/xmldsig-more#sha256-rsa-MGF1': {
    name: 'RSA-PSS',
    hash: 'SHA-256',
    saltLength: 32,
  },
  'http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256': { name: 'ECDSA', hash: 'SHA-256' },
  'http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha512': { name: 'ECDSA', hash: 'SHA-512' },
};

const RSA_ENCRYPTION = '1.2.840.113549.1.1.1';
const RSA_PSS = '1.2.840.113549.1.1.10';
const EC_PUBLIC_KEY = '1.2.840.10045.2.1';
const CURVES: Readonly<Record<string, string>> = {
  '1.2.840.10045.3.1.7': 'P-256',
  '1.3.132.0.34': 'P-384',
  '1.3.132.0.35': 'P-521',
};

/**
 * Why a list was refused. `not-understood` is a list signed in a way this version can't check,
 * such as another algorithm; `not-authentic` is every other failure.
 */
export class ListRefused extends Error {
  constructor(
    readonly reason: 'not-authentic' | 'not-understood',
    message: string,
  ) {
    super(message);
    this.name = 'ListRefused';
  }
}

/** A list signed by a certificate not among those allowed to sign it, refused before its signature is checked. */
export class SignerNotAllowed extends ListRefused {
  constructor() {
    super('not-authentic', 'the list is signed by a certificate not allowed to sign it');
    this.name = 'SignerNotAllowed';
  }
}

export interface CheckedSignature {
  /** The certificate that signed (DER): one of the allowed certificates. */
  signer: Uint8Array;
  /** When the signature says it was made (ISO 8601), or null when it doesn't say. */
  signingTime: string | null;
}

/**
 * Check the signature on `document`, which must have been signed by one of `allowed` (DER, byte
 * for byte). Resolves with who signed, or rejects with {@link ListRefused}.
 */
export async function checkListSignature(
  document: XmlDocument,
  allowed: readonly Uint8Array[],
): Promise<CheckedSignature> {
  const root = document.root;
  const signature = signatureOf(root);
  const [signedInfo, signatureValue, keyInfo, object] = sequence(signature, [
    [DS, 'SignedInfo'],
    [DS, 'SignatureValue'],
    [DS, 'KeyInfo'],
    [DS, 'Object'],
  ]);

  // ── what was signed, and how ──
  const references = elementChildren(signedInfo!).filter(
    (element) => element.namespace === DS && element.localName === 'Reference',
  );
  const [canonicalization, signatureMethod] = sequence(signedInfo!, [
    [DS, 'CanonicalizationMethod'],
    [DS, 'SignatureMethod'],
    ...references.map(() => [DS, 'Reference'] as const),
  ]);
  if (attributeOf(canonicalization!, 'Algorithm') !== EXCLUSIVE) {
    refuse('the signature is not in exclusive canonical form');
  }
  empty(canonicalization!);
  const methodUri = attributeOf(signatureMethod!, 'Algorithm') ?? '';
  const method = METHODS[methodUri];
  if (!method)
    refuse(`the list is signed with ${methodUri}, which this version doesn't check`, true);
  empty(signatureMethod!);
  if (references.length !== 2) refuse(`the signature has ${references.length} references, not 2`);
  const whole = references.filter((reference) => attributeOf(reference, 'Type') === null);
  const properties = references.filter(
    (reference) => attributeOf(reference, 'Type') === SIGNED_PROPERTIES,
  );
  if (whole.length !== 1 || properties.length !== 1) {
    refuse('the signature must reference the whole document once and its properties once');
  }
  // Every real list signs the whole document (URI=""). A reference by id is what wrapping a
  // document needs, so it is refused even when it names the root.
  if (attributeOf(whole[0]!, 'URI') !== '')
    refuse('the signature does not cover the whole document');
  const wholeDigest = readReference(whole[0]!, [ENVELOPED, EXCLUSIVE]);
  const propertiesDigest = readReference(properties[0]!, [EXCLUSIVE]);

  // ── who signed ──
  const [x509Data] = sequence(keyInfo!, [[DS, 'X509Data']]);
  const [certificateElement] = sequence(x509Data!, [[DS, 'X509Certificate']]);
  const carried = base64(valueOf(certificateElement!));
  const signer = allowed.find((certificate) => bytesEqual(certificate, carried));
  if (!signer) throw new SignerNotAllowed();

  const [qualifying] = sequence(object!, [[XADES, 'QualifyingProperties']]);
  const signatureId = attributeOf(signature, 'Id');
  if (signatureId === null || attributeOf(qualifying!, 'Target') !== `#${signatureId}`) {
    refuse('the signed properties are not for this signature');
  }
  const [signedProperties] = sequence(qualifying!, [[XADES, 'SignedProperties']]);
  const propertiesId = attributeOf(signedProperties!, 'Id');
  if (!propertiesId || attributeOf(properties[0]!, 'URI') !== `#${propertiesId}`) {
    refuse('the properties reference does not name the signed properties');
  }
  const signatureProperties = childrenNamed(signedProperties!, XADES, 'SignedSignatureProperties');
  if (signatureProperties.length !== 1)
    refuse('the signed properties are not in the shape the law fixes');
  const signingTime = childrenNamed(signatureProperties[0]!, XADES, 'SigningTime');
  const named = [
    ...childrenNamed(signatureProperties[0]!, XADES, 'SigningCertificateV2'),
    ...childrenNamed(signatureProperties[0]!, XADES, 'SigningCertificate'),
  ];
  if (named.length !== 1) refuse('the signed properties must name one signing certificate');
  const certs = childrenNamed(named[0]!, XADES, 'Cert');
  if (certs.length !== 1) refuse('the signed properties must name one signing certificate');
  const [certDigest] = childrenNamed(certs[0]!, XADES, 'CertDigest');
  if (!certDigest) refuse('the signing certificate has no digest');
  const [certDigestMethod, certDigestValue] = sequence(certDigest, [
    [DS, 'DigestMethod'],
    [DS, 'DigestValue'],
  ]);
  const certHash = DIGESTS[attributeOf(certDigestMethod!, 'Algorithm') ?? ''];
  if (!certHash)
    refuse('the signing certificate is named by a digest this version does not read', true);
  if (!bytesEqual(await digest(certHash, signer), base64(valueOf(certDigestValue!)))) {
    refuse('the signed properties name another certificate than the one that signed');
  }

  // ── the digests and the signature value ──
  if (
    !bytesEqual(await digest(wholeDigest.hash, canonicalize(root, signature)), wholeDigest.value)
  ) {
    refuse('the list was changed after it was signed');
  }
  if (
    !bytesEqual(
      await digest(propertiesDigest.hash, canonicalize(signedProperties!)),
      propertiesDigest.value,
    )
  ) {
    refuse('the signed properties were changed after they were signed');
  }
  const key = await verificationKey(signer, method);
  const valid = await crypto.subtle.verify(
    method,
    key,
    toArrayBuffer(base64(valueOf(signatureValue!))),
    toArrayBuffer(canonicalize(signedInfo!)),
  );
  if (!valid) refuse('the signature value does not match');

  return {
    signer,
    signingTime: signingTime.length === 1 ? valueOf(signingTime[0]!).trim() : null,
  };
}

/**
 * The one signature, which must be the last element under the root, with no other signature
 * anywhere in the document, and no identifier used twice.
 */
function signatureOf(root: XmlElement): XmlElement {
  let signatures = 0;
  const ids = new Set<string>();
  const visit = (element: XmlElement) => {
    if (element.namespace === DS && element.localName === 'Signature') signatures++;
    for (const attribute of element.attributes) {
      if (attribute.namespace !== null || !/^(Id|ID|id)$/.test(attribute.localName)) continue;
      if (ids.has(attribute.value)) refuse(`the identifier ${attribute.value} is used twice`);
      ids.add(attribute.value);
    }
    for (const child of element.children) if (child.kind === 'element') visit(child);
  };
  visit(root);
  const last = elementChildren(root).at(-1);
  if (signatures !== 1 || !last || last.namespace !== DS || last.localName !== 'Signature') {
    refuse('the list must carry one signature, as the last element of its root');
  }
  return last;
}

/**
 * The element children of `parent`, which must be exactly `names`, in order, with nothing but
 * white space between them.
 */
function sequence(parent: XmlElement, names: readonly (readonly [string, string])[]): XmlElement[] {
  const found: XmlElement[] = [];
  for (const child of parent.children) {
    if (child.kind === 'text' && child.value.trim() === '') continue;
    if (child.kind !== 'element') refuse(`<${parent.name}> holds text or a comment`);
    found.push(child);
  }
  const fits =
    found.length === names.length &&
    found.every(
      (element, index) =>
        element.namespace === names[index]![0] && element.localName === names[index]![1],
    );
  if (!fits) {
    refuse(
      `<${parent.name}> holds ${found.map((element) => element.localName).join(', ') || 'nothing'}`,
    );
  }
  return found;
}

function empty(element: XmlElement): void {
  sequence(element, []);
}

/** A reference's transforms, which must be `transforms`, and its digest. */
function readReference(
  reference: XmlElement,
  transforms: readonly string[],
): { hash: 'SHA-256' | 'SHA-512'; value: Uint8Array } {
  const [transformList, digestMethod, digestValue] = sequence(reference, [
    [DS, 'Transforms'],
    [DS, 'DigestMethod'],
    [DS, 'DigestValue'],
  ]);
  const listed = sequence(
    transformList!,
    transforms.map(() => [DS, 'Transform'] as const),
  );
  listed.forEach((transform, index) => {
    if (attributeOf(transform, 'Algorithm') !== transforms[index]) {
      refuse('a reference is transformed in a way the law does not fix');
    }
    empty(transform);
  });
  empty(digestMethod!);
  const hash = DIGESTS[attributeOf(digestMethod!, 'Algorithm') ?? ''];
  if (!hash) refuse('a reference is digested with an algorithm this version does not check', true);
  return { hash, value: base64(valueOf(digestValue!)) };
}

/** The key of `certificate`, imported for `method`. */
async function verificationKey(certificate: Uint8Array, method: Method): Promise<CryptoKey> {
  let info: pkijs.PublicKeyInfo;
  try {
    const parsed = asn1js.fromBER(toArrayBuffer(certificate));
    info = new pkijs.Certificate({ schema: parsed.result }).subjectPublicKeyInfo;
  } catch {
    refuse('the certificate that signed cannot be read');
  }
  const algorithm = info.algorithm.algorithmId;
  try {
    if (method.name === 'ECDSA') {
      const curve = CURVES[info.algorithm.algorithmParams?.valueBlock?.toString() ?? ''];
      if (algorithm !== EC_PUBLIC_KEY || !curve) {
        refuse('the key of the certificate that signed does not fit its algorithm', true);
      }
      return await crypto.subtle.importKey(
        'spki',
        toArrayBuffer(new Uint8Array(info.toSchema().toBER(false))),
        { name: 'ECDSA', namedCurve: curve },
        false,
        ['verify'],
      );
    }
    if (algorithm !== RSA_ENCRYPTION && algorithm !== RSA_PSS) {
      refuse('the key of the certificate that signed does not fit its algorithm', true);
    }
    // A key may be marked "RSA, for PSS only" (RFC 4055). It is the same kind of key, and
    // WebCrypto imports it only marked plain RSA.
    const plain = new asn1js.Sequence({
      value: [
        new asn1js.Sequence({
          value: [new asn1js.ObjectIdentifier({ value: RSA_ENCRYPTION }), new asn1js.Null()],
        }),
        info.subjectPublicKey,
      ],
    });
    return await crypto.subtle.importKey(
      'spki',
      plain.toBER(false),
      { name: method.name, hash: method.hash },
      false,
      ['verify'],
    );
  } catch (error) {
    if (error instanceof ListRefused) throw error;
    refuse(
      `the key of the certificate that signed cannot be used: ${(error as Error).message}`,
      true,
    );
  }
}

function valueOf(element: XmlElement): string {
  const text = textOf(element);
  if (text === null) refuse(`<${element.name}> holds an element where a value belongs`);
  return text;
}

function base64(text: string): Uint8Array {
  const compact = text.replace(/[\t\n\r ]/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 !== 0) {
    refuse('a value that should be base64 is not');
  }
  return fromBase64(compact);
}

async function digest(hash: 'SHA-256' | 'SHA-512', bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest(hash, toArrayBuffer(bytes)));
}

function refuse(message: string, unsupported = false): never {
  throw new ListRefused(unsupported ? 'not-understood' : 'not-authentic', message);
}
