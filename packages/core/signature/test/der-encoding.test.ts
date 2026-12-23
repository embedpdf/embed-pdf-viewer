/**
 * What this package writes in ASN.1 is DER, not only something PKI.js and OpenSSL read back.
 * PAdES asks for DER in a signature's `/Contents`, and a strict reader refuses anything else:
 * pyHanko could not read the test timestamp authority's token while its content was an octet
 * string made of parts.
 */
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { attachSignatureTimestamp } from '../src/cms/attach';
import { buildDetachedCms } from '../src/cms/build';
import { derProblem } from '../src/cms/der';
import { randomPositiveInteger, toArrayBuffer } from '../src/cms/engine';
import { OID } from '../src/cms/oids';
import { certificateFromDer, readCmsParts } from '../src/cms/parse';
import {
  createTestCertificateAuthority,
  createTestSigner,
  createTestTimestampAuthority,
} from '../src/index';
import { buildOcspRequest } from '../src/revocation/request';
import { signedAttributesAsSet } from './helpers/der';

const digest = new Uint8Array(32).map((_, i) => (i * 11 + 5) & 0xff);
const AUTHORITY = 'http://test-authority.example';

describe('the strict reader of DER', () => {
  const problemOf = (...bytes: number[]) => derProblem(new Uint8Array(bytes));

  test('takes DER', () => {
    // sequence { integer 1, boolean true, octet string 61, set { integer 1, integer 2 } }
    expect(
      problemOf(
        ...[0x30, 0x11, 0x02, 0x01, 0x01, 0x01, 0x01, 0xff, 0x04, 0x01, 0x61],
        ...[0x31, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02],
      ),
    ).toBeNull();
  });

  test('says what is not DER', () => {
    // An octet string made of parts, the way PKI.js wraps a CMS's content.
    expect(problemOf(0x24, 0x03, 0x04, 0x01, 0x61)).toMatch(/type 4 built of parts/);
    expect(problemOf(0x30, 0x80, 0x02, 0x01, 0x01, 0x00, 0x00)).toMatch(/indefinite length/);
    expect(problemOf(0x04, 0x81, 0x01, 0x61)).toMatch(/short length in the long form/);
    expect(problemOf(0x01, 0x01, 0x01)).toMatch(/boolean/);
    expect(problemOf(0x02, 0x02, 0x00, 0x01)).toMatch(/spare leading byte/);
    expect(problemOf(0x31, 0x06, 0x02, 0x01, 0x02, 0x02, 0x01, 0x01)).toMatch(/out of order/);
    expect(problemOf(0x04, 0x01, 0x61, 0x00)).toMatch(/1 bytes after the value/);
    expect(problemOf(0x04, 0x02, 0x61)).toMatch(/past the end/);
  });

  const problemOfHex = (hex: string) => derProblem(new Uint8Array(Buffer.from(hex, 'hex')));
  const text = (type: number, value: string) =>
    problemOf(type, value.length, ...[...value].map((character) => character.charCodeAt(0)));

  test.each([
    ['a bit string of no bits', '030100'],
    ['a bit string with 4 unused bits', '030204f0'],
    ['an octet string of any bytes', '0402ff00'],
    ['a null', '0500'],
    ['an object identifier', '06032a8148'],
    ['an enumerated value', '0a0101'],
    ['a UTF-8 text', '0c02c3ab'],
    ['a relative object identifier', '0d028148'],
    ['a BMP text', '1e020041'],
    ['a value under a tag of its own', '800141'],
  ])('takes %s', (_, hex) => {
    expect(problemOfHex(hex)).toBeNull();
  });

  test.each([
    ['a bit string of no bytes', '0300', /count of unused bits/],
    ['a bit string with 8 unused bits', '03020800', /count of unused bits/],
    ['a bit string with unused bits of nothing', '030101', /count of unused bits/],
    ['a bit string with an unused bit that is set', '030204ff', /unused bit that is set/],
    ['a null with content', '050100', /null with content/],
    ['an integer of no bytes', '0200', /integer of no bytes/],
    ['an object identifier of no bytes', '0600', /identifier of no bytes/],
    ['an object identifier that stops early', '06022a81', /stops inside a number/],
    ['an object identifier with a spare byte', '06032a8001', /spare leading byte/],
    ['a relative object identifier of no bytes', '0d00', /identifier of no bytes/],
    ['an enumerated value of no bytes', '0a00', /integer of no bytes/],
    ['an enumerated value with a spare byte', '0a020001', /spare leading byte/],
    ['a text that is not UTF-8', '0c01ff', /no text of universal type 12/],
    ['half of a surrogate pair in UTF-8', '0c03eda080', /no text of universal type 12/],
    ['an IA5 text beyond ASCII', '160180', /no text of universal type 22/],
    ['a BMP text of an odd number of bytes', '1e0141', /no text of universal type 30/],
    ['half of a surrogate pair in a BMP text', '1e02d800', /no text of universal type 30/],
    [
      'a BMP text with an emoji, a pair of surrogates',
      '1e04d83dde00',
      /no text of universal type 30/,
    ],
    ['the end of contents', '0000', /universal type 0, which has no rule/],
    ['a real', '0901ff', /universal type 9, which has no rule/],
    ['a teletex text', '140141', /universal type 20, which has no rule/],
    ['an external value built of members', '2803020101', /type 8 built of parts/],
    ['a tag with a spare byte', '9f802200', /tag with a spare leading byte/],
  ])('refuses %s', (_, hex, problem) => {
    expect(problemOfHex(hex)).toMatch(problem);
  });

  test('a text holds the characters of its type only', () => {
    expect(text(0x12, '0123 456')).toBeNull();
    expect(text(0x12, '12a')).toMatch(/universal type 18/);
    expect(text(0x13, "Ada (O'Neil), +1.5/2-3: ok=?")).toBeNull();
    expect(text(0x13, 'ada@example.com')).toMatch(/universal type 19/);
    expect(text(0x1a, 'ada@example.com ~')).toBeNull();
    expect(text(0x1a, 'a\tb')).toMatch(/universal type 26/);
    expect(text(0x16, 'ada@example.com\t')).toBeNull();
  });

  test('a time is one that exists, to the second and in UTC', () => {
    for (const right of ['261222235959Z', '240229000000Z', '500101000000Z']) {
      expect(text(0x17, right), right).toBeNull();
    }
    for (const right of ['20261222235959Z', '19000228000000Z', '20261222235959.5Z']) {
      expect(text(0x18, right), right).toBeNull();
    }
    for (const wrong of [
      ...['', 'A', '2612222359Z', '261222235959', '261222235959+0100'],
      ...['261322000000Z', '260230000000Z', '261222240000Z', '261222236000Z', '261222235960Z'],
    ]) {
      expect(text(0x17, wrong), wrong).toMatch(/time that is not one/);
    }
    for (const wrong of [
      '19000229000000Z',
      '20261222235959.50Z',
      '20261222235959.Z',
      '261222235959Z',
    ]) {
      expect(text(0x18, wrong), wrong).toMatch(/time that is not one/);
    }
  });

  test('refuses what PKI.js makes of a content handed to its constructor', () => {
    const content = new pkijs.EncapsulatedContentInfo({
      eContentType: OID.tstInfo,
      eContent: new asn1js.OctetString({ valueHex: new Uint8Array([0x30, 0x00]).buffer }),
    });
    expect(derProblem(new Uint8Array(content.toSchema().toBER(false)))).toMatch(
      /type 4 built of parts/,
    );
  });
});

