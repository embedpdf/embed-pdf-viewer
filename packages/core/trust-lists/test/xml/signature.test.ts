import { beforeAll, describe, expect, test } from 'vitest';
import { generateSigningKeyPair, selfSignedCertificate } from '@embedpdf/core-signature';

import { parseXml } from '../../src/xml/parse';
import { signEnveloped, type XmlSigner } from '../../src/xml/sign';
import { checkListSignature, ListRefused, SignerNotAllowed } from '../../src/xml/signature';
import { referenceVerifies } from '../helpers/reference';

const DS = 'http://www.w3.org/2000/09/xmldsig#';
const TSL = 'http://uri.etsi.org/02231/v2#';
const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

async function testSigner(commonName: string): Promise<XmlSigner> {
  const keys = await generateSigningKeyPair('RSA-PKCS1-v1_5', 'sha256', false);
  const certificate = await selfSignedCertificate({ ...keys, commonName, hash: 'sha256' });
  return { certificate, privateKey: keys.privateKey };
}

/** A list in the shape of a national one, cut down to what the cases below change. */
function listOf(territory: string, signer: XmlSigner): Promise<Uint8Array> {
  return signEnveloped({
    root: `<tsl:TrustServiceStatusList xmlns:tsl="${TSL}" Id="test-list">`,
    body: [
      '<tsl:SchemeInformation>',
      `<tsl:SchemeName><tsl:Name xml:lang="en">${territory}: a test list</tsl:Name></tsl:SchemeName>`,
      `<tsl:SchemeTerritory>${territory}</tsl:SchemeTerritory>`,
      '</tsl:SchemeInformation>',
      '<tsl:TrustServiceProviderList><tsl:TrustServiceProvider><tsl:TSPServices><tsl:TSPService><tsl:ServiceInformation>',
      '<tsl:ServiceStatus>http://uri.etsi.org/TrstSvc/TrustedList/Svcstatus/granted</tsl:ServiceStatus>',
      '</tsl:ServiceInformation></tsl:TSPService></tsl:TSPServices></tsl:TrustServiceProvider></tsl:TrustServiceProviderList>',
    ].join('\n'),
    signer,
  });
}

let signer: XmlSigner;
let other: XmlSigner;
let original: string;
let otherList: string;

beforeAll(async () => {
  signer = await testSigner('A test national list');
  other = await testSigner('Another test list');
  original = decode(await listOf('AT', signer));
  otherList = decode(await listOf('BE', other));
});

const ourCheck = async (text: string, allowed = [signer.certificate]) =>
  checkListSignature(parseXml(encode(text), { commentsAroundRoot: true }), allowed);

/** How a refusal reads: the XML refused before any check counts as refused too. */
async function ourVerdict(text: string): Promise<'accepts' | 'refuses'> {
  try {
    await ourCheck(text);
    return 'accepts';
  } catch {
    return 'refuses';
  }
}

describe('a list signed with a test key', () => {
  test('is accepted by our check and by the reference', async () => {
    const { signer: who, signingTime } = await ourCheck(original);
    expect(Array.from(who)).toEqual(Array.from(signer.certificate));
    expect(signingTime).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(await referenceVerifies(encode(original))).toBe(true);
  });

  test('signed by a key the list of lists does not name is refused as such', async () => {
    await expect(ourCheck(original, [other.certificate])).rejects.toBeInstanceOf(SignerNotAllowed);
  });
});

