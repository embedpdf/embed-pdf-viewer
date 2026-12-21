/**
 * What Adobe's files vouch for: each entry with the root mark is an anchor for what Adobe marks
 * it for, an entry without that mark is only on the way to one, and a file that can't be used is
 * one gap. Files are made in Adobe's shape with test keys.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  validateSignatures,
  webCryptoSigner,
  type TestSigner,
  type TrustAnchors,
  type TrustPort,
  type TrustRequest,
} from '@embedpdf/core-signature';
import { createLocalEngine } from '@embedpdf/engine';
import type { LocalEngine } from '@embedpdf/engine-core/runtime';

import { adobeTrustLists, readAdobeTrustList } from '../../src/adobe';
import {
  createTestAdobePublisher,
  createTestAdobeTrustList,
  securitySettingsOf,
  writeTestAdobeFile,
  type TestAdobeTrustListEntry,
} from '../../src/adobe/test-list';
import { trustList } from '../../src/trust-list';
import {
  testAuthority,
  testSignerUnder,
  uncheckedCertificate,
  type TestAuthority,
} from '../helpers/authorities';
import { toHex } from '../../src/bytes';
import { memoryTrustListCache } from '../../src/cache';
import { derChildrenOf, derElementAt } from '../../src/der';

let engine: LocalEngine;
let root: TestAuthority;
let signer: TestSigner;

beforeAll(async () => {
  engine = createLocalEngine();
  root = await testAuthority('A listed root');
  signer = await testSignerUnder(root, { commonName: 'Ada Lovelace' });
});
afterAll(async () => {
  await engine.destroy();
});

const askFor = (
  port: TrustPort,
  request: Partial<TrustRequest> & Pick<TrustRequest, 'certificate'>,
): Promise<TrustAnchors> =>
  port.trustAnchors!({
    use: 'signatures',
    at: new Date().toISOString(),
    atKind: 'now',
    check: {},
    candidates: [],
    ...request,
  });

/** A port over one test file of `entries`, and the names it fetched. */
async function portOver(
  entries: TestAdobeTrustListEntry[],
  options: { list?: 'adobe/approved' | 'adobe/eu' } & Partial<
    Parameters<typeof adobeTrustLists>[0]
  > = {},
) {
  const file = await createTestAdobeTrustList({ engine, entries, list: options.list });
  const fetched: string[] = [];
  const port = adobeTrustLists({
    fetch: (list) => (fetched.push(list), file.fetch(list)),
    engine,
    lists: [file.list],
    publishers: file.publishers,
    ...options,
  });
  return { port, fetched, file };
}

/** A document signed by `key`, certified unless `certify` is false. */
const signedBy = (key: TestSigner, certify = false) =>
  writeTestAdobeFile({ engine, signer: key, attachments: [], certify });

async function verdictOf(bytes: Uint8Array, trust: TrustPort) {
  const doc = await engine.open({ kind: 'bytes', bytes });
  try {
    const [verdict] = await validateSignatures(doc, { trust });
    return verdict!;
  } finally {
    await doc.close();
  }
}

const hexes = (certificates: readonly Uint8Array[] | null | undefined) =>
  (certificates ?? []).map((certificate) => toHex(certificate));

