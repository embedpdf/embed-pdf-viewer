/**
 * The facts a port sorts certificates by, read from the parts of a certificate that hold them:
 * the same facts a full parse finds, and a refusal for bytes that aren't a certificate's shape.
 */
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { describe, expect, test } from 'vitest';
import { generateSigningKeyPair } from '@embedpdf/core-signature';

import { toArrayBuffer, toHex } from '../src/bytes';
import { certificateFactsOf, certificateName, readsInFull } from '../src/certificates';
import { derChildrenOf, derElementAt } from '../src/der';
import { testAuthority, testSignerUnder } from './helpers/authorities';

type Value = asn1js.Utf8String | asn1js.PrintableString | asn1js.BmpString;

/** A certificate that signed itself, with the name and the extensions given. */
async function certificateWith(input: {
  name?: [string, Value][];
  extensions?: { id: string; value: Uint8Array }[];
}): Promise<Uint8Array> {
  const keys = await generateSigningKeyPair('ECDSA', 'sha256', true);
  const certificate = new pkijs.Certificate();
  certificate.version = 2;
  certificate.serialNumber = new asn1js.Integer({ value: 7 });
  for (const [type, value] of input.name ?? [
    ['2.5.4.3', new asn1js.Utf8String({ value: 'A root' })],
  ]) {
    certificate.subject.typesAndValues.push(new pkijs.AttributeTypeAndValue({ type, value }));
  }
  certificate.issuer = certificate.subject;
  certificate.notBefore.value = new Date(Date.UTC(2026, 0, 1));
  certificate.notAfter.value = new Date(Date.UTC(2036, 0, 1));
  certificate.extensions = (input.extensions ?? []).map(
    ({ id, value }) =>
      new pkijs.Extension({ extnID: id, critical: false, extnValue: toArrayBuffer(value) }),
  );
  await certificate.subjectPublicKeyInfo.importKey(keys.publicKey);
  await certificate.sign(keys.privateKey, 'SHA-256');
  return new Uint8Array(certificate.toSchema(true).toBER(false));
}

const octets = (bytes: number[]) =>
  new Uint8Array(new asn1js.OctetString({ valueHex: new Uint8Array(bytes) }).toBER(false));
const authorityKey = (bytes: number[]) =>
  new Uint8Array(
    new pkijs.AuthorityKeyIdentifier({
      keyIdentifier: new asn1js.OctetString({ valueHex: new Uint8Array(bytes) }),
    })
      .toSchema()
      .toBER(false),
  );

describe('the facts of a certificate', () => {
  test('are those a full parse finds: its key, and the SHA-1 of the key without an identifier', async () => {
    const root = await testAuthority('A root');
    const signer = await testSignerUnder(root, { commonName: 'Ada Lovelace' });
    const parsed = pkijs.Certificate.fromBER(toArrayBuffer(root.certificate));
    const key = parsed.subjectPublicKeyInfo.subjectPublicKey.valueBlock.valueHexView;
    const facts = await certificateFactsOf(root.certificate);
    expect(facts).toEqual({
      subject: '2.5.4.3=a root',
      issuer: '2.5.4.3=a root',
      looseSubject: '2.5.4.3=aroot',
      looseIssuer: '2.5.4.3=aroot',
      subjectCountry: null,
      issuerCountry: null,
      keyIdentifier: toHex(new Uint8Array(await crypto.subtle.digest('SHA-1', toArrayBuffer(key)))),
      authorityKeyIdentifier: null,
      publicKey: toHex(new Uint8Array(parsed.subjectPublicKeyInfo.toSchema().toBER(false))),
      keyBits: toHex(key),
    });
    expect((await certificateFactsOf(signer.certificate)).issuer).toBe(facts.subject);
  });

  test('take the key identifiers from their extensions, the first of each kind', async () => {
    const certificate = await certificateWith({
      extensions: [
        { id: '2.5.29.14', value: octets([1, 2, 3]) },
        { id: '2.5.29.35', value: authorityKey([4, 5]) },
        { id: '2.5.29.14', value: octets([9, 9]) },
      ],
    });
    expect(await certificateFactsOf(certificate)).toMatchObject({
      keyIdentifier: '010203',
      authorityKeyIdentifier: '0405',
    });
  });

  test('read past an extension whose value is not DER', async () => {
    const certificate = await certificateWith({
      extensions: [
        { id: '1.2.3.4', value: new Uint8Array([0xff, 0xff, 0x01]) },
        { id: '2.5.29.14', value: octets([1]) },
      ],
    });
    expect((await certificateFactsOf(certificate)).keyIdentifier).toBe('01');
  });

  test('give one key to two encodings of one name, and read its country', async () => {
    const printable = await certificateWith({
      name: [
        ['2.5.4.6', new asn1js.PrintableString({ value: 'nl' })],
        ['2.5.4.3', new asn1js.PrintableString({ value: '  A   Listed Root ' })],
      ],
    });
    const other = await certificateWith({
      name: [
        ['2.5.4.6', new asn1js.Utf8String({ value: 'NL' })],
        ['2.5.4.3', new asn1js.BmpString({ value: 'a listed root' })],
      ],
    });
    const facts = await certificateFactsOf(printable);
    expect(facts.subject).toBe('2.5.4.6=nl,2.5.4.3=a listed root');
    expect(facts.subjectCountry).toBe('NL');
    expect((await certificateFactsOf(other)).subject).toBe(facts.subject);
  });
});

