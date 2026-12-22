import { EngineError, EngineErrorCode, type DigestAlgorithm } from '@embedpdf/engine-core/runtime';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

import { claimsAttributeDer, type ClaimedAttribute } from './claims';
import { bytesEqual, ensureEngine, toArrayBuffer } from './engine';
import { DIGEST_LENGTH, OID, OID_BY_DIGEST } from './oids';
import { derOrder } from './splice';
import { cmsTime } from './time';
import { signedAttributesDer } from './verify';

export type SignatureProfile = 'pkcs7' | 'cades-b';
export type RawSignatureAlgorithm = 'RSA-PKCS1-v1_5' | 'RSA-PSS' | 'ECDSA';

/**
 * Something that signs bytes with a private key it never hands out: a
 * WebCrypto key, an HSM, a smart card. `sign` receives the DER of the CMS
 * signed attributes and returns the raw signature (for ECDSA: `r || s`,
 * as WebCrypto produces it; the CMS encoding is done here).
 */
export interface RawSigner {
  readonly kind: 'raw';
  /** DER certificates, the signer's first, then its issuers. */
  readonly certificateChain: Uint8Array[];
  readonly algorithm: RawSignatureAlgorithm;
  readonly hash: Exclude<DigestAlgorithm, 'sha1'>;
  /**
   * Facts the holder of this key states. They become part of what is signed, and
   * `ParsedCms.claimedAttributes` gives them back. For `'ETSI.CAdES.detached'` only.
   * They are read once, when the signing starts: changing them after that changes nothing.
   */
  readonly claimedAttributes?: readonly ClaimedAttribute[];
  sign(signedAttributesDer: Uint8Array): Promise<Uint8Array>;
}

export interface BuildDetachedCmsInput {
  /** The digest the engine prepared (over the `/ByteRange`). */
  digest: Uint8Array;
  hash: Exclude<DigestAlgorithm, 'sha1'>;
  profile: SignatureProfile;
  signer: RawSigner;
  /** `pkcs7` only: the CMS `signing-time` attribute, as an ISO 8601 string. PAdES (`cades-b`) never carries one. */
  signingTime?: string;
}

/**
 * The signed attributes of a new signer, in the order DER gives the elements of a set. RFC 5652
 * has the signature made over their DER, so the order written is the order signed: a reader
 * that encodes them again before it checks the signature then gets the bytes that were signed.
 */
export function signedAttributesOf(
  attributes: readonly pkijs.Attribute[],
): pkijs.SignedAndUnsignedAttributes {
  const ordered = attributes
    .map((attribute) => ({ attribute, der: new Uint8Array(attribute.toSchema().toBER(false)) }))
    .sort((left, right) => derOrder(left.der, right.der))
    .map(({ attribute }) => attribute);
  return new pkijs.SignedAndUnsignedAttributes({ type: 0, attributes: ordered });
}

/**
 * Build a detached CMS SignedData around a raw signature: content-type,
 * message-digest, and for CAdES-B the ESS signing-certificate-v2 attribute;
 * what the signer states, when it states something; the signer's certificate
 * chain; one SignerInfo identified by issuer and serial number. Throws
 * `InvalidArg` for `claimedAttributes` that can't be written.
 */
export async function buildDetachedCms(input: BuildDetachedCmsInput): Promise<Uint8Array> {
  return buildCmsStating(claimsAttribute(input.signer.claimedAttributes, input.profile), input);
}

/**
 * {@link buildDetachedCms} with what the signer states already encoded. That is done before
 * anything is awaited: the signer's own list can change while a signing waits, and it would then
 * sign facts nobody checked.
 */
export async function buildCmsStating(
  claims: pkijs.Attribute | null,
  input: BuildDetachedCmsInput,
): Promise<Uint8Array> {
  const engine = ensureEngine();
  if (input.digest.byteLength !== DIGEST_LENGTH[input.hash]) {
    throw new Error(
      `digest is ${input.digest.byteLength} bytes; ${input.hash} needs ${DIGEST_LENGTH[input.hash]}`,
    );
  }
  if (input.signer.hash !== input.hash) {
    throw new Error(
      `the signer hashes with ${input.signer.hash}, the document was prepared with ${input.hash}`,
    );
  }
  const certificateHash =
    input.profile === 'cades-b' && input.signer.certificateChain[0]
      ? new Uint8Array(
          await engine.digest('SHA-256', toArrayBuffer(input.signer.certificateChain[0])),
        )
      : null;
  const draft = draftCms({ ...input, claims, certificateHash });
  const raw = await input.signer.sign(signedAttributesDer(draft.signerInfo));
  return draft.withSignature(raw);
}

