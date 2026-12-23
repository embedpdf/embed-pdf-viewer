import type { DigestAlgorithm } from '@embedpdf/engine-core/runtime';

export const OID = {
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  /** ESS signing-certificate: binds the signer's certificate by its SHA-1 hash (RFC 2634). */
  signingCertificate: '1.2.840.113549.1.9.16.2.12',
  signingCertificateV2: '1.2.840.113549.1.9.16.2.47',
  /** ETSI `signer-attributes-v2`: what the holder of the key states (EN 319 122-1). */
  signerAttributesV2: '0.4.0.19122.1.1',
  timestampToken: '1.2.840.113549.1.9.16.2.14',
  /** id-ct-TSTInfo: the content of an RFC 3161 timestamp token. */
  tstInfo: '1.2.840.113549.1.9.16.1.4',
  sha1: '1.3.14.3.2.26',
  sha256: '2.16.840.1.101.3.4.2.1',
  sha384: '2.16.840.1.101.3.4.2.2',
  sha512: '2.16.840.1.101.3.4.2.3',
  rsaEncryption: '1.2.840.113549.1.1.1',
  sha256WithRsa: '1.2.840.113549.1.1.11',
  sha384WithRsa: '1.2.840.113549.1.1.12',
  sha512WithRsa: '1.2.840.113549.1.1.13',
  rsaPss: '1.2.840.113549.1.1.10',
  mgf1: '1.2.840.113549.1.1.8',
  ecdsaSha256: '1.2.840.10045.4.3.2',
  ecdsaSha384: '1.2.840.10045.4.3.3',
  ecdsaSha512: '1.2.840.10045.4.3.4',
  subjectKeyIdentifier: '2.5.29.14',
  keyUsage: '2.5.29.15',
  basicConstraints: '2.5.29.19',
  extendedKeyUsage: '2.5.29.37',
  /** The policies a certificate is issued under (RFC 5280 §4.2.1.4). */
  certificatePolicies: '2.5.29.32',
  /** id-kp-timeStamping: the purpose a timestamp authority's certificate carries (RFC 3161 §2.3). */
  timeStamping: '1.3.6.1.5.5.7.3.8',
  /** id-kp-documentSigning (RFC 9336): a certificate made for signing documents. */
  documentSigning: '1.3.6.1.5.5.7.3.36',
  /** Adobe's purpose for a certificate that signs PDF documents ("Adobe Authentic Documents"). */
  adobeAuthenticDocuments: '1.2.840.113583.1.1.5',
  /** Microsoft's purpose for a certificate that signs documents. */
  microsoftDocumentSigning: '1.3.6.1.4.1.311.10.3.12',
  /** id-kp-emailProtection: S/MIME, a purpose a person's signing certificate often carries. */
  emailProtection: '1.3.6.1.5.5.7.3.4',
  /** anyExtendedKeyUsage (RFC 5280 §4.2.1.12): a key made for any purpose. */
  anyExtendedKeyUsage: '2.5.29.37.0',
  commonName: '2.5.4.3',
  /** A name's own `serialNumber` attribute (X.520), which is not a certificate's serial number. */
  nameSerialNumber: '2.5.4.5',
  countryName: '2.5.4.6',
  localityName: '2.5.4.7',
  organizationName: '2.5.4.10',
  organizationalUnitName: '2.5.4.11',
  /** `emailAddress` (PKCS #9): an email address inside a name. */
  emailAddress: '1.2.840.113549.1.9.1',
  /** Where a certificate says its issuer answers about it: OCSP, and the issuer's own certificate. */
  authorityInfoAccess: '1.3.6.1.5.5.7.1.1',
  accessOcsp: '1.3.6.1.5.5.7.48.1',
  accessIssuers: '1.3.6.1.5.5.7.48.2',
  /** Where a certificate says the list of withdrawn certificates is published. */
  crlDistributionPoints: '2.5.29.31',
  /** id-pkix-ocsp-basic: the one OCSP response type (RFC 6960). */
  ocspBasic: '1.3.6.1.5.5.7.48.1.1',
  /** id-kp-OCSPSigning: the purpose of a certificate an issuer lets answer in its place. */
  ocspSigning: '1.3.6.1.5.5.7.3.9',
  /** id-pkix-ocsp-nocheck: a responder's certificate that is not itself asked about. */
  ocspNoCheck: '1.3.6.1.5.5.7.48.1.5',
  /** id-ri-ocsp-response: an OCSP response carried among a CMS's revocation information. */
  ocspResponseInfo: '1.3.6.1.5.5.7.16.2',
  /** adbe-revocationInfoArchival: Acrobat's older way, the answers inside the signature. */
  revocationInfoArchival: '1.2.840.113583.1.1.8',
  crlNumber: '2.5.29.20',
  crlReason: '2.5.29.21',
  deltaCrlIndicator: '2.5.29.27',
  issuingDistributionPoint: '2.5.29.28',
  authorityKeyIdentifier: '2.5.29.35',
  freshestCrl: '2.5.29.46',
  /** id-ce-noRevAvail (RFC 9608): no revocation information exists for this certificate. */
  noRevAvail: '2.5.29.56',
  /** `id-etsi-ext-valassured-ST-certs`, in ETSI's standard 319 412-1: a short-term certificate. */
  validityAssuredShortTerm: '0.4.0.194121.2.1',
} as const;

export const DIGEST_BY_OID: Record<string, DigestAlgorithm> = {
  [OID.sha1]: 'sha1',
  [OID.sha256]: 'sha256',
  [OID.sha384]: 'sha384',
  [OID.sha512]: 'sha512',
};

export const OID_BY_DIGEST: Record<DigestAlgorithm, string> = {
  sha1: OID.sha1,
  sha256: OID.sha256,
  sha384: OID.sha384,
  sha512: OID.sha512,
};

/** WebCrypto hash names. */
export const WEBCRYPTO_HASH: Record<DigestAlgorithm, string> = {
  sha1: 'SHA-1',
  sha256: 'SHA-256',
  sha384: 'SHA-384',
  sha512: 'SHA-512',
};

export const DIGEST_LENGTH: Record<DigestAlgorithm, number> = {
  sha1: 20,
  sha256: 32,
  sha384: 48,
  sha512: 64,
};
