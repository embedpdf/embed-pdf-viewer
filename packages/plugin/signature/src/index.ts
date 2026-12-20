export { signaturePlugin } from './signature.plugin';
export { signatureState, type SignatureState } from './state';
export * from './contract';
// The signer ports and the sources a config names, and the reader of a certificate's name,
// re-exported so a viewer configures signing and shows its verdicts from one import.
export {
  certificateSubject,
  combineTrust,
  createTestCertificateAuthority,
  createTestSigner,
  createTestTimestampAuthority,
  httpRevocationSource,
  httpTimestampAuthority,
  indexedDbKeyStore,
  memoryKeyStore,
  personalSigner,
  remoteSigner,
  trustedCertificates,
  webCryptoSigner,
} from '@embedpdf/core-signature';
export type {
  CertificateSubject,
  PersonalKeyStore,
  PersonalSigner,
  TestCertificateAuthority,
  TestSigner,
  TestTimestampAuthority,
} from '@embedpdf/core-signature';