/** What a CMS holds of its signer before the signer has signed. */
type DraftSigner = Pick<RawSigner, 'certificateChain' | 'algorithm'>;

/**
 * The size of the CMS {@link buildCmsStating} makes for `signer` with a raw signature of
 * `signatureLength` bytes. Nothing is signed or hashed: the sizes don't depend on the values.
 */
export function detachedCmsSize(input: {
  hash: Exclude<DigestAlgorithm, 'sha1'>;
  profile: SignatureProfile;
  signer: DraftSigner;
  claims: pkijs.Attribute | null;
  signatureLength: number;
  signingTime?: string;
}): number {
  const draft = draftCms({
    ...input,
    digest: new Uint8Array(DIGEST_LENGTH[input.hash]),
    certificateHash: input.profile === 'cades-b' ? new Uint8Array(32) : null,
  });
  // Every bit set: an ECDSA number then takes its longest DER, with a leading zero.
  return draft.withSignature(new Uint8Array(input.signatureLength).fill(0xff)).byteLength;
}

/**
 * The CMS up to its signature: the SignerInfo whose signed attributes the key signs, and the
 * SignedData around it once the raw signature is in. `certificateHash` is the SHA-256 of the
 * signer's certificate, for CAdES-B's signing-certificate-v2.
 */
function draftCms(input: {
  digest: Uint8Array;
  hash: Exclude<DigestAlgorithm, 'sha1'>;
  profile: SignatureProfile;
  signer: DraftSigner;
  claims: pkijs.Attribute | null;
  signingTime?: string;
  certificateHash: Uint8Array | null;
}): { signerInfo: pkijs.SignerInfo; withSignature(raw: Uint8Array): Uint8Array } {
  if (input.signer.certificateChain.length === 0) {
    throw new Error('the signer carries no certificate');
  }
  const chain = input.signer.certificateChain.map((der) =>
    pkijs.Certificate.fromBER(toArrayBuffer(der)),
  );
  const signerCert = chain[0];

  const attributes: pkijs.Attribute[] = [
    new pkijs.Attribute({
      type: OID.contentType,
      values: [new asn1js.ObjectIdentifier({ value: OID.data })],
    }),
    new pkijs.Attribute({
      type: OID.messageDigest,
      values: [new asn1js.OctetString({ valueHex: toArrayBuffer(input.digest) })],
    }),
  ];
  if (input.profile === 'pkcs7' && input.signingTime) {
    attributes.push(
      new pkijs.Attribute({
        type: OID.signingTime,
        values: [cmsTime(new Date(input.signingTime))],
      }),
    );
  }
  if (input.profile === 'cades-b' && input.certificateHash) {
    const issuerSerial = new pkijs.IssuerSerial({
      issuer: new pkijs.GeneralNames({
        names: [new pkijs.GeneralName({ type: 4, value: signerCert.issuer })],
      }),
      serialNumber: signerCert.serialNumber,
    });
    // ESSCertIDv2 with the default hash algorithm (SHA-256) omitted.
    const essCertId = new asn1js.Sequence({
      value: [
        new asn1js.OctetString({ valueHex: toArrayBuffer(input.certificateHash) }),
        issuerSerial.toSchema(),
      ],
    });
    attributes.push(
      new pkijs.Attribute({
        type: OID.signingCertificateV2,
        values: [new asn1js.Sequence({ value: [new asn1js.Sequence({ value: [essCertId] })] })],
      }),
    );
  }

  if (input.claims) attributes.push(input.claims);

  const digestAlgorithm = new pkijs.AlgorithmIdentifier({ algorithmId: OID_BY_DIGEST[input.hash] });
  const signerInfo = new pkijs.SignerInfo({
    version: 1,
    sid: new pkijs.IssuerAndSerialNumber({
      issuer: signerCert.issuer,
      serialNumber: signerCert.serialNumber,
    }),
    digestAlgorithm,
    signedAttrs: signedAttributesOf(attributes),
    signatureAlgorithm: signatureAlgorithmFor(input.signer.algorithm, input.hash),
  });

  return {
    signerInfo,
    withSignature(raw) {
      signerInfo.signature = new asn1js.OctetString({
        valueHex: cmsSignatureValue(input.signer.algorithm, raw),
      });
      const signedData = new pkijs.SignedData({
        version: 1,
        digestAlgorithms: [digestAlgorithm],
        encapContentInfo: new pkijs.EncapsulatedContentInfo({ eContentType: OID.data }),
        certificates: chain,
        signerInfos: [signerInfo],
      });
      const contentInfo = new pkijs.ContentInfo({
        contentType: OID.signedData,
        content: signedData.toSchema(true),
      });
      return new Uint8Array(contentInfo.toSchema().toBER(false));
    },
  };
}

