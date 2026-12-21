/**
 * The throwaway certificate authority, with an authority issued under it: what that one issues
 * leads up to the first, and the first answers for it.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createLocalEngine } from '@embedpdf/engine';
import type { Engine } from '@embedpdf/engine-core/runtime';

import {
  createTestCertificateAuthority,
  sign,
  validateSignatures,
  type RevocationSource,
} from '../../src/index';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, '..', '..', '..', '..', 'engine', 'main', 'test', 'fixtures');
const field = { kind: 'fqn', name: 'sig' } as const;

describe('an authority issued under another', () => {
  let engine: Engine;
  let base: Uint8Array;

  beforeAll(async () => {
    engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
    base = new Uint8Array(await readFile(resolve(fixtures, 'unsigned_sigfield.pdf')));
  });
  afterAll(async () => {
    await engine.destroy();
  });

  test('its signers lead to the top, and the top answers for it and can withdraw it', async () => {
    const top = await createTestCertificateAuthority({ commonName: 'Top' });
    const issuing = await top.issueAuthority({ commonName: 'Issuing', organization: 'Provider' });
    const key = await issuing.issueSigner({ commonName: 'Ada Lovelace' });
    // Each authority answers at its own addresses.
    const revocation: RevocationSource = {
      fetch: (request) =>
        new URL(request.url).host.startsWith('sub.')
          ? issuing.revocation.fetch(request)
          : top.revocation.fetch(request),
    };
    const trust = { anchors: async () => [top.certificate] };

    let doc = await engine.open({ kind: 'bytes', id: 'issued-1', bytes: base }, { scope: ['*'] });
    await sign(doc, { field, key });
    const signed = new Uint8Array(await doc.download());
    await doc.close();

    doc = await engine.open({ kind: 'bytes', id: 'issued-2', bytes: signed }, { scope: ['*'] });
    try {
      const [verdict] = await validateSignatures(doc, { trust, revocation });
      expect(verdict).toMatchObject({ summary: 'valid', trust: 'trusted', revocation: 'good' });
      expect(verdict!.path).toHaveLength(3);

      top.revoke(issuing.certificate);
      const [withdrawn] = await validateSignatures(doc, { trust, revocation });
      expect(withdrawn).toMatchObject({ summary: 'invalid', revocation: 'revoked' });
    } finally {
      await doc.close();
    }
  });
});
