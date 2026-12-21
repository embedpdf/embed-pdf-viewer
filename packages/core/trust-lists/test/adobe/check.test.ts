/**
 * Checking one of Adobe's files, on files made in its shape: Adobe's signature must hold, be the
 * file's certification and its only signature, and cover every byte, before its one attachment
 * is read. Each case breaks one rule.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  createTestCertificateAuthority,
  createTestSigner,
  type TestSigner,
} from '@embedpdf/core-signature';
import { createLocalEngine } from '@embedpdf/engine';
import type { LocalEngine } from '@embedpdf/engine-core/runtime';

import { checkAdobeTrustList, type AdobeTrustListEngine } from '../../src/adobe/check';
import {
  createTestAdobePublisher,
  securitySettingsOf,
  writeTestAdobeFile,
} from '../../src/adobe/test-list';
import { ListNotLoaded } from '../../src/kept-lists';
import type { AdobeTrustListName } from '../../src/names';
import { ListRefused } from '../../src/xml/signature';

let engine: LocalEngine;
let publisher: TestSigner;
let listed: Uint8Array;
let settings: Uint8Array;

beforeAll(async () => {
  engine = createLocalEngine();
  publisher = await createTestAdobePublisher();
  listed = (await createTestCertificateAuthority({ commonName: 'Listed' })).certificate;
  settings = securitySettingsOf(
    [{ certificate: listed, certifiedDocuments: true }],
    'adobe/approved',
  );
});
afterAll(async () => {
  await engine.destroy();
});

const SECURITY_SETTINGS = 'SecuritySettings.xml';
const fileWith = (
  input: Partial<Parameters<typeof writeTestAdobeFile>[0]> = {},
): Promise<Uint8Array> =>
  writeTestAdobeFile({
    engine,
    signer: publisher,
    attachments: [{ name: SECURITY_SETTINGS, data: settings }],
    ...input,
  });
const check = (
  bytes: Uint8Array,
  options: {
    publishers?: Uint8Array[];
    engine?: AdobeTrustListEngine;
    list?: AdobeTrustListName;
  } = {},
) =>
  checkAdobeTrustList(bytes, {
    list: options.list ?? 'adobe/approved',
    engine: options.engine ?? engine,
    publishers: options.publishers ?? [publisher.certificate],
    refreshedAt: '2026-12-21T00:00:00.000Z',
  });
/** The reason `bytes` is refused for, and the words. */
const refusal = async (
  bytes: Uint8Array,
  options?: Parameters<typeof check>[1],
): Promise<[string, string]> => {
  const error = await check(bytes, options).then(
    () => null,
    (failure: unknown) => failure,
  );
  expect(error).toBeInstanceOf(ListRefused);
  return [(error as ListRefused).reason, (error as ListRefused).message];
};
const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);

describe('a file Adobe signed', () => {
  test('is read: its entries, when it was signed, and who signed it', async () => {
    const signedAt = new Date('2026-12-11T09:34:50Z');
    const record = await check(await fileWith({ signedAt }));
    expect(record).toMatchObject({
      list: 'adobe/approved',
      source: { kind: 'adobe-approved', name: 'Adobe Approved Trust List', country: null },
      publisher: { name: 'Test document service' },
      issuedAt: '2026-12-11T09:34:50.000Z',
      nextUpdate: null,
      sequence: null,
      refreshedAt: '2026-12-21T00:00:00.000Z',
      services: [],
    });
    expect(record.identities).toHaveLength(1);
    expect(record.identities[0]).toMatchObject({ root: true, certifiedDocuments: true });
  });

  test('by a publisher that signed itself, which the app passes', async () => {
    const own = await createTestSigner({ commonName: 'A publisher of its own' });
    const record = await check(await fileWith({ signer: own }), {
      publishers: [own.certificate],
    });
    expect(record.publisher.name).toBe('A publisher of its own');
  });
});