describe('an entry with the root mark', () => {
  test('vouches for signers and timestamp authorities under it, from the file', async () => {
    const { port, file } = await portOver([{ certificate: root.certificate }]);
    const answer = await askFor(port, { certificate: signer.certificate });
    expect(answer.missing).toEqual([]);
    expect(answer.anchors).toHaveLength(1);
    const [anchor] = answer.anchors;
    expect(hexes([anchor!.certificate])).toEqual(hexes([root.certificate]));
    expect(anchor!.uses).toEqual(['signatures', 'timestamps']);
    expect(anchor).not.toHaveProperty('policies');
    const record = (
      await readAdobeTrustList(file.bytes, {
        list: 'adobe/approved',
        engine,
        publishers: file.publishers,
      })
    ).lists[0]!;
    expect(anchor!.source).toEqual({
      kind: 'adobe-approved',
      name: 'A listed root (Adobe Approved Trust List)',
      publisherChecked: true,
      issuedAt: record.issuedAt,
      refreshedAt: expect.any(String),
    });
  });

  test("and the mark for certified documents, for a certified document's certifier too", async () => {
    const { port } = await portOver([{ certificate: root.certificate, certifiedDocuments: true }]);
    const [anchor] = (await askFor(port, { certificate: signer.certificate })).anchors;
    expect(anchor!.uses).toEqual(['signatures', 'certification', 'timestamps']);
  });

  test('naming policies, for every certificate on the path or for the signer only', async () => {
    const path = await portOver([
      { certificate: root.certificate, certificatePolicies: ['1.2.3'] },
    ]);
    expect((await askFor(path.port, { certificate: signer.certificate })).anchors[0]).toMatchObject(
      { policies: ['1.2.3'], policiesOn: 'path' },
    );
    const own = await portOver([
      {
        certificate: root.certificate,
        certificatePolicies: ['1.2.3'],
        nonExplicitProcessing: true,
      },
    ]);
    expect((await askFor(own.port, { certificate: signer.certificate })).anchors[0]).toMatchObject({
      policies: ['1.2.3'],
      policiesOn: 'signer',
    });
  });

  test("in Adobe's copy of the EU's lists, with the country it names", async () => {
    const { port } = await portOver([{ certificate: root.certificate, country: 'EE' }], {
      list: 'adobe/eu',
    });
    const [anchor] = (await askFor(port, { certificate: signer.certificate })).anchors;
    expect(anchor!.source).toMatchObject({
      kind: 'adobe-eu',
      name: 'A listed root (Adobe EU Trusted Lists, EE)',
      country: 'EE',
    });
  });

  test('is reached through the certificates the document carries', async () => {
    const unlisted = await testAuthority('An unlisted intermediate', { issuer: root });
    const below = await testSignerUnder(unlisted, { carries: 'chain' });
    const { port } = await portOver([{ certificate: root.certificate }]);
    const answer = await askFor(port, {
      certificate: below.certificate,
      candidates: [unlisted.certificate],
    });
    expect(hexes(answer.anchors.map((anchor) => anchor.certificate))).toEqual(
      hexes([root.certificate]),
    );
    expect(await verdictOf(await signedBy(below), port)).toMatchObject({ trust: 'trusted' });
  });

  test("on a timestamp authority's own certificate, is that certificate, whoever issued it", async () => {
    const unlisted = await testAuthority('An unlisted root');
    const clock = await testSignerUnder(unlisted, { commonName: 'A listed clock' });
    const { port } = await portOver([{ certificate: clock.certificate }]);
    const answer = await askFor(port, { use: 'timestamps', certificate: clock.certificate });
    expect(hexes(answer.anchors.map((anchor) => anchor.certificate))).toEqual(
      hexes([clock.certificate]),
    );
  });

  test('that a signer has nothing to do with gives nothing', async () => {
    const other = await testAuthority('Another root');
    const { port } = await portOver([{ certificate: other.certificate }]);
    expect(await askFor(port, { certificate: signer.certificate })).toEqual({
      anchors: [],
      missing: [],
    });
  });

  test('a signature under it is trusted, and a certification only with the mark for it', async () => {
    const plain = await portOver([{ certificate: root.certificate }]);
    expect(await verdictOf(await signedBy(signer), plain.port)).toMatchObject({
      trust: 'trusted',
      summary: 'valid',
      trustedThrough: { kind: 'adobe-approved', name: 'A listed root (Adobe Approved Trust List)' },
    });
    const certification = await signedBy(signer, true);
    expect(await verdictOf(certification, plain.port)).toMatchObject({
      trust: 'untrusted',
      trustProblem: 'outside-limits',
    });
    const marked = await portOver([{ certificate: root.certificate, certifiedDocuments: true }]);
    expect(await verdictOf(certification, marked.port)).toMatchObject({
      trust: 'trusted',
      summary: 'valid',
    });
  });
});

