/** What a key holder states inside a signature: the bytes written, what is refused, and what is read back. */
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { EngineError, EngineErrorCode } from '@embedpdf/engine-core/runtime';

import { signedAttributesOf } from '../../src/cms/build';
import { claimsAttributeDer, readClaims } from '../../src/cms/claims';
import { derProblem } from '../../src/cms/der';
import { toArrayBuffer } from '../../src/cms/engine';
import { OID } from '../../src/cms/oids';
import { parseCmsInternal } from '../../src/cms/parse';
import { addUnsignedAttribute, childrenOf, encodeElement, readElement } from '../../src/cms/splice';
import {
  buildDetachedCms,
  claimedBytes,
  claimedBytesOf,
  claimedEmailAddress,
  claimedText,
  claimedTextOf,
  createTestSigner,
  EMAIL_ADDRESS_OID,
  parseDetachedCms,
  verifyCmsSignature,
  type ClaimedAttribute,
  type TestSigner,
} from '../../src/index';
import { signedAttributesAsSet } from '../helpers/der';

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const digest = new Uint8Array(32).map((_, i) => (i * 5 + 1) & 0xff);
const UUID_OID = '2.25.329800735698586629295641978511506172918';
/** The example arc of RFC 5612. */
const EXAMPLE_OID = '1.3.6.1.4.1.32473.1';
const fingerprint = new Uint8Array(32).map((_, i) => i);

let signer: TestSigner;
beforeAll(async () => {
  signer = await createTestSigner({ commonName: 'Seal' });
});

const cmsWith = (claimedAttributes?: readonly ClaimedAttribute[]) =>
  buildDetachedCms({
    digest,
    hash: signer.hash,
    profile: 'cades-b',
    signer: claimedAttributes ? { ...signer, claimedAttributes } : signer,
  });

/** The signed attributes of `cms`, each as its bytes. */
function signedAttributes(cms: Uint8Array): string[] {
  const set = signedAttributesAsSet(cms);
  return childrenOf(set, readElement(set, 0, set.length)).map((at) =>
    hex(set.subarray(at.start, at.end)),
  );
}

/** The `InvalidArg` that `run` throws, by the input it names. */
async function refusedField(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    if (EngineError.is(error, EngineErrorCode.InvalidArg)) {
      return (error.details as { field: string }).field;
    }
    throw error;
  }
  return 'not refused';
}

describe('the bytes written', () => {
  // A signing server may build these bytes itself and compare: they must never change.
  const EMAIL =
    '303406070400819532010131293027a0253023302106092a864886f70d010901' +
    '311416126d6172637573406578616d706c652e636f6d';
  const EMAIL_AND_FINGERPRINT =
    '3065060704008195320101315a3058a0563054302106092a864886f70d010901' +
    '311416126d6172637573406578616d706c652e636f6d302f06092b0601040181' +
    'fd590131220420000102030405060708090a0b0c0d0e0f101112131415161718' +
    '191a1b1c1d1e1f';

  test('an email address, 54 bytes', async () => {
    const claims = [claimedEmailAddress('marcus@example.com')];
    expect(hex(claimsAttributeDer(claims)!)).toBe(EMAIL);
    expect(signedAttributes(await cmsWith(claims))).toContain(EMAIL);
  });

  test('an email address and a fingerprint, 103 bytes', async () => {
    const claims = [
      claimedEmailAddress('marcus@example.com'),
      claimedBytes(EXAMPLE_OID, fingerprint),
    ];
    expect(hex(claimsAttributeDer(claims)!)).toBe(EMAIL_AND_FINGERPRINT);
    expect(signedAttributes(await cmsWith(claims))).toContain(EMAIL_AND_FINGERPRINT);
  });

  test.each([6, 18, 110, 122, 200, 255])(
    'an email address of %i characters, in its place in the set',
    async (length) => {
      const email = `${'x'.repeat(length - 5)}@a.co`;
      const claims = [claimedEmailAddress(email)];
      const cms = await cmsWith(claims);
      const attributes = signedAttributes(cms);
      expect(attributes).toHaveLength(4);
      expect(attributes).toContain(hex(claimsAttributeDer(claims)!));
      expect(derProblem(signedAttributesAsSet(cms))).toBeNull();
      expect(await verifyCmsSignature(cms)).toBe('valid');
      expect(claimedTextOf(parseDetachedCms(cms).claimedAttributes[0]!)).toBe(email);
    },
  );

  test('claims keep their order, and the values of one go in the order of a set', () => {
    const [low, high] = [new Uint8Array([4, 1, 1]), new Uint8Array([4, 1, 2])];
    const der = hex(
      claimsAttributeDer([
        { oid: UUID_OID, values: [high, low] },
        claimedText(EXAMPLE_OID, 'Finance'),
      ])!,
    );
    expect(der).toContain('3106040101040102');
    expect(der.indexOf('040101')).toBeLessThan(der.indexOf(hex(new TextEncoder().encode('Fin'))));
  });

  test('the key is given bytes that hold the claims', async () => {
    const sign = vi.fn(signer.sign);
    const claimedAttributes = [claimedEmailAddress('marcus@example.com')];
    await buildDetachedCms({
      digest,
      hash: signer.hash,
      profile: 'cades-b',
      signer: { ...signer, sign, claimedAttributes },
    });
    expect(hex(sign.mock.calls[0]![0])).toContain(EMAIL);
  });

  test('no claims, or an empty list, writes no attribute', async () => {
    const plain = signedAttributes(await cmsWith());
    expect(
      parseCmsInternal(await cmsWith()).signerInfo.signedAttrs!.attributes.map((a) => a.type),
    ).toEqual([OID.contentType, OID.messageDigest, OID.signingCertificateV2]);
    expect(signedAttributes(await cmsWith([]))).toEqual(plain);
  });
});