/** Changed copies of a list, as step 0 made of real ones. */
function tampered(): Record<string, string> {
  const start = original.search(/<ds:Signature[\s>]/);
  const endTag = '</ds:Signature>';
  const end = original.indexOf(endTag) + endTag.length;
  const signature = original.slice(start, end);
  const without = original.slice(0, start) + original.slice(end);
  const evilProvider = `<TrustServiceProvider xmlns="${TSL}"><TSPInformation><TSPName><Name xml:lang="en">An added provider</Name></TSPName></TSPInformation></TrustServiceProvider>`;
  const otherSignature = otherList.slice(
    otherList.search(/<ds:Signature[\s>]/),
    otherList.indexOf(endTag) + endTag.length,
  );
  const otherCertificate = /<ds:X509Certificate>([^<]+)</.exec(otherSignature)![1]!;
  return {
    'one letter changed in a name': original.replace(
      /(<tsl:Name xml:lang="en">)(.)/,
      (_, open, letter) => `${open}${letter === 'X' ? 'Y' : 'X'}`,
    ),
    'signing time changed': original.replace(
      /(SigningTime>\d{3})(\d)/,
      (_, head, digit) => `${head}${(Number(digit) + 1) % 10}`,
    ),
    'signature moved into the scheme information': without.replace(
      '</tsl:SchemeInformation>',
      `${signature}</tsl:SchemeInformation>`,
    ),
    'a provider added inside the signature':
      original.slice(0, end - endTag.length) +
      `<ds:Object>${evilProvider}</ds:Object>` +
      original.slice(end - endTag.length),
    'a second copy of the signature': original.slice(0, end) + signature + original.slice(end),
    'an empty second signature holding a provider':
      original.slice(0, end) +
      `<ds:Signature xmlns:ds="${DS}">${evilProvider}</ds:Signature>` +
      original.slice(end),
    "another list's signature put first":
      original.slice(0, start) + otherSignature + original.slice(start),
    'wrapped in a new list': original.replace(
      /^(<\?xml[^>]*\?>)?([\s\S]*)$/,
      (_, declaration, body) =>
        `${declaration ?? ''}<TrustServiceStatusList xmlns="${TSL}"><TrustServiceProviderList>${evilProvider}</TrustServiceProviderList><ds:Signature xmlns:ds="${DS}"><ds:Object>${body.replace(/^\s+/, '')}</ds:Object></ds:Signature></TrustServiceStatusList>`,
    ),
    'a comment inside a value': original.replace(/(Svcstatus\/)(\w)/, '$1<!-- -->$2'),
    'the certificate in KeyInfo replaced':
      original.slice(0, start) +
      signature.replace(/(<ds:X509Certificate>)[^<]+/, `$1${otherCertificate}`) +
      original.slice(end),
    'a document type added': original.replace(
      /^(<\?xml[^>]*\?>)/,
      (declaration) =>
        `${declaration}<!DOCTYPE x [<!ATTLIST tsl:SchemeInformation added CDATA "by default">]>`,
    ),
    'an instruction after the root': `${original}<?added later?>`,
    'the reference changed to an id':
      original.slice(0, start) +
      signature.replace('URI=""', 'URI="#test-list"') +
      original.slice(end),
  };
}

describe('a changed copy of a list is refused', () => {
  test('every one of them, by our check', async () => {
    const copies = tampered();
    expect(Object.keys(copies)).toHaveLength(13);
    const verdicts: Record<string, string> = {};
    for (const [label, text] of Object.entries(copies)) {
      expect(text, label).not.toBe(original);
      verdicts[label] = await ourVerdict(text);
    }
    expect(verdicts).toEqual(
      Object.fromEntries(Object.keys(copies).map((label) => [label, 'refuses'])),
    );
  });

  test('where the bytes signed changed, the reference refuses too', async () => {
    const copies = tampered();
    for (const label of ['one letter changed in a name', 'signing time changed']) {
      expect(await referenceVerifies(encode(copies[label]!)), label).toBe(false);
    }
  });

  test('a comment inside a value leaves the signature sound, which is why we refuse comments', async () => {
    // The canonical form drops comments: what a reader that takes the first piece of text would
    // read ("Svcstatus/") is not what was signed ("Svcstatus/granted").
    expect(await referenceVerifies(encode(tampered()['a comment inside a value']!))).toBe(true);
  });

  test('a comment inside a value is refused before any signature is looked at', async () => {
    await expect(ourCheck(tampered()['a comment inside a value']!)).rejects.toThrow(/comment/);
  });

  test('a list whose signature is changed or put elsewhere is not authentic', async () => {
    const copies = tampered();
    const reasonOf = async (text: string) => {
      try {
        await ourCheck(text);
        return 'accepted';
      } catch (error) {
        return error instanceof ListRefused ? error.reason : 'not read';
      }
    };
    expect(await reasonOf(copies['one letter changed in a name']!)).toBe('not-authentic');
    expect(await reasonOf(copies['a second copy of the signature']!)).toBe('not-authentic');
    expect(await reasonOf(copies['signature moved into the scheme information']!)).toBe(
      'not-authentic',
    );
  });
});
