/**
 * A verdict judged with unsaved edits says two things: `summary` is what the file a save writes
 * will say, and `persistedSummary` what the loaded file says. A save can break a signature only
 * when the second one isn't `invalid`: a changed signed byte, a forbidden change already in the
 * file and a withdrawn certificate are invalid in both, whatever is unsaved.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLocalEngine } from '@embedpdf/engine';
import type { DocumentHandle, Engine } from '@embedpdf/engine-core/runtime';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import { certificateFromDer } from '../src/cms/parse';
import {
  createTestCertificateAuthority,
  createTestSigner,
  documentVerdict,
  sign,
  validateSignatures,
  type TestSigner,
} from '../src/index';
import { revocationAddresses } from '../src/revocation/addresses';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, '..', '..', '..', 'engine', 'main', 'test', 'fixtures');
const FIELD = { kind: 'fqn', name: 'sig' } as const;
const HOUR = 3600 * 1000;
/** The name the file states for the signer: text inside the signed bytes. */
const STATED_NAME = 'Ada Lovelace';
const workingCopy = { until: 'working-copy' } as const;

describe('unsaved edits and the loaded file', () => {
  let engine: Engine;
  let base: Uint8Array;
  let signer: TestSigner;
  let opened = 0;

  beforeAll(async () => {
    engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
    base = new Uint8Array(await readFile(resolve(fixtures, 'unsigned_sigfield.pdf')));
    signer = await createTestSigner({ commonName: 'Unsaved edits' });
  });
  afterAll(async () => {
    await engine.destroy();
  });

  const trust = { anchors: async () => [signer.certificate] };

  async function withDocument<T>(
    bytes: Uint8Array,
    body: (doc: DocumentHandle) => Promise<T>,
  ): Promise<T> {
    const doc = await engine.open(
      { kind: 'bytes', id: `unsaved-edits-${opened++}`, bytes },
      { scope: ['*'] },
    );
    try {
      return await body(doc);
    } finally {
      await doc.close();
    }
  }

  const firstPage = async (doc: DocumentHandle) => (await doc.pages.list()).pages[0]!;

  /** An edit an approval signature permits: a comment. */
  async function addComment(doc: DocumentHandle): Promise<void> {
    const page = await firstPage(doc);
    await doc.page(page.ref).annotations.create({
      subtype: 'text',
      rect: { x: 40, y: 40, width: 20, height: 20 },
      contents: 'Looks good to us.',
    } as never);
  }

  /** An edit an approval signature forbids: a new form field. */
  async function addField(doc: DocumentHandle, name = 'purchase_order'): Promise<void> {
    const page = await firstPage(doc);
    await doc.forms.create({
      kind: 'text',
      name,
      widgets: [{ page: page.ref, rect: { x: 40, y: 80, width: 120, height: 20 } }],
    } as never);
  }

  /** The fixture, signed once, as a file. */
  const signedFile = () =>
    withDocument(base, async (doc) => {
      await sign(doc, { field: FIELD, key: signer, signer: { name: STATED_NAME } });
      return new Uint8Array(await doc.download());
    });

  test('a failed analysis cannot establish full coverage of the file or working copy', async () => {
    const changed = await withDocument(await signedFile(), async (doc) => {
      await addComment(doc);
      return new Uint8Array(await doc.download());
    });
    await withDocument(changed, async (doc) => {
      const before = documentVerdict(await validateSignatures(doc, { trust }))!;
      expect(before.coverage.last.modifications.laterRevisions).toBe(1);
      expect(before.coverage.complete).toBe(false);

      const analyze = vi
        .spyOn(doc.signatures!, 'analyze')
        .mockRejectedValue(new Error('unavailable'));
      try {
        for (const until of ['persisted', 'working-copy'] as const) {
          const verdict = documentVerdict(await validateSignatures(doc, { trust, until }))!;
          expect(verdict.summary).toBe('indeterminate');
          expect(verdict.coverage.complete).toBe(false);
        }
      } finally {
        analyze.mockRestore();
      }
    });
  });

  test('an edit the signature permits: valid in both', async () => {
    await withDocument(await signedFile(), async (doc) => {
      await addComment(doc);
      const [verdict] = await validateSignatures(doc, { trust, ...workingCopy });
      expect(verdict).toMatchObject({
        summary: 'valid',
        persistedSummary: 'valid',
        invalidationPredicted: false,
        shownSummary: 'valid',
        modifications: { verdict: 'permitted', basis: 'working-copy' },
      });
    });
  });

  test('an edit the signature forbids: invalid once saved, valid in the file', async () => {
    await withDocument(await signedFile(), async (doc) => {
      await addField(doc);
      const [verdict] = await validateSignatures(doc, { trust, ...workingCopy });
      expect(verdict).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'valid',
        invalidationPredicted: true,
        shownSummary: 'valid',
        integrity: 'valid',
        modifications: { verdict: 'forbidden', basis: 'working-copy' },
      });

      // A signer nobody vouches for holds in the file just the same.
      const [untrusted] = await validateSignatures(doc, workingCopy);
      expect(untrusted).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'valid-untrusted',
        invalidationPredicted: true,
        shownSummary: 'valid-untrusted',
      });

      // The loaded bytes alone: the edit is not part of the question, and the two agree.
      const [loaded] = await validateSignatures(doc, { trust });
      expect(loaded).toMatchObject({
        summary: 'valid',
        persistedSummary: 'valid',
        invalidationPredicted: false,
        shownSummary: 'valid',
        modifications: { verdict: 'unchanged', basis: 'persisted' },
      });
    });
  });

  test('a changed signed byte: invalid in both, whatever is unsaved', async () => {
    const changed = await signedFile();
    const at = new TextDecoder('latin1').decode(changed).indexOf(STATED_NAME);
    expect(at).toBeGreaterThan(0);
    changed[at] = 'B'.charCodeAt(0);

    await withDocument(changed, async (doc) => {
      const invalid = {
        summary: 'invalid',
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        shownSummary: 'invalid',
        integrity: 'invalid',
      };
      expect((await validateSignatures(doc, { trust, ...workingCopy }))[0]).toMatchObject({
        ...invalid,
        modifications: { basis: 'persisted' },
      });

      await addComment(doc);
      expect((await validateSignatures(doc, { trust, ...workingCopy }))[0]).toMatchObject({
        ...invalid,
        modifications: { verdict: 'permitted', basis: 'working-copy' },
      });

      await addField(doc);
      expect((await validateSignatures(doc, { trust, ...workingCopy }))[0]).toMatchObject({
        ...invalid,
        modifications: { verdict: 'forbidden', basis: 'working-copy' },
      });
    });
  });

  test('a forbidden change saved in the file: invalid in both, whatever is unsaved', async () => {
    const saved = await withDocument(await signedFile(), async (doc) => {
      await addField(doc);
      return new Uint8Array(await doc.download());
    });

    await withDocument(saved, async (doc) => {
      const invalid = {
        summary: 'invalid',
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        shownSummary: 'invalid',
        integrity: 'valid',
      };
      expect((await validateSignatures(doc, { trust, ...workingCopy }))[0]).toMatchObject({
        ...invalid,
        modifications: { verdict: 'forbidden', basis: 'persisted' },
      });

      await addComment(doc);
      expect((await validateSignatures(doc, { trust, ...workingCopy }))[0]).toMatchObject({
        ...invalid,
        modifications: { verdict: 'forbidden', basis: 'working-copy' },
      });
    });
  });

  test('a forbidden change in the file, taken back and not saved: invalid in the file only', async () => {
    const saved = await withDocument(await signedFile(), async (doc) => {
      await addField(doc);
      return new Uint8Array(await doc.download());
    });

    await withDocument(saved, async (doc) => {
      const { fields } = await doc.forms.list();
      await doc.forms.delete(fields.find((each) => each.name === 'purchase_order')!.ref);
      // The other way round: a save would write a file whose signature holds again.
      const [verdict] = await validateSignatures(doc, { trust, ...workingCopy });
      expect(verdict).toMatchObject({
        summary: 'valid',
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        shownSummary: 'invalid',
        modifications: { verdict: 'permitted', basis: 'working-copy', undone: true },
      });
    });
  });

  test('a withdrawn certificate: invalid in both, whatever is unsaved', async () => {
    const authority = await createTestCertificateAuthority({ commonName: 'the authority' });
    const issued = await authority.issueSigner({ commonName: 'Ada' });
    const anchors = { anchors: async () => [authority.certificate] };

    const withdrawn = await withDocument(base, async (doc) => {
      await sign(doc, { field: FIELD, key: issued });
      authority.revoke(issued, { at: new Date(Date.now() - HOUR) });
      const url = revocationAddresses(certificateFromDer(issued.certificate)).crl[0]!;
      await doc.signatures!.addValidationInfo({
        crls: [await authority.revocation.fetch({ kind: 'crl', url })],
      });
      return new Uint8Array(await doc.download());
    });

    await withDocument(withdrawn, async (doc) => {
      const invalid = {
        summary: 'invalid',
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        shownSummary: 'invalid',
        integrity: 'valid',
        trust: 'trusted',
        revocation: 'revoked',
      };
      expect((await validateSignatures(doc, { trust: anchors, ...workingCopy }))[0]).toMatchObject(
        invalid,
      );

      await addComment(doc);
      expect((await validateSignatures(doc, { trust: anchors, ...workingCopy }))[0]).toMatchObject({
        ...invalid,
        modifications: { verdict: 'permitted', basis: 'working-copy' },
      });
    });
  });

  test('an earlier signature: the file is judged on its own later revisions', async () => {
    const twice = await withDocument(await signedFile(), async (doc) => {
      // A new signature field after an approval signature is permitted, and so is signing it.
      const page = await firstPage(doc);
      await doc.forms.create({
        kind: 'signature',
        name: 'sig2',
        widget: { page: page.ref, rect: { x: 300, y: 672, width: 200, height: 70 } },
      } as never);
      await sign(doc, { field: { kind: 'fqn', name: 'sig2' }, key: signer });
      return new Uint8Array(await doc.download());
    });

    await withDocument(twice, async (doc) => {
      await addField(doc);
      const verdicts = await validateSignatures(doc, { trust, ...workingCopy });
      expect(verdicts).toHaveLength(2);
      for (const verdict of verdicts) {
        expect(verdict).toMatchObject({
          summary: 'invalid',
          persistedSummary: 'valid',
          invalidationPredicted: true,
          shownSummary: 'valid',
          modifications: { verdict: 'forbidden', basis: 'working-copy' },
        });
      }
    });
  });

  test('the loaded file costs one more analysis, and only where unsaved edits were judged', async () => {
    const twice = await withDocument(await signedFile(), async (doc) => {
      const page = await firstPage(doc);
      await doc.forms.create({
        kind: 'signature',
        name: 'sig2',
        widget: { page: page.ref, rect: { x: 300, y: 672, width: 200, height: 70 } },
      } as never);
      await sign(doc, { field: { kind: 'fqn', name: 'sig2' }, key: signer });
      return new Uint8Array(await doc.download());
    });

    await withDocument(twice, async (doc) => {
      const analyze = vi.spyOn(doc.signatures!, 'analyze');
      const asked = () => analyze.mock.calls.map(([input]) => input.until);

      // Nothing unsaved: each signature is analyzed once, and that answer is the file's.
      await validateSignatures(doc, { trust, ...workingCopy });
      expect(asked()).toEqual(['working-copy', 'working-copy']);

      // Unsaved edits: the first signature has a later revision in the file to judge. The
      // second seals the file's last revision, so the file's answer for it takes no analysis.
      analyze.mockClear();
      await addComment(doc);
      await validateSignatures(doc, { trust, ...workingCopy });
      expect(asked()).toEqual(['working-copy', 'persisted', 'working-copy']);
      analyze.mockRestore();
    });
  });
});
