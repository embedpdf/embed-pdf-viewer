import { describe, expect, test } from 'vitest';
import {
  buildDetachedCms,
  combineTrust,
  createTestCertificateAuthority,
  trustedCertificates,
  validateChain,
  type TestSigner,
} from '@embedpdf/core-signature';

import { createTestTrustList, euTrustedLists } from '../src/eu';

const digest = new Uint8Array(32).map((_, i) => (i * 7 + 3) & 0xff);

function signatureBy(signer: TestSigner, carried: Uint8Array[] = []): Promise<Uint8Array> {
  return buildDetachedCms({
    digest,
    hash: 'sha256',
    profile: 'cades-b',
    signer: { ...signer, certificateChain: [signer.certificate, ...carried] },
  });
}

describe('a signer under a service on a trusted list', () => {
  test('is trusted through the list, which names the provider, the service and the country', async () => {
    const authority = await createTestCertificateAuthority({ country: 'EE' });
    const signer = await authority.issueSigner({ commonName: 'Ada Lovelace' });
    const lists = await createTestTrustList({
      services: [
        {
          country: 'EE',
          provider: 'Test provider',
          name: 'Test qualified certificates',
          type: 'CA/QC',
          certificate: authority.certificate,
        },
      ],
    });
    const trust = euTrustedLists({ fetch: lists.fetch, publishers: lists.publishers });

    const verdict = await validateChain(await signatureBy(signer, [authority.certificate]), trust);

    expect(verdict.status).toBe('trusted');
    expect(verdict.trustedThrough).toMatchObject({
      kind: 'eu-trusted-list',
      name: 'Test provider (EU trusted list, EE)',
      country: 'EE',
      provider: 'Test provider',
      service: 'Test qualified certificates',
      serviceType: 'http://uri.etsi.org/TrstSvc/Svctype/CA/QC',
      publisherChecked: true,
    });
    expect(verdict.gaps).toEqual([]);
  });

  test('an EU authority respects a restriction the app placed on the signing key', async () => {
    const authority = await createTestCertificateAuthority({ country: 'EE' });
    const signer = await authority.issueSigner();
    const cms = await signatureBy(signer, [authority.certificate]);
    const lists = await createTestTrustList({
      services: [
        { country: 'EE', provider: 'Estonian', type: 'CA/QC', certificate: authority.certificate },
      ],
    });
    const eu = euTrustedLists({ fetch: lists.fetch, publishers: lists.publishers });
    const own = trustedCertificates([{ certificate: signer.certificate, uses: ['timestamps'] }]);

    expect((await validateChain(cms, eu)).status).toBe('trusted');
    for (const trust of [combineTrust(own, eu), combineTrust(eu, own)]) {
      expect(await validateChain(cms, trust)).toMatchObject({
        status: 'untrusted',
        problem: 'outside-limits',
        gaps: [],
      });
    }
  });

  test('from another country than its issuer is looked up on its issuer’s list', async () => {
    const authority = await createTestCertificateAuthority({ country: 'LV' });
    const signer = await authority.issueSigner();
    const lists = await createTestTrustList({
      services: [
        { country: 'EE', provider: 'Estonian', type: 'CA/QC', certificate: authority.certificate },
      ],
    });
    const asked: string[] = [];
    const trust = euTrustedLists({
      fetch: (list) => (asked.push(list), lists.fetch(list)),
      publishers: lists.publishers,
    });

    const verdict = await validateChain(await signatureBy(signer, [authority.certificate]), trust);

    // Latvia has no list here: nothing on the lists could matter, so the answer is no.
    expect(verdict.status).toBe('untrusted');
    expect(asked).toEqual(['eu/list-of-lists']);
  });
});