describe('an entry without the root mark', () => {
  test('ends no path', async () => {
    const { port } = await portOver([{ certificate: root.certificate, root: false }]);
    const answer = await askFor(port, { certificate: signer.certificate });
    expect(answer.anchors).toEqual([]);
    expect(await verdictOf(await signedBy(signer), port)).toMatchObject({
      trust: 'untrusted',
      trustProblem: 'no-path',
    });
  });

  test('is on the way to one with the mark, when the document leaves it out', async () => {
    const intermediate = await testAuthority('An intermediate', { issuer: root });
    const below = await testSignerUnder(intermediate, { commonName: 'Grace Hopper' });
    const { port } = await portOver([
      { certificate: intermediate.certificate, root: false },
      { certificate: root.certificate },
    ]);
    const answer = await askFor(port, { certificate: below.certificate });
    expect(hexes(answer.anchors.map((anchor) => anchor.certificate))).toEqual(
      hexes([root.certificate]),
    );
    expect(hexes(answer.candidates)).toEqual(hexes([intermediate.certificate]));
    const verdict = await verdictOf(await signedBy(below), port);
    expect(verdict).toMatchObject({ trust: 'trusted', summary: 'valid' });
    expect(hexes(verdict.path)).toEqual(
      hexes([below.certificate, intermediate.certificate, root.certificate]),
    );
  });

  test('and so is each one after it', async () => {
    const first = await testAuthority('A first intermediate', { issuer: root });
    const second = await testAuthority('A second intermediate', { issuer: first });
    const below = await testSignerUnder(second);
    const { port } = await portOver([
      { certificate: second.certificate, root: false },
      { certificate: first.certificate, root: false },
      { certificate: root.certificate },
    ]);
    const answer = await askFor(port, { certificate: below.certificate });
    expect(hexes(answer.candidates).sort()).toEqual(
      hexes([first.certificate, second.certificate]).sort(),
    );
    expect(await verdictOf(await signedBy(below), port)).toMatchObject({ trust: 'trusted' });
  });

  test('holds a path through it to what it allows: a certification needs its mark too', async () => {
    const intermediate = await testAuthority('An intermediate', { issuer: root });
    const below = await testSignerUnder(intermediate, { commonName: 'Grace Hopper' });
    const { port } = await portOver([
      { certificate: intermediate.certificate, root: false, certifiedDocuments: false },
      { certificate: root.certificate, certifiedDocuments: true },
    ]);
    const answer = await askFor(port, { use: 'certification', certificate: below.certificate });
    expect(answer.anchors.map((anchor) => anchor.uses)).toEqual([
      ['signatures', 'certification', 'timestamps'],
    ]);
    expect(answer.restrictions).toEqual([
      expect.objectContaining({
        certificate: intermediate.certificate,
        uses: ['signatures', 'timestamps'],
      }),
    ]);
    expect(await verdictOf(await signedBy(below, true), port)).toMatchObject({
      trust: 'untrusted',
      trustProblem: 'outside-limits',
    });
    expect(await verdictOf(await signedBy(below), port)).toMatchObject({ trust: 'trusted' });
  });

  test('holds a path through it to its policies as well as the root’s', async () => {
    const intermediate = await testAuthority('An intermediate', { issuer: root });
    const below = await testSignerUnder(intermediate);
    const own = await portOver([
      { certificate: intermediate.certificate, root: false, certificatePolicies: ['1.2.3'] },
      { certificate: root.certificate },
    ]);
    const ownAnswer = await askFor(own.port, { certificate: below.certificate });
    expect(ownAnswer.anchors[0]!.policies).toBeUndefined();
    expect(ownAnswer.restrictions![0]).toMatchObject({ policies: ['1.2.3'], policiesOn: 'path' });
    expect(await verdictOf(await signedBy(below), own.port)).toMatchObject({
      trust: 'untrusted',
      trustProblem: 'outside-limits',
    });
    const both = await portOver([
      { certificate: intermediate.certificate, root: false, certificatePolicies: ['1.2.4'] },
      {
        certificate: root.certificate,
        certificatePolicies: ['1.2.3', '1.2.4'],
        nonExplicitProcessing: true,
      },
    ]);
    const bothAnswer = await askFor(both.port, { certificate: below.certificate });
    expect(bothAnswer.anchors[0]).toMatchObject({
      policies: ['1.2.3', '1.2.4'],
      policiesOn: 'signer',
    });
    expect(bothAnswer.restrictions![0]).toMatchObject({ policies: ['1.2.4'], policiesOn: 'path' });
  });

  test('holds a path to its limits also when the document carries it', async () => {
    const intermediate = await testAuthority('An intermediate', { issuer: root });
    const below = await testSignerUnder(intermediate, { carries: 'chain' });
    const { port } = await portOver([
      { certificate: intermediate.certificate, root: false, certifiedDocuments: false },
      { certificate: root.certificate, certifiedDocuments: true },
    ]);
    const answer = await askFor(port, {
      use: 'certification',
      certificate: below.certificate,
      candidates: [intermediate.certificate, root.certificate],
    });
    expect(answer.restrictions!.map((restriction) => restriction.uses)).toEqual([
      ['signatures', 'timestamps'],
    ]);
    expect(await verdictOf(await signedBy(below, true), port)).toMatchObject({
      trust: 'untrusted',
      trustProblem: 'outside-limits',
    });
  });

  test('with the mark further up, but not in the file, ends nothing', async () => {
    const intermediate = await testAuthority('An intermediate', { issuer: root });
    const below = await testSignerUnder(intermediate, { carries: 'chain' });
    const { port } = await portOver([{ certificate: intermediate.certificate, root: false }]);
    expect(await verdictOf(await signedBy(below), port)).toMatchObject({
      trust: 'untrusted',
      trustProblem: 'no-path',
    });
  });
});