/**
 * The signed attribute that states `claims`, or `null` when there are none. Throws `InvalidArg`
 * for claims that can't be written, or that `profile` has no place for.
 */
export function claimsAttribute(
  claims: readonly ClaimedAttribute[] | undefined,
  profile: SignatureProfile,
): pkijs.Attribute | null {
  const der = claimsAttributeDer(claims);
  if (!der) return null;
  const invalid = (message: string) =>
    new EngineError(EngineErrorCode.InvalidArg, message, {
      details: { field: 'claimedAttributes' },
    });
  if (profile !== 'cades-b') {
    throw invalid("`claimedAttributes` need the subFilter 'ETSI.CAdES.detached'");
  }
  const parsed = asn1js.fromBER(toArrayBuffer(der));
  const attribute =
    parsed.offset === -1 ? null : new pkijs.Attribute({ schema: parsed.result as asn1js.Sequence });
  // PKI.js encodes the attribute again when it is signed: what is signed must be what was given.
  if (!attribute || !bytesEqual(new Uint8Array(attribute.toSchema().toBER(false)), der)) {
    throw invalid('a value in `claimedAttributes` has a type that cannot be written');
  }
  return attribute;
}

/** A raw signature as a SignerInfo carries it (ECDSA `r || s` becomes DER). */
export function cmsSignatureValue(algorithm: RawSignatureAlgorithm, raw: Uint8Array): ArrayBuffer {
  return algorithm === 'ECDSA'
    ? pkijs.createCMSECDSASignature(toArrayBuffer(raw))
    : toArrayBuffer(raw);
}

/** The SignerInfo signature algorithm of a raw key and hash. */
export function signatureAlgorithmFor(
  algorithm: RawSignatureAlgorithm,
  hash: Exclude<DigestAlgorithm, 'sha1'>,
): pkijs.AlgorithmIdentifier {
  switch (algorithm) {
    case 'RSA-PKCS1-v1_5':
      return new pkijs.AlgorithmIdentifier({
        algorithmId: {
          sha256: OID.sha256WithRsa,
          sha384: OID.sha384WithRsa,
          sha512: OID.sha512WithRsa,
        }[hash],
        algorithmParams: new asn1js.Null(),
      });
    case 'ECDSA':
      return new pkijs.AlgorithmIdentifier({
        algorithmId: { sha256: OID.ecdsaSha256, sha384: OID.ecdsaSha384, sha512: OID.ecdsaSha512 }[
          hash
        ],
      });
    case 'RSA-PSS': {
      const hashAlgorithm = new pkijs.AlgorithmIdentifier({
        algorithmId: OID_BY_DIGEST[hash],
        algorithmParams: new asn1js.Null(),
      });
      const params = new pkijs.RSASSAPSSParams({
        hashAlgorithm,
        maskGenAlgorithm: new pkijs.AlgorithmIdentifier({
          algorithmId: OID.mgf1,
          algorithmParams: hashAlgorithm.toSchema(),
        }),
        saltLength: DIGEST_LENGTH[hash],
      });
      return new pkijs.AlgorithmIdentifier({
        algorithmId: OID.rsaPss,
        algorithmParams: params.toSchema(),
      });
    }
  }
}