describe('what the package writes is DER', () => {
  test("the test timestamp authority's token, its content and its certificate", async () => {
    const authority = await createTestTimestampAuthority();
    const token = await authority.sign({ digest, algorithm: 'sha256', subFilter: 'ETSI.RFC3161' });

    expect(derProblem(token)).toBeNull();
    expect(derProblem(signedAttributesAsSet(token))).toBeNull();
    expect(derProblem(readCmsParts(token, 'tst-info').eContent!)).toBeNull();
    expect(derProblem(authority.certificate)).toBeNull();
  });

  test('a self-signed test certificate', async () => {
    expect(derProblem((await createTestSigner()).certificate)).toBeNull();
  });

  for (const algorithm of ['RSA-PKCS1-v1_5', 'RSA-PSS', 'ECDSA'] as const) {
    test(`${algorithm}: certificates, signatures with and without a timestamp, and OCSP`, async () => {
      const ca = await createTestCertificateAuthority({ url: AUTHORITY });
      const signer = await ca.issueSigner({ algorithm });
      const timestampAuthority = await createTestTimestampAuthority();
      for (const der of signer.certificateChain) expect(derProblem(der)).toBeNull();

      for (const profile of ['cades-b', 'pkcs7'] as const) {
        const cms = await buildDetachedCms({
          digest,
          hash: 'sha256',
          profile,
          signer,
          ...(profile === 'pkcs7' ? { signingTime: '2026-11-15T10:00:00Z' } : {}),
        });
        expect(derProblem(cms), profile).toBeNull();
        // The signing time of a PKCS#7 signature sorts before its message digest.
        expect(derProblem(signedAttributesAsSet(cms)), `${profile}: signed attributes`).toBeNull();
        const stamped = await attachSignatureTimestamp({ cms, authority: timestampAuthority });
        expect(derProblem(stamped), `${profile} with a timestamp`).toBeNull();
        expect(signedAttributesAsSet(stamped)).toEqual(signedAttributesAsSet(cms));
      }

      const request = await buildOcspRequest(
        certificateFromDer(signer.certificateChain[0]!),
        certificateFromDer(signer.certificateChain[1]!),
      );
      expect(derProblem(request)).toBeNull();
      const answer = await ca.revocation.fetch({
        kind: 'ocsp',
        url: `${AUTHORITY}/ocsp`,
        body: request,
      });
      expect(derProblem(answer)).toBeNull();
    });
  }

  test('a list of withdrawn certificates, empty and with entries', async () => {
    const ca = await createTestCertificateAuthority({ url: AUTHORITY });
    const list = () => ca.revocation.fetch({ kind: 'crl', url: `${AUTHORITY}/crl` });

    expect(derProblem(await list())).toBeNull();
    ca.revoke(await ca.issueSigner());
    ca.revoke(await ca.issueSigner());
    expect(derProblem(await list())).toBeNull();
  });
});