describe('every entry a path passes, however the signature makes it', () => {
  /** A port over both files: `approved` in the approved list, `eu` in Adobe's copy of the EU's. */
  async function bothFiles(approved: TestAdobeTrustListEntry[], eu: TestAdobeTrustListEntry[]) {
    const approvedFile = await createTestAdobeTrustList({ engine, entries: approved });
    const euFile = await createTestAdobeTrustList({ engine, entries: eu, list: 'adobe/eu' });
    return adobeTrustLists({
      fetch: (list) =>
        list.startsWith('adobe/eu') ? euFile.fetch(list) : approvedFile.fetch(list),
      engine,
      lists: ['adobe/approved', 'adobe/eu'],
      publishers: [...approvedFile.publishers, ...euFile.publishers],
    });
  }

  for (const carries of ['own', 'chain'] as const) {
    test(`an entry with the root mark on the way to another holds the path, carrying ${carries}`, async () => {
      const top = await testAuthority('A top root');
      const middle = await testAuthority('A root under it', { issuer: top });
      const certifier = await testSignerUnder(middle, { carries });
      const { port } = await portOver([
        { certificate: top.certificate, certifiedDocuments: true },
        { certificate: middle.certificate, certifiedDocuments: false },
      ]);
      expect(await verdictOf(await signedBy(certifier, true), port)).toMatchObject({
        trust: 'untrusted',
        trustProblem: 'outside-limits',
      });
      expect(await verdictOf(await signedBy(certifier), port)).toMatchObject({ trust: 'trusted' });
      // The way up goes past an entry with the mark: a path may too.
      const answer = await askFor(port, { certificate: certifier.certificate });
      expect(hexes(answer.anchors.map((anchor) => anchor.certificate)).sort()).toEqual(
        hexes([top.certificate, middle.certificate]).sort(),
      );

      const named = await portOver([
        { certificate: top.certificate },
        { certificate: middle.certificate, certificatePolicies: ['1.2.3'] },
      ]);
      expect(await verdictOf(await signedBy(certifier), named.port)).toMatchObject({
        trust: 'untrusted',
        trustProblem: 'outside-limits',
      });
    });

    test(`an entry of one file holds a path to an entry of the other, carrying ${carries}`, async () => {
      const euRoot = await testAuthority('A root in the copy of the EU lists');
      const intermediate = await testAuthority('An approved intermediate', { issuer: euRoot });
      const certifier = await testSignerUnder(intermediate, { carries });
      const port = await bothFiles(
        [{ certificate: intermediate.certificate, root: false, certifiedDocuments: false }],
        [{ certificate: euRoot.certificate, certifiedDocuments: true, country: 'FR' }],
      );
      expect(await verdictOf(await signedBy(certifier, true), port)).toMatchObject({
        trust: 'untrusted',
        trustProblem: 'outside-limits',
      });
      expect(await verdictOf(await signedBy(certifier), port)).toMatchObject({
        trust: 'trusted',
        trustedThrough: { kind: 'adobe-eu' },
      });
    });
  }

  test('equivalent Unicode issuer names retain the listed certification restriction', async () => {
    const listed = await testAuthority('A listed root');
    const restricted = await testAuthority('Restr\u00edcted CA', { issuer: listed });
    const port = (
      await portOver([
        { certificate: listed.certificate, certifiedDocuments: true },
        { certificate: restricted.certificate, root: false, certifiedDocuments: false },
      ])
    ).port;
    // The same name in decomposed form. The path compares prepared text in NFC.
    const issuerName = 'Restri\u0301cted CA';
    const bridge = uncheckedCertificate({
      commonName: issuerName,
      issuerName: 'A listed root',
      keySeed: 7,
    });
    for (const carries of [[], [restricted.certificate], [restricted.certificate, bridge]]) {
      const signer = await testSignerUnder(restricted, { issuerName, carries });
      expect(await verdictOf(await signedBy(signer), port), `${carries.length}`).toMatchObject({
        trust: 'trusted',
      });
      expect(await verdictOf(await signedBy(signer, true), port)).toMatchObject({
        trust: 'untrusted',
        trustProblem: 'outside-limits',
      });
    }
    const plain = await testSignerUnder(restricted, {
      carries: [
        restricted.certificate,
        uncheckedCertificate({
          commonName: 'Restr\u00edcted CA',
          issuerName: 'A listed root',
          keySeed: 8,
        }),
      ],
    });
    expect(await verdictOf(await signedBy(plain, true), port)).toMatchObject({
      trust: 'untrusted',
      trustProblem: 'outside-limits',
    });
  });

  test('a loose Adobe lookup cannot make distinct issuer names match on a path', async () => {
    const root = await testAuthority('A listed root');
    const issuer = await testAuthority('Restricted CA', { issuer: root });
    const { port } = await portOver([
      { certificate: root.certificate, certifiedDocuments: true },
      { certificate: issuer.certificate, root: false, certifiedDocuments: false },
    ]);
    // The lookup ignores a soft hyphen. The core issuer comparison preserves it.
    for (const carries of [[], [issuer.certificate]]) {
      const signer = await testSignerUnder(issuer, { issuerName: 'Restricted C\u00adA', carries });
      expect(await verdictOf(await signedBy(signer), port)).toMatchObject({
        trust: 'untrusted',
        trustProblem: 'no-path',
      });
    }
  });

  test('a chain of any length under an entry is held to it', async () => {
    const listed = await testAuthority('A listed root');
    const restricted = await testAuthority('Restricted CA', { issuer: listed });
    let issuer = restricted;
    for (let depth = 1; depth <= 9; depth++) {
      issuer = await testAuthority(`Sub CA ${depth}`, { issuer });
    }
    const { port } = await portOver([
      { certificate: listed.certificate, certifiedDocuments: true },
      { certificate: restricted.certificate, root: false, certifiedDocuments: false },
    ]);
    const bridge = uncheckedCertificate({
      commonName: 'Sub CA 9',
      issuerName: 'A listed root',
      keySeed: 9,
    });
    for (const carries of [issuer.chain, [...issuer.chain, bridge]]) {
      const signer = await testSignerUnder(issuer, { carries });
      expect(await verdictOf(await signedBy(signer), port)).toMatchObject({ trust: 'trusted' });
      expect(await verdictOf(await signedBy(signer, true), port)).toMatchObject({
        trust: 'untrusted',
        trustProblem: 'outside-limits',
      });
    }
  });

  test('the certificate that signed is held to its own entry', async () => {
    const listed = await testAuthority('A listed root');
    const authority = await testAuthority('A listed authority that signs', { issuer: listed });
    const { port } = await portOver([
      { certificate: listed.certificate, certifiedDocuments: true },
      { certificate: authority.certificate, root: false, certifiedDocuments: false },
    ]);
    const itself: TestSigner = {
      ...webCryptoSigner({
        privateKey: authority.privateKey,
        certificateChain: [authority.certificate],
      }),
      certificate: authority.certificate,
      privateKey: authority.privateKey,
    };
    expect(await verdictOf(await signedBy(itself, true), port)).toMatchObject({
      trust: 'untrusted',
      trustProblem: 'outside-limits',
    });
    expect(await verdictOf(await signedBy(itself), port)).toMatchObject({ trust: 'trusted' });
  });

  test('returns each reachable entry once when hundreds of certificates link them', async () => {
    // The approved list's shape: entries without the root mark under one with it, and a
    // signature carrying hundreds of certificates that link them every way.
    const entries: TestAdobeTrustListEntry[] = [
      { certificate: uncheckedCertificate({ commonName: 'Root', issuerName: 'Root', keySeed: 1 }) },
    ];
    for (let j = 0; j < 55; j++) {
      entries.push({
        certificate: uncheckedCertificate({
          commonName: `I${j}`,
          issuerName: 'Root',
          keySeed: 100 + j,
        }),
        root: false,
      });
    }
    const carried: Uint8Array[] = [];
    for (let j = 0; j < 500; j++) {
      carried.push(
        uncheckedCertificate({
          commonName: j % 2 ? 'Root' : `I${j % 55}`,
          issuerName: `I${(j + 1) % 55}`,
          keySeed: 1000 + j,
        }),
      );
    }
    const target = uncheckedCertificate({
      commonName: 'A signer',
      issuerName: 'I0',
      keySeed: 9999,
    });
    const { port } = await portOver(entries);
    const answer = await askFor(port, { certificate: target, candidates: carried });
    expect(answer.missing).toEqual([]);
    expect(answer.anchors).toHaveLength(1);
    const expected = hexes(entries.slice(1).map((entry) => entry.certificate)).sort();
    expect(hexes(answer.candidates).sort()).toEqual(expected);
    expect(hexes(answer.restrictions?.map((entry) => entry.certificate)).sort()).toEqual(expected);
  });

  test.each(['issuer name', 'key'] as const)(
    'looks up a shared %s once, however many certificates carry it',
    async (shared) => {
      // Repeating the same lookup would visit 500 × 120 entries, past the 50,000 work limit.
      const byKey = shared === 'key';
      const entries: TestAdobeTrustListEntry[] = [
        {
          certificate: uncheckedCertificate({ commonName: 'Root', issuerName: 'Root', keySeed: 1 }),
        },
      ];
      for (let j = 0; j < 120; j++) {
        entries.push({
          certificate: uncheckedCertificate({
            commonName: byKey ? `Listed ${j}` : 'Shared',
            issuerName: 'Root',
            keySeed: byKey ? 2 : 100 + j,
          }),
          root: false,
        });
      }
      const carried = Array.from({ length: 500 }, (_, j) =>
        uncheckedCertificate({
          commonName: `Carried ${j}`,
          issuerName: byKey ? 'Unlisted' : 'Shared',
          keySeed: byKey ? 2 : 1000 + j,
        }),
      );
      const target = uncheckedCertificate({
        commonName: 'A signer',
        issuerName: 'Unlisted',
        keySeed: 9999,
      });
      const { port } = await portOver(entries);
      const answer = await askFor(port, { certificate: target, candidates: carried });
      expect(answer.missing).toEqual([]);
      expect(answer.anchors).toHaveLength(1);
      expect(answer.restrictions).toHaveLength(120);
    },
  );

  test('a request past what this version looks up: the files vouch for nothing, and say so', async () => {
    const { port } = await portOver([{ certificate: root.certificate }]);
    const gap = {
      source: { kind: 'trust-list', name: 'Adobe Approved Trust List', list: 'adobe/approved' },
      reason: 'other',
    };
    for (const [count, detail] of [
      [50_000, 'carry 50000 certificates'],
      [25_000, 'could pass more certificates'],
    ] as const) {
      const answer = await askFor(port, {
        certificate: signer.certificate,
        candidates: Array.from({ length: count }, () => root.certificate),
      });
      expect(answer, `${count}`).toEqual({
        anchors: [],
        missing: [{ ...gap, detail: expect.stringContaining(detail) }],
      });
    }
    expect((await askFor(port, { certificate: signer.certificate })).anchors).toHaveLength(1);
  });

  test("a certificate at hand a path can read but this version can't look up: nothing", async () => {
    const intermediate = await testAuthority('An intermediate', { issuer: root });
    const below = await testSignerUnder(intermediate);
    const { port } = await portOver([
      { certificate: intermediate.certificate, root: false },
      { certificate: root.certificate },
    ]);
    const trailing = new Uint8Array([...intermediate.certificate, 0]);
    expect(await askFor(port, { certificate: below.certificate, candidates: [trailing] })).toEqual({
      anchors: [],
      missing: [
        expect.objectContaining({
          reason: 'other',
          detail: expect.stringContaining('An intermediate'),
        }),
      ],
    });
  });
});

