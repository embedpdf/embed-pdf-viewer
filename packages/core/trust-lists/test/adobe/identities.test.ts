/**
 * Reading the security settings one of Adobe's files carries: what an entry says, what makes
 * one unreadable, and what makes the whole document one this version refuses.
 */
import { beforeAll, describe, expect, test } from 'vitest';
import { createTestCertificateAuthority } from '@embedpdf/core-signature';

import { readIdentities } from '../../src/adobe/identities';
import { securitySettingsOf } from '../../src/adobe/test-list';
import { toBase64 } from '../../src/bytes';
import { ListRefused } from '../../src/xml/signature';

let first: Uint8Array;
let second: Uint8Array;

beforeAll(async () => {
  first = (await createTestCertificateAuthority({ commonName: 'First' })).certificate;
  second = (await createTestCertificateAuthority({ commonName: 'Second' })).certificate;
});

const bytes = (text: string) => new TextEncoder().encode(text);
/** Security settings with one entry, `body` in place of the usual one. */
const withEntry = (body: string) =>
  bytes(
    `<SecuritySettings><TrustedIdentities><Identity>${body}</Identity></TrustedIdentities></SecuritySettings>`,
  );
const entry = (overrides: Record<string, string> = {}) => {
  const parts: Record<string, string> = {
    ImportAction: '<ImportAction>1</ImportAction>',
    Certificate: `<Certificate>${toBase64(first)}</Certificate>`,
    Trust: '<Trust><Root>1</Root><CertifiedDocuments>0</CertifiedDocuments></Trust>',
    PolicyRestrictions:
      '<PolicyRestrictions><NonExplicitProcessing>0</NonExplicitProcessing></PolicyRestrictions>',
    Identification: '<Identification><Source>AATL</Source></Identification>',
    ...overrides,
  };
  return withEntry(Object.values(parts).join(''));
};
const refusedFor = (document: Uint8Array) => {
  try {
    readIdentities(document);
  } catch (error) {
    expect(error).toBeInstanceOf(ListRefused);
    return (error as ListRefused).reason;
  }
  throw new Error('read');
};