describe('a serial number, whatever the random octets are', () => {
  // Eight random octets with only the top bit cleared start with a zero octet about once in
  // 256. Written as they are, that integer has an octet DER leaves out, and OpenSSL refuses the
  // certificate or the token it is in.
  const randomOctetsAre = (octet: number) =>
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation((array) => {
      (array as Uint8Array).fill(octet);
      return array;
    });
  afterEach(() => vi.restoreAllMocks());

  test('the octets are a positive DER integer', () => {
    for (const octet of [0x00, 0x3f, 0x80, 0xff]) {
      randomOctetsAre(octet);
      const octets = randomPositiveInteger();
      expect(octets[0], `from ${octet}`).toBeGreaterThanOrEqual(0x40);
      expect(octets[0], `from ${octet}`).toBeLessThanOrEqual(0x7f);
      const integer = new asn1js.Integer({ valueHex: toArrayBuffer(octets) });
      expect(derProblem(new Uint8Array(integer.toBER(false))), `from ${octet}`).toBeNull();
      vi.restoreAllMocks();
    }
  });

  test('a self-signed certificate, an issued one and a timestamp token are DER', async () => {
    randomOctetsAre(0x00);
    expect(derProblem((await createTestSigner()).certificate)).toBeNull();

    const ca = await createTestCertificateAuthority({ url: AUTHORITY });
    for (const der of (await ca.issueSigner()).certificateChain) {
      expect(derProblem(der)).toBeNull();
    }

    const authority = await createTestTimestampAuthority();
    expect(derProblem(authority.certificate)).toBeNull();
    const token = await authority.sign({ digest, algorithm: 'sha256', subFilter: 'ETSI.RFC3161' });
    expect(derProblem(token)).toBeNull();
    expect(derProblem(readCmsParts(token, 'tst-info').eContent!)).toBeNull();
  });
});