describe('what is refused', () => {
  const value = new Uint8Array([4, 1, 1]);

  test.each([
    '',
    'abc',
    '1',
    '1.',
    '.1.2',
    '1..2',
    '3.1',
    '1.40.1',
    '0.40',
    '1.02.3',
    '1.2.-3',
    '1.2.3 ',
    '2.5.4.x',
  ])('%j is no object identifier', async (oid) => {
    expect(await refusedField(() => claimedText(oid, 'text'))).toBe('oid');
    expect(await refusedField(() => claimedBytes(oid, value))).toBe('oid');
    expect(await refusedField(() => cmsWith([{ oid, values: [value] }]))).toBe(
      'claimedAttributes[0].oid',
    );
  });

  test.each([
    '0.0',
    '0.39',
    '1.39.5',
    '2.5.4.20',
    '2.999.1',
    '2.47',
    '2.48',
    UUID_OID,
    EXAMPLE_OID,
  ])('%s is one, and is read back as it was given', async (oid) => {
    const cms = await cmsWith([{ oid, values: [value] }]);
    expect(await verifyCmsSignature(cms)).toBe('valid');
    const parsed = parseDetachedCms(cms);
    expect(parsed.claimedAttributesProblem).toBeNull();
    expect(parsed.claimedAttributes).toEqual([{ oid, values: [value] }]);
  });

  test('an object identifier of 256 bytes is the longest one', async () => {
    // Four characters for one byte, and one number of 1785 bits.
    for (const oid of [`2.47${'.127'.repeat(255)}`, `2.47.${2n ** 1785n - 1n}`]) {
      const parsed = parseDetachedCms(await cmsWith([{ oid, values: [value] }]));
      expect(parsed.claimedAttributes).toEqual([{ oid, values: [value] }]);
      expect(await refusedField(() => claimedText(`${oid}.0`, 'text'))).toBe('oid');
    }
    expect(await refusedField(() => claimedText(`2.25.${'9'.repeat(1_000_000)}`, 'text'))).toBe(
      'oid',
    );
  });

  test('one kind stated twice, and a kind with no value', async () => {
    const claim = claimedText(UUID_OID, 'Finance');
    expect(await refusedField(() => cmsWith([claim, claim]))).toBe('claimedAttributes[1].oid');
    expect(await refusedField(() => cmsWith([{ oid: UUID_OID, values: [] }]))).toBe(
      'claimedAttributes[0].values',
    );
  });

  test.each([
    ['no bytes', ''],
    ['two elements', '040101040102'],
    ['a length past the end', '0402'],
    ['a length in the long form', '04810101'],
    ['an indefinite length', '30800401010000'],
    ['a boolean of 01', '010101'],
    ['an integer with a spare byte', '02020001'],
    ['a set out of order', '3106040102040101'],
    ['a text built of parts', '2c030c0161'],
    ['a text that is not UTF-8', '0c01ff'],
    ['such a text inside a sequence', '30030c01ff'],
    ['an object identifier of no bytes', '0600'],
    ['a time that is not one', '170141'],
    ['a type nobody checks', '140141'],
  ])('a value that is not one DER element: %s', async (_, bytes) => {
    const claim = { oid: UUID_OID, values: [value, new Uint8Array(Buffer.from(bytes, 'hex'))] };
    expect(await refusedField(() => cmsWith([claim]))).toBe('claimedAttributes[0].values[1]');
  });

  test('what a helper cannot hold', async () => {
    expect(await refusedField(() => claimedEmailAddress(''))).toBe('email');
    expect(await refusedField(() => claimedEmailAddress('zoë@example.com'))).toBe('email');
    expect(await refusedField(() => claimedEmailAddress('a@b.co\0c'))).toBe('email');
    expect(await refusedField(() => claimedEmailAddress(`${'x'.repeat(256)}`))).toBe('email');
    expect(await refusedField(() => claimedText(UUID_OID, ''))).toBe('text');
    expect(await refusedField(() => claimedText(UUID_OID, 'half \ud83d'))).toBe('text');
    expect(await refusedField(() => claimedBytes(UUID_OID, new Uint8Array(0)))).toBe('bytes');
  });

  test('a signature that is not CAdES', async () => {
    const build = (claimedAttributes: ClaimedAttribute[]) =>
      buildDetachedCms({
        digest,
        hash: signer.hash,
        profile: 'pkcs7',
        signer: { ...signer, claimedAttributes },
      });
    expect(await refusedField(() => build([claimedText(UUID_OID, 'Finance')]))).toBe(
      'claimedAttributes',
    );
    expect(await verifyCmsSignature(await build([]))).toBe('valid');
  });
});