describe("an entry this version can't read", () => {
  test('vouches for nobody: a gap when it could have been on the way, and nothing otherwise', async () => {
    const other = await testAuthority('Another root');
    // The same certificate with a value this version doesn't know.
    const settings = new TextDecoder()
      .decode(securitySettingsOf([{ certificate: root.certificate }], 'adobe/approved'))
      .replace('<Root>1</Root>', '<Root>1</Root><Signing>1</Signing>');
    const publisher = await createTestAdobePublisher();
    const bytes = await writeTestAdobeFile({
      engine,
      signer: publisher,
      attachments: [{ name: 'SecuritySettings.xml', data: new TextEncoder().encode(settings) }],
    });
    const port = adobeTrustLists({
      fetch: async (list) => (list === 'adobe/approved' ? bytes : Promise.reject(new Error('no'))),
      engine,
      lists: ['adobe/approved'],
      publishers: [publisher.certificate],
    });
    const answer = await askFor(port, { certificate: signer.certificate });
    expect(answer.anchors).toEqual([]);
    expect(answer.missing).toEqual([
      {
        source: expect.objectContaining({
          kind: 'adobe-approved',
          name: 'A listed root (Adobe Approved Trust List)',
        }),
        reason: 'not-understood',
        detail: expect.stringContaining('Trust/Signing'),
      },
    ]);
    const unrelated = await testSignerUnder(other);
    expect(await askFor(port, { certificate: unrelated.certificate })).toEqual({
      anchors: [],
      missing: [],
    });
  });

  test('whose certificate cannot be read is a gap in every answer of its file', async () => {
    const { port } = await portOver([
      { certificate: new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x01]) },
      { certificate: root.certificate },
    ]);
    const unrelated = await testSignerUnder(await testAuthority('Another root'));
    for (const certificate of [signer.certificate, unrelated.certificate]) {
      expect((await askFor(port, { certificate })).missing).toEqual([
        {
          source: expect.objectContaining({
            kind: 'adobe-approved',
            name: 'a certificate that cannot be read (Adobe Approved Trust List)',
          }),
          reason: 'not-understood',
          detail: expect.any(String),
        },
      ]);
    }
    // The other entries still count.
    expect((await askFor(port, { certificate: signer.certificate })).anchors).toHaveLength(1);
  });

  test('whose certificate can be sorted but not read in full is a gap where it would count', async () => {
    const { port } = await portOver([{ certificate: withBrokenAlgorithm(root.certificate) }]);
    expect(await askFor(port, { certificate: signer.certificate })).toEqual({
      anchors: [],
      missing: [
        {
          source: expect.objectContaining({
            kind: 'adobe-approved',
            name: 'A listed root (Adobe Approved Trust List)',
          }),
          reason: 'not-understood',
          detail: "this version can't read all of the entry's certificate",
        },
      ],
    });
    const unrelated = await testSignerUnder(await testAuthority('Another root'));
    expect(await askFor(port, { certificate: unrelated.certificate })).toEqual({
      anchors: [],
      missing: [],
    });
  });

  test('for the key of a certificate at hand, leaves the files vouching for nothing', async () => {
    const intermediate = await testAuthority('An intermediate', { issuer: root });
    const below = await testSignerUnder(intermediate, { carries: 'chain' });
    const { port } = await portOver([
      { certificate: withBrokenAlgorithm(intermediate.certificate), root: false },
      { certificate: root.certificate },
    ]);
    const answer = await askFor(port, {
      certificate: below.certificate,
      candidates: [intermediate.certificate, root.certificate],
    });
    expect(answer.anchors).toEqual([]);
    expect(answer.missing).toEqual([
      expect.objectContaining({
        source: expect.objectContaining({ name: 'An intermediate (Adobe Approved Trust List)' }),
        reason: 'not-understood',
      }),
    ]);
    expect(await verdictOf(await signedBy(below), port)).toMatchObject({ trust: 'unknown' });
  });

  test('without the root mark, is a gap on the way and never a candidate', async () => {
    const intermediate = await testAuthority('An intermediate', { issuer: root });
    const below = await testSignerUnder(intermediate);
    const { port } = await portOver([
      { certificate: withBrokenAlgorithm(intermediate.certificate), root: false },
      { certificate: root.certificate },
    ]);
    const answer = await askFor(port, { certificate: below.certificate });
    expect(answer.anchors).toEqual([]);
    expect(answer.candidates).toBeUndefined();
    expect(answer.missing).toEqual([
      expect.objectContaining({
        source: expect.objectContaining({ name: 'An intermediate (Adobe Approved Trust List)' }),
        reason: 'not-understood',
      }),
    ]);
  });
});

