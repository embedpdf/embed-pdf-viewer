/**
 * Certificates with exactly the names and keys a case needs: a subject and an issuer that each
 * name a country, a key of one's own, and a signature by another key.
 */
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

export interface Named {
  country: string;
  commonName: string;
}

export function testKeys(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]) as Promise<CryptoKeyPair>;
}

let serial = 1;

/** A certificate for `subject` holding `publicKey`, issued by `issuer` and signed with `signingKey`. */
export async function testCertificate(input: {
  subject: Named;
  issuer: Named;
  publicKey: CryptoKey;
  signingKey: CryptoKey;
}): Promise<Uint8Array> {
  const certificate = new pkijs.Certificate();
  certificate.version = 2;
  certificate.serialNumber = new asn1js.Integer({ value: serial++ });
  nameInto(certificate.subject, input.subject);
  nameInto(certificate.issuer, input.issuer);
  certificate.notBefore.value = new Date(Date.now() - 24 * 3600 * 1000);
  certificate.notAfter.value = new Date(Date.now() + 365 * 24 * 3600 * 1000);
  await certificate.subjectPublicKeyInfo.importKey(input.publicKey);
  await certificate.sign(input.signingKey, 'SHA-256');
  return new Uint8Array(certificate.toSchema().toBER(false));
}

function nameInto(name: pkijs.RelativeDistinguishedNames, { country, commonName }: Named): void {
  name.typesAndValues.push(
    new pkijs.AttributeTypeAndValue({
      type: '2.5.4.6',
      value: new asn1js.PrintableString({ value: country }),
    }),
    new pkijs.AttributeTypeAndValue({
      type: '2.5.4.3',
      value: new asn1js.Utf8String({ value: commonName }),
    }),
  );
}