describe('an entry', () => {
  test('says what Acrobat may trust its certificate for', () => {
    const [record] = readIdentities(
      securitySettingsOf(
        [
          {
            certificate: first,
            root: false,
            certifiedDocuments: true,
            certificatePolicies: ['1.2.3.4', '2.5.29.32.0'],
            nonExplicitProcessing: true,
            country: 'EE',
          },
        ],
        'adobe/eu',
      ),
    );
    expect(record).toEqual({
      certificate: toBase64(first),
      root: false,
      certifiedDocuments: true,
      certificatePolicies: ['1.2.3.4', '2.5.29.32.0'],
      nonExplicitProcessing: true,
      country: 'EE',
      notUnderstood: [],
    });
  });

  test('in any order, with comments between its parts, and its certificate on several lines', () => {
    const [record] = readIdentities(
      withEntry(
        `<!-- CA: First --><Trust><CertifiedDocuments>1</CertifiedDocuments><Root>1</Root></Trust>` +
          `<Certificate>\n${toBase64(first).replace(/(.{64})/g, '$1\n')}\n</Certificate>` +
          '<ImportAction> 2 </ImportAction>',
      ),
    );
    expect(record).toMatchObject({
      certificate: toBase64(first),
      root: true,
      certifiedDocuments: true,
      notUnderstood: [],
    });
  });

  test('that takes a certificate away is left out, with every entry that adds it', () => {
    const records = readIdentities(
      securitySettingsOf(
        [{ certificate: first }, { certificate: second }, { certificate: first, importAction: 3 }],
        'adobe/approved',
      ),
    );
    expect(records.map((record) => record.certificate)).toEqual([toBase64(second)]);
  });

  test("what it says of scripts and the network isn't read", () => {
    const [record] = readIdentities(
      entry({
        Trust:
          '<Trust><Root>1</Root><CertifiedDocuments>0</CertifiedDocuments><JavaScript>1</JavaScript>' +
          '<SystemOperations><WebLink>1</WebLink><Anything>1</Anything></SystemOperations></Trust>',
      }),
    );
    expect(record!.notUnderstood).toEqual([]);
  });

  test.each([
    [
      'an import action it does not know',
      { ImportAction: '<ImportAction>4</ImportAction>' },
      'ImportAction 4',
    ],
    ['no import action', { ImportAction: '' }, 'ImportAction'],
    [
      'a certificate that is not base64',
      { Certificate: '<Certificate>not base64!</Certificate>' },
      'Certificate',
    ],
    [
      'no root mark',
      { Trust: '<Trust><CertifiedDocuments>0</CertifiedDocuments></Trust>' },
      'Root',
    ],
    [
      'a root mark that is not 0 or 1',
      { Trust: '<Trust><Root>yes</Root><CertifiedDocuments>0</CertifiedDocuments></Trust>' },
      'Root yes',
    ],
    [
      'a trust it does not know',
      {
        Trust:
          '<Trust><Root>1</Root><CertifiedDocuments>0</CertifiedDocuments><Signing>0</Signing></Trust>',
      },
      'Trust/Signing',
    ],
    ['no trust', { Trust: '' }, 'Trust'],
    ['a part it does not know', { Extra: '<Restrictions/>' }, 'Identity/Restrictions'],
    ['a part twice', { Extra: '<ImportAction>1</ImportAction>' }, 'Identity/ImportAction twice'],
    [
      'a policy that is not an object identifier',
      {
        PolicyRestrictions:
          '<PolicyRestrictions><CertificatePolicies><OID>1.x</OID></CertificatePolicies></PolicyRestrictions>',
      },
      'OID 1.x',
    ],
    [
      'a value split by a comment',
      { Trust: '<Trust><Root>1<!-- -->0</Root><CertifiedDocuments>0</CertifiedDocuments></Trust>' },
      'Root',
    ],
    [
      'an entry Adobe turned off',
      { Identification: '<Identification><Enabled>0</Enabled></Identification>' },
      'Enabled',
    ],
  ])('with %s is kept, and vouches for nobody', (_name, overrides, reason) => {
    const [record] = readIdentities(entry(overrides));
    expect(record!.notUnderstood).toContain(reason);
  });

  test('that this version cannot tell adds or takes away a certificate keeps it from every entry', () => {
    const records = readIdentities(
      withEntry(
        `<ImportAction>9</ImportAction><Certificate>${toBase64(first)}</Certificate>` +
          '<Trust><Root>1</Root><CertifiedDocuments>0</CertifiedDocuments></Trust>' +
          `</Identity><Identity><ImportAction>1</ImportAction><Certificate>${toBase64(first)}</Certificate>` +
          '<Trust><Root>1</Root><CertifiedDocuments>0</CertifiedDocuments></Trust>',
      ),
    );
    expect(records.map((record) => record.notUnderstood)).toEqual([['ImportAction 9']]);
  });
});

describe('a document this version refuses', () => {
  test.each([
    ['another root', '<Settings><TrustedIdentities/></Settings>'],
    [
      'a root in a namespace',
      '<SecuritySettings xmlns="urn:x"><TrustedIdentities/></SecuritySettings>',
    ],
    [
      'a section it does not know',
      '<SecuritySettings><TrustedIdentities/><Directories/></SecuritySettings>',
    ],
    ['no entries', '<SecuritySettings><CreationDate>2026-12-04</CreationDate></SecuritySettings>'],
    [
      'something else among the entries',
      '<SecuritySettings><TrustedIdentities><Group/></TrustedIdentities></SecuritySettings>',
    ],
    [
      'a document type',
      '<!DOCTYPE SecuritySettings><SecuritySettings><TrustedIdentities/></SecuritySettings>',
    ],
    [
      'an external entity',
      '<!DOCTYPE SecuritySettings [<!ENTITY x SYSTEM "file:///etc/hosts">]><SecuritySettings><TrustedIdentities>&x;</TrustedIdentities></SecuritySettings>',
    ],
  ])('%s', (_name, text) => {
    expect(refusedFor(bytes(text))).toBe('not-understood');
  });
});