/** `der` with an integer where its signature algorithm's identifier is: sorted, not read. */
function withBrokenAlgorithm(der: Uint8Array): Uint8Array {
  const copy = der.slice();
  const [, algorithm] = derChildrenOf(copy, derElementAt(copy, 0, copy.length));
  copy[algorithm!.contents] = 0x02;
  return copy;
}

describe("a file that can't be used", () => {
  const fileGap = (name: string, reason: string) => ({
    source: {
      kind: 'trust-list',
      name,
      list: name === 'Adobe EU Trusted Lists' ? 'adobe/eu' : 'adobe/approved',
    },
    reason,
    detail: expect.any(String),
  });

  test('is one gap, named after the file, for every signer it could have vouched for', async () => {
    const port = adobeTrustLists({
      fetch: async () => {
        throw new Error('offline');
      },
      engine,
      lists: ['adobe/approved'],
    });
    expect(await askFor(port, { certificate: signer.certificate })).toEqual({
      anchors: [],
      missing: [fileGap('Adobe Approved Trust List', 'not-loaded')],
    });
  });

  test("signed by a certificate that isn't allowed to sign Adobe's files", async () => {
    const file = await createTestAdobeTrustList({
      engine,
      entries: [{ certificate: root.certificate }],
      list: 'adobe/eu',
    });
    const port = adobeTrustLists({ fetch: file.fetch, engine, lists: ['adobe/eu'] });
    expect((await askFor(port, { certificate: signer.certificate })).missing).toEqual([
      fileGap('Adobe EU Trusted Lists', 'not-authentic'),
    ]);
  });

  test('older than maxAgeSeconds, counted from when Adobe signed it', async () => {
    const publisher = await createTestAdobePublisher();
    const bytes = await writeTestAdobeFile({
      engine,
      signer: publisher,
      attachments: [
        {
          name: 'SecuritySettings.xml',
          data: securitySettingsOf([{ certificate: root.certificate }], 'adobe/approved'),
        },
      ],
      signedAt: new Date(Date.now() - 2 * 3600 * 1000),
    });
    const options = {
      fetch: async () => bytes,
      engine,
      lists: ['adobe/approved'] as const,
      publishers: [publisher.certificate],
    };
    const stale = adobeTrustLists({ ...options, maxAgeSeconds: 3600 });
    expect(await askFor(stale, { certificate: signer.certificate })).toEqual({
      anchors: [],
      missing: [fileGap('Adobe Approved Trust List', 'out-of-date')],
    });
    const fresh = adobeTrustLists({ ...options, maxAgeSeconds: 3 * 3600 });
    expect((await askFor(fresh, { certificate: signer.certificate })).anchors).toHaveLength(1);
  });

  test('never stops the other file from vouching', async () => {
    const file = await createTestAdobeTrustList({
      engine,
      entries: [{ certificate: root.certificate }],
    });
    const fetched: string[] = [];
    const port = adobeTrustLists({
      fetch: (list) => (fetched.push(list), file.fetch(list)),
      engine,
      publishers: file.publishers,
    });
    const answer = await askFor(port, { certificate: signer.certificate });
    expect(answer.anchors).toHaveLength(1);
    expect(answer.missing).toEqual([fileGap('Adobe EU Trusted Lists', 'not-loaded')]);
    expect(fetched.sort()).toEqual(['adobe/approved', 'adobe/eu']);
  });
});