describe('what is read back', () => {
  test('a text, bytes, an email address and a kind nobody knows', async () => {
    const unknown = {
      oid: '2.999.7',
      values: [new Uint8Array(Buffer.from('30060101ff020105', 'hex'))],
    };
    const { claimedAttributes, claimedAttributesProblem } = parseDetachedCms(
      await cmsWith([
        claimedText(UUID_OID, 'Zoë, 財務 \ufeff🖋'),
        claimedBytes(EXAMPLE_OID, fingerprint),
        claimedEmailAddress('marcus@example.com'),
        unknown,
      ]),
    );
    expect(claimedAttributesProblem).toBeNull();
    expect(claimedAttributes.map((claim) => claim.oid)).toEqual([
      UUID_OID,
      EXAMPLE_OID,
      EMAIL_ADDRESS_OID,
      '2.999.7',
    ]);
    expect(claimedAttributes.map(claimedTextOf)).toEqual([
      'Zoë, 財務 \ufeff🖋',
      null,
      'marcus@example.com',
      null,
    ]);
    expect(claimedAttributes.map(claimedBytesOf)).toEqual([null, fingerprint, null, null]);
    expect(claimedAttributes[3]).toEqual(unknown);
  });

  test('a value is one text or null', () => {
    const textOf = (...values: string[]) =>
      claimedTextOf({
        oid: UUID_OID,
        values: values.map((value) => new Uint8Array(Buffer.from(value, 'hex'))),
      });
    expect(textOf('13022b31')).toBe('+1');
    expect(textOf('1e0400480069')).toBe('Hi');
    // Not a BMPString, strictly, but other software writes them: read, and never written here.
    expect(textOf('1e04d83dde00')).toBe('😀');
    expect(textOf('0c01e9')).toBeNull();
    expect(textOf('1601e9')).toBeNull();
    expect(textOf('0c0161', '0c0162')).toBeNull();
    expect(textOf()).toBeNull();
    expect(textOf('0c05')).toBeNull();
    // A date is written as text, and is not a text.
    expect(textOf('170d3236313232323030303030305a')).toBeNull();
  });

  /** A CMS whose signed attributes also hold `attributes`, each given as DER, signed as they are. */
  async function cmsSigning(...attributes: string[]): Promise<Uint8Array> {
    const cms = parseCmsInternal(await cmsWith());
    const extra = attributes.map(
      (der) =>
        new pkijs.Attribute({
          schema: asn1js.fromBER(toArrayBuffer(new Uint8Array(Buffer.from(der, 'hex'))))
            .result as asn1js.Sequence,
        }),
    );
    cms.signerInfo.signedAttrs = signedAttributesOf([
      ...cms.signerInfo.signedAttrs!.attributes,
      ...extra,
    ]);
    const contentInfo = new pkijs.ContentInfo({
      contentType: OID.signedData,
      content: cms.signedData.toSchema(true),
    });
    return new Uint8Array(contentInfo.toSchema().toBER(false));
  }
  const element = (tag: number, ...content: string[]) =>
    hex(encodeElement(tag, new Uint8Array(Buffer.from(content.join(''), 'hex'))));
  const TYPE = '06070400819532010' + '1';
  const claim = (oid: string, ...values: string[]) => element(0x30, oid, element(0x31, ...values));
  const attribute = (...values: string[]) => element(0x30, TYPE, element(0x31, ...values));
  const list = (...claims: string[]) => element(0xa0, element(0x30, ...claims));
  const stated = claim('06022a03', '0c0161');

  const read = async (...attributes: string[]) => {
    const parsed = parseDetachedCms(await cmsSigning(...attributes));
    return [parsed.claimedAttributes.length, parsed.claimedAttributesProblem];
  };

  test('the attributes these tests make by hand are read', async () => {
    expect(await read(attribute(element(0x30, list(stated))))).toEqual([1, null]);
  });

  test('a signature that states only what an authority certified states no claims', async () => {
    expect(await read(attribute(element(0x30, element(0xa1, '3000'))))).toEqual([0, null]);
  });

  test('stated twice: the attribute, its value, or one kind', async () => {
    const one = element(0x30, list(stated));
    const other = element(0x30, list(claim('06022a03', '0c0162')));
    expect(await read(attribute(one), attribute(other))).toEqual([0, 'repeated']);
    expect(await read(attribute(one, other))).toEqual([0, 'repeated']);
    expect(await read(attribute(element(0x30, list(stated, claim('06022a03', '0c0162')))))).toEqual(
      [0, 'repeated'],
    );
  });

  test('an attribute with no value never fails the signature that holds it', async () => {
    expect(await read(attribute())).toEqual([0, 'unreadable']);
  });

  test.each([
    ['a value that is no sequence', '0c0161'],
    ['two lists', element(0x30, list(stated), list(stated))],
    ['a list that is no sequence', element(0x30, element(0xa0, '0c0161'))],
    ['a claim that is no sequence', element(0x30, list('0c0161'))],
    ['a claim with no value', element(0x30, list(claim('06022a03')))],
    [
      'a claim with a third member',
      element(0x30, list(element(0x30, '06022a03', '31030c0161', '0500'))),
    ],
    ['a claim with no kind', element(0x30, list(element(0x30, '0c0161', '31030c0161')))],
    ['an object identifier cut short', element(0x30, list(claim('06022a83', '0c0161')))],
    ['an object identifier with a spare byte', element(0x30, list(claim('06032a8003', '0c0161')))],
    [
      'an object identifier larger than any real one, which is slow to read',
      element(0x30, list(claim(element(0x06, 'ff'.repeat(500_000), '7f'), '0c0161'))),
    ],
  ])('unreadable: %s', (_, value) => {
    expect(readClaims([[new Uint8Array(Buffer.from(value, 'hex'))]])).toEqual({
      claimedAttributes: [],
      claimedAttributesProblem: 'unreadable',
    });
  });

  test('claims among the unsigned attributes are not read', async () => {
    const claims = claimsAttributeDer([claimedEmailAddress('eve@example.com')])!;
    const parsed = parseDetachedCms(addUnsignedAttribute(await cmsWith(), claims));
    expect(parsed.claimedAttributes).toEqual([]);
    expect(parsed.claimedAttributesProblem).toBeNull();
  });
});