describe('the loose key of a name', () => {
  const named = (commonName: string) =>
    certificateWith({ name: [['2.5.4.3', new asn1js.Utf8String({ value: commonName })]] });

  test('groups equivalent spellings and some distinct names for candidate lookup', async () => {
    for (const [left, right] of [
      ['Restricted C\u00adA', 'Restricted CA'],
      ['Ab\u0640c Root', 'Abc Root'],
      ['Caf\u00e9 Root', 'Cafe\u0301 Root'],
      ['  A   LISTED root', 'a listed root'],
    ]) {
      const [leftDer, rightDer] = await Promise.all([named(left!), named(right!)]);
      const subjectOf = (der: Uint8Array) => pkijs.Certificate.fromBER(toArrayBuffer(der)).subject;
      expect(subjectOf(leftDer).isEqual(subjectOf(rightDer)), left).toBe(true);
      const [leftFacts, rightFacts] = await Promise.all([
        certificateFactsOf(leftDer),
        certificateFactsOf(rightDer),
      ]);
      expect(leftFacts.looseSubject, left).toBe(rightFacts.looseSubject);
    }
    const [soft, plain] = await Promise.all([
      certificateFactsOf(await named('Restricted C\u00adA')),
      certificateFactsOf(await named('Restricted CA')),
    ]);
    expect(soft.subject).not.toBe(plain.subject);
  });
});

describe('a certificate refused', () => {
  test.each([
    ['bytes after it', (der: Uint8Array) => new Uint8Array([...der, 0])],
    ['a length past its end', (der: Uint8Array) => der.subarray(0, der.length - 1)],
    ['not a sequence', (der: Uint8Array) => new Uint8Array([0x31, ...der.subarray(1)])],
    ['a signature that is not a bit string', (der: Uint8Array) => withTag(der, [2], 0x04)],
    ['a public key that is not a bit string', (der: Uint8Array) => withTag(der, [0, 6, 1], 0x04)],
    ['a name of something other than sets', (der: Uint8Array) => withTag(der, [0, 5, 0], 0x30)],
    [
      'an element that does not fill its parent',
      (der: Uint8Array) => withTag(der, [0, 4, 0], 0x30),
    ],
  ])('with %s', async (_, change) => {
    const root = await testAuthority('A root');
    await expect(certificateFactsOf(change(root.certificate))).rejects.toThrow();
  });

  test('also when the facts can be read, if a full parse cannot: its name still read', async () => {
    const root = await testAuthority('A root');
    const sorted = withTag(root.certificate, [1, 0], 0x02);
    expect(readsInFull(root.certificate)).toBe(true);
    expect(readsInFull(sorted)).toBe(false);
    await expect(certificateFactsOf(sorted)).resolves.toMatchObject({ subject: '2.5.4.3=a root' });
    expect(certificateName(sorted)).toBe('A root');
    expect(certificateName(new Uint8Array([0x30, 0x00]))).toBe('a certificate that cannot be read');
  });
});

/** `der` with the identifier byte of the element at `path` (child indexes from the top) set. */
function withTag(der: Uint8Array, path: number[], tag: number): Uint8Array {
  const copy = der.slice();
  let element = derElementAt(copy, 0, copy.length);
  for (const index of path) element = derChildrenOf(copy, element)[index]!;
  copy[element.start] = tag;
  return copy;
}