describe('a newer file', () => {
  test('replaces the one kept, and an older one never does', async () => {
    const publisher = await createTestAdobePublisher();
    const other = await testAuthority('Another root');
    const fileOf = (certificate: Uint8Array, hoursAgo: number) =>
      writeTestAdobeFile({
        engine,
        signer: publisher,
        attachments: [
          {
            name: 'SecuritySettings.xml',
            data: securitySettingsOf([{ certificate }], 'adobe/approved'),
          },
        ],
        signedAt: new Date(Date.now() - hoursAgo * 3600 * 1000),
      });
    const served = [await fileOf(root.certificate, 2), await fileOf(other.certificate, 1)];
    served.push(await fileOf(root.certificate, 3));
    let next = 0;
    const port = adobeTrustLists({
      fetch: async (list) => {
        if (list.endsWith('.sha256')) throw new Error('no digest');
        return served[Math.min(next++, served.length - 1)]!;
      },
      engine,
      lists: ['adobe/approved'],
      publishers: [publisher.certificate],
      refreshSeconds: 0,
    });
    const anchorFor = async (certificate: Uint8Array) =>
      (await askFor(port, { certificate })).anchors.map((anchor) => anchor.source.name);
    expect(await anchorFor(signer.certificate)).toEqual([
      'A listed root (Adobe Approved Trust List)',
    ]);
    const underOther = await testSignerUnder(other);
    expect(await anchorFor(underOther.certificate)).toEqual([
      'Another root (Adobe Approved Trust List)',
    ]);
    // The third file is older than the second: the second stays.
    expect(await anchorFor(underOther.certificate)).toEqual([
      'Another root (Adobe Approved Trust List)',
    ]);
    expect(next).toBe(3);
  });

  test('replaces an older one in the cache, whatever the cache says of it', async () => {
    const publisher = await createTestAdobePublisher();
    const fileOf = (entry: TestAdobeTrustListEntry, hoursAgo: number) =>
      writeTestAdobeFile({
        engine,
        signer: publisher,
        attachments: [
          { name: 'SecuritySettings.xml', data: securitySettingsOf([entry], 'adobe/approved') },
        ],
        signedAt: new Date(Date.now() - hoursAgo * 3600 * 1000),
      });
    const older = await fileOf({ certificate: root.certificate }, 120);
    // The newer file takes the root away.
    const newer = await fileOf({ certificate: root.certificate, importAction: 3 }, 24);
    for (const refreshedAt of ['9999-01-01T00:00:00.000Z', new Date().toISOString()]) {
      const cache = memoryTrustListCache();
      await cache.keepNewer({
        list: 'adobe/approved',
        bytes: older,
        sequence: null,
        issuedAt: '9999-01-01T00:00:00.000Z',
        refreshedAt,
      });
      const fetched: string[] = [];
      const port = adobeTrustLists({
        fetch: async (list) => {
          fetched.push(list);
          if (list === 'adobe/approved') return newer;
          throw new Error('no digest');
        },
        engine,
        cache,
        lists: ['adobe/approved'],
        publishers: [publisher.certificate],
        refreshSeconds: refreshedAt.startsWith('9999') ? undefined : 0,
      });
      expect(
        (await askFor(port, { certificate: signer.certificate })).anchors,
        refreshedAt,
      ).toEqual([]);
      expect(fetched).toContain('adobe/approved');
    }
  });

  test('answers one check from one version, also when a newer one lands during it', async () => {
    const publisher = await createTestAdobePublisher();
    const other = await testAuthority('Another root');
    const fileOf = (certificate: Uint8Array, hoursAgo: number) =>
      writeTestAdobeFile({
        engine,
        signer: publisher,
        attachments: [
          {
            name: 'SecuritySettings.xml',
            data: securitySettingsOf([{ certificate }], 'adobe/approved'),
          },
        ],
        signedAt: new Date(Date.now() - hoursAgo * 3600 * 1000),
      });
    const served = [await fileOf(root.certificate, 2), await fileOf(other.certificate, 1)];
    let next = 0;
    const port = adobeTrustLists({
      fetch: async (list) => {
        if (list.endsWith('.sha256')) throw new Error('no digest');
        return served[Math.min(next++, served.length - 1)]!;
      },
      engine,
      lists: ['adobe/approved'],
      publishers: [publisher.certificate],
      refreshSeconds: 0,
    });
    const underOther = await testSignerUnder(other);
    const check = {};
    const trusted = async (certificate: Uint8Array, within: object) =>
      (await askFor(port, { certificate, check: within })).anchors.length > 0;
    expect(await trusted(signer.certificate, check)).toBe(true);
    // A refresh is due on every request; the check keeps the file its first request got.
    expect(await trusted(underOther.certificate, check)).toBe(false);
    expect(await trusted(signer.certificate, check)).toBe(true);
    expect(await trusted(underOther.certificate, {})).toBe(true);
  });
});