describe('a file Adobe signed for the other list', () => {
  test('is refused under the name of the other, as its entries say', async () => {
    const eu = await fileWith({
      attachments: [
        {
          name: SECURITY_SETTINGS,
          data: securitySettingsOf([{ certificate: listed, country: 'EE' }], 'adobe/eu'),
        },
      ],
    });
    expect((await check(eu, { list: 'adobe/eu' })).identities).toHaveLength(1);
    expect(await refusal(eu)).toEqual([
      'not-authentic',
      "an entry is from the Adobe EU Trusted Lists, so the file isn't the Adobe Approved Trust List",
    ]);
    expect((await refusal(await fileWith(), { list: 'adobe/eu' }))[0]).toBe('not-authentic');
  });
});

describe("a file whose signature isn't Adobe's", () => {
  test('signed by another certificate under the same issuer', async () => {
    const authority = await createTestCertificateAuthority({ commonName: 'Shared issuer' });
    const pinned = await authority.issueSigner({ commonName: 'The publisher' });
    const other = await authority.issueSigner({ commonName: 'Another customer' });
    const bytes = await fileWith({ signer: other });
    expect((await refusal(bytes, { publishers: [pinned.certificate] }))[0]).toBe('not-authentic');
    // The same file passes for the certificate that did sign it.
    await expect(check(bytes, { publishers: [other.certificate] })).resolves.toBeTruthy();
  });

  test('signed by the publisher without the certificate that issued it', async () => {
    const alone: TestSigner = { ...publisher, certificateChain: [publisher.certificate] };
    expect((await refusal(await fileWith({ signer: alone })))[0]).toBe('not-authentic');
  });

  test('with an attachment changed after the signing', async () => {
    const bytes = await fileWith();
    const text = latin1(bytes);
    const stream = text.indexOf('stream', text.indexOf('/EmbeddedFile'));
    bytes[stream + 'stream'.length + 4]! ^= 0x01;
    const [reason, words] = await refusal(bytes);
    expect(reason).toBe('not-authentic');
    expect(words).toContain('invalid');
  });

  test('that is not its certification', async () => {
    const [reason, words] = await refusal(await fileWith({ certify: false }));
    expect(reason).toBe('not-authentic');
    expect(words).toContain('certification');
  });
});

describe('a file with more than Adobe signed', () => {
  test('a second revision after the certification', async () => {
    const permitting = createLocalEngine({ signedDocumentPolicy: 'permit' });
    try {
      const doc = await permitting.open({ kind: 'bytes', bytes: await fileWith() });
      await doc.attachments.create({ data: new Uint8Array([1]), name: 'more.bin' });
      const bytes = await doc.download();
      await doc.close();
      const [reason, words] = await refusal(bytes);
      expect(reason).toBe('not-authentic');
      expect(words).toContain('last byte');
    } finally {
      await permitting.destroy();
    }
  });

  test('bytes after the part the signature covers', async () => {
    const signed = await fileWith();
    const bytes = new Uint8Array([...signed, ...new TextEncoder().encode('\n% more\n')]);
    const [reason, words] = await refusal(bytes);
    expect(reason).toBe('not-authentic');
    expect(words).toContain('last byte');
  });

  test('a second signature', async () => {
    const permitting = createLocalEngine({ signedDocumentPolicy: 'permit' });
    try {
      const doc = await permitting.open({ kind: 'bytes', bytes: await fileWith() });
      const { sign } = await import('@embedpdf/core-signature');
      await sign(doc, { kind: 'timestamp', key: await testClock() });
      const bytes = await doc.download();
      await doc.close();
      const [reason, words] = await refusal(bytes);
      expect(reason).toBe('not-authentic');
      expect(words).toContain('2 signatures');
    } finally {
      await permitting.destroy();
    }
  });
});