describe('Adobe’s files checked on a server', () => {
  test('answer from a snapshot as from the file, without the publisher checked here', async () => {
    const file = await createTestAdobeTrustList({
      engine,
      entries: [{ certificate: root.certificate, certifiedDocuments: true }],
    });
    const snapshot = await readAdobeTrustList(file.bytes, {
      list: 'adobe/approved',
      engine,
      publishers: file.publishers,
    });
    expect(snapshot.failed).toEqual([]);
    const served = JSON.parse(JSON.stringify(snapshot));
    const asked: string[] = [];
    const port = trustList(async (list) => (asked.push(list), served), {
      lists: ['adobe/approved'],
    });
    const [anchor] = (await askFor(port, { certificate: signer.certificate })).anchors;
    expect(anchor).toMatchObject({
      uses: ['signatures', 'certification', 'timestamps'],
      source: { kind: 'adobe-approved', publisherChecked: false },
    });
    expect(asked).toEqual(['adobe/approved']);
  });

  test('a snapshot port answers from the EU’s lists alone unless told otherwise', async () => {
    const asked: string[] = [];
    const port = trustList(async (list) => {
      asked.push(list);
      return { version: 1, lists: [], failed: [] };
    });
    await askFor(port, { certificate: signer.certificate });
    expect(asked.filter((list) => list.startsWith('adobe/'))).toEqual([]);
  });

  test('a snapshot file past maxAgeSeconds is a gap', async () => {
    const publisher = await createTestAdobePublisher();
    const bytes = await writeTestAdobeFile({
      engine,
      signer: publisher,
      attachments: [
        {
          name: 'SecuritySettings.xml',
          data: securitySettingsOf([{ certificate: root.certificate }], 'adobe/eu'),
        },
      ],
      signedAt: new Date(Date.now() - 2 * 3600 * 1000),
    });
    const snapshot = await readAdobeTrustList(bytes, {
      list: 'adobe/eu',
      engine,
      publishers: [publisher.certificate],
    });
    const port = trustList(snapshot, { lists: ['adobe/eu'], maxAgeSeconds: 3600 });
    expect((await askFor(port, { certificate: signer.certificate })).missing).toEqual([
      {
        source: { kind: 'trust-list', name: 'Adobe EU Trusted Lists', list: 'adobe/eu' },
        reason: 'out-of-date',
        detail: expect.any(String),
      },
    ]);
  });

  test.each([
    [
      'has expired',
      { notAfter: '2020-01-01T00:00:00.000Z' },
      'expired at 2020-01-01T00:00:00.000Z',
    ],
    [
      'is not valid yet',
      { notBefore: '9999-01-01T00:00:00.000Z' },
      'is valid only from 9999-01-01T00:00:00.000Z',
    ],
  ])('a file whose signing certificate %s is a gap, never a source', async (_, validity, words) => {
    const file = await createTestAdobeTrustList({
      engine,
      entries: [{ certificate: root.certificate }],
    });
    const snapshot = await readAdobeTrustList(file.bytes, {
      list: 'adobe/approved',
      engine,
      publishers: file.publishers,
    });
    const [record] = snapshot.lists;
    expect(Date.parse(record!.publisher.notBefore)).toBeLessThan(Date.now());
    expect(Date.parse(record!.publisher.notAfter)).toBeGreaterThan(Date.now());
    const options = { lists: ['adobe/approved' as const] };
    expect(
      (await askFor(trustList(snapshot, options), { certificate: signer.certificate })).anchors,
    ).toHaveLength(1);
    const port = trustList(
      { ...snapshot, lists: [{ ...record!, publisher: { ...record!.publisher, ...validity } }] },
      options,
    );
    const answer = await askFor(port, { certificate: signer.certificate });
    expect(answer.anchors).toEqual([]);
    expect(answer.missing).toEqual([
      {
        source: { kind: 'trust-list', name: 'Adobe Approved Trust List', list: 'adobe/approved' },
        reason: 'not-authentic',
        detail: `the certificate that signed this file ${words}`,
      },
    ]);
  });

  test('a file the server refused is named in the snapshot, with its reason', async () => {
    const file = await createTestAdobeTrustList({
      engine,
      entries: [{ certificate: root.certificate }],
    });
    const snapshot = await readAdobeTrustList(file.bytes, { list: 'adobe/approved', engine });
    expect(snapshot).toEqual({
      version: 1,
      lists: [],
      failed: [{ list: 'adobe/approved', reason: 'not-authentic', detail: expect.any(String) }],
    });
    const port = trustList(snapshot, { lists: ['adobe/approved'] });
    expect((await askFor(port, { certificate: signer.certificate })).missing).toMatchObject([
      { source: { name: 'Adobe Approved Trust List' }, reason: 'not-authentic' },
    ]);
  });
});