describe("a file whose attachment isn't the list", () => {
  test('a second attachment', async () => {
    const bytes = await fileWith({
      attachments: [
        { name: SECURITY_SETTINGS, data: settings },
        { name: 'readme.txt', data: new Uint8Array([1]) },
      ],
    });
    expect((await refusal(bytes))[0]).toBe('not-understood');
  });

  test('another name', async () => {
    const bytes = await fileWith({ attachments: [{ name: 'Settings.xml', data: settings }] });
    expect((await refusal(bytes))[0]).toBe('not-understood');
  });

  test('over 16 MiB', async () => {
    const padding = ' '.repeat(16 * 1024 * 1024);
    const data = new TextEncoder().encode(
      `<SecuritySettings><TrustedIdentities/>${padding}</SecuritySettings>`,
    );
    const [reason, words] = await refusal(
      await fileWith({ attachments: [{ name: SECURITY_SETTINGS, data }] }),
    );
    expect(reason).toBe('not-understood');
    // Refused before it is read, not by the parser's own limit.
    expect(words).toBe(`${SECURITY_SETTINGS} is over ${16 * 1024 * 1024} bytes`);
  }, 120_000);

  test('with an external entity', async () => {
    const data = new TextEncoder().encode(
      '<!DOCTYPE SecuritySettings [<!ENTITY x SYSTEM "file:///etc/hosts">]><SecuritySettings><TrustedIdentities>&x;</TrustedIdentities></SecuritySettings>',
    );
    const [reason, words] = await refusal(
      await fileWith({ attachments: [{ name: SECURITY_SETTINGS, data }] }),
    );
    expect(reason).toBe('not-understood');
    expect(words).toContain('document type');
  });
});

describe('the engine', () => {
  test('a function is called for the file, and its engine destroyed after', async () => {
    const bytes = await fileWith();
    const made: LocalEngine[] = [];
    let destroyed = 0;
    const record = await check(bytes, {
      engine: () => {
        const own = createLocalEngine();
        const destroy = own.destroy.bind(own);
        own.destroy = () => (destroyed++, destroy());
        made.push(own);
        return own;
      },
    });
    expect(record.identities).toHaveLength(1);
    expect([made.length, destroyed]).toEqual([1, 1]);
  });

  test("an engine passed stays the app's", async () => {
    await check(await fileWith());
    const doc = await engine.open({ kind: 'bytes', bytes: await fileWith() });
    await doc.close();
  });

  test('a function that fails: the file was not loaded', async () => {
    const bytes = await fileWith();
    await expect(
      check(bytes, {
        engine: () => {
          throw new Error('no WebAssembly here');
        },
      }),
    ).rejects.toBeInstanceOf(ListNotLoaded);
  });

  test('a file over 16 MiB is refused before an engine is made or opens it', async () => {
    let made = 0;
    const factory = () => {
      made++;
      return engine;
    };
    const large = new Uint8Array(16 * 1024 * 1024 + 1);
    expect(await refusal(large, { engine: factory })).toEqual([
      'not-understood',
      'the file is over 16777216 bytes',
    ]);
    expect(made).toBe(0);
    const opened: Parameters<LocalEngine['open']>[] = [];
    const watched = new Proxy(engine, {
      get: (target, key) =>
        key === 'open'
          ? (...args: Parameters<LocalEngine['open']>) => {
              opened.push(args);
              return target.open(...args);
            }
          : Reflect.get(target, key),
    });
    expect((await refusal(large, { engine: watched }))[0]).toBe('not-understood');
    expect(opened).toEqual([]);
    // At the limit, the file is opened.
    expect((await refusal(new Uint8Array(16 * 1024 * 1024), { engine: watched }))[1]).toContain(
      'not a PDF',
    );
    expect(opened).toHaveLength(1);
  });

  test('bytes that are not a PDF', async () => {
    expect((await refusal(new TextEncoder().encode('<SecuritySettings/>')))[0]).toBe(
      'not-understood',
    );
  });
});

/** A timestamp authority that signed itself, as a document timestamp's key. */
async function testClock() {
  const { createTestTimestampAuthority } = await import('@embedpdf/core-signature');
  return createTestTimestampAuthority({ commonName: 'A clock' });
}
