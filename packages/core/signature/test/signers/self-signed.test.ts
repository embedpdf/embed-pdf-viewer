/**
 * Reading a certificate's subject: each part by name, however its text is encoded, `null` for a
 * part the subject doesn't have, and the first one of a part it gives twice.
 */
import { describe, expect, test } from 'vitest';

import { OID } from '../../src/cms/oids';
import { certificateCommonName, certificateSubject, createTestSigner } from '../../src/index';
import { holderNameOf } from '../../src/signers/self-signed';
import { createIdentity } from '../helpers/pki';

const NO_PARTS = {
  commonName: null,
  organization: null,
  organizationalUnit: null,
  country: null,
  locality: null,
  email: null,
  serialNumber: null,
};

describe('certificateSubject', () => {
  test('reads every part of the subject by name, however its text is encoded', async () => {
    const { certificate } = await createIdentity({
      commonName: 'Ada Lovelace',
      subject: [
        { type: OID.organizationName, value: 'Acme Ltd' },
        { type: OID.organizationalUnitName, value: 'Legal' },
        { type: OID.countryName, value: 'GB', encoding: 'printable' },
        { type: OID.localityName, value: 'London', encoding: 'printable' },
        { type: OID.emailAddress, value: 'ada@acme.example', encoding: 'ia5' },
        { type: OID.nameSerialNumber, value: '12345678', encoding: 'printable' },
      ],
    });
    expect(certificateSubject(certificate)).toEqual({
      commonName: 'Ada Lovelace',
      organization: 'Acme Ltd',
      organizationalUnit: 'Legal',
      country: 'GB',
      locality: 'London',
      email: 'ada@acme.example',
      serialNumber: '12345678',
    });
  });

  test('a part the subject does not have is null', async () => {
    const signer = await createTestSigner({ commonName: 'Only a common name' });
    expect(certificateSubject(signer.certificate)).toEqual({
      ...NO_PARTS,
      commonName: 'Only a common name',
    });

    const { certificate } = await createIdentity({
      subject: [{ type: OID.organizationName, value: 'Acme Ltd' }],
    });
    expect(certificateSubject(certificate)).toEqual({ ...NO_PARTS, organization: 'Acme Ltd' });
  });

  test('a part without text is null, as one that is not there', async () => {
    const { certificate } = await createIdentity({
      commonName: '',
      subject: [{ type: OID.organizationName, value: 'Acme Ltd' }],
    });
    expect(certificateSubject(certificate).commonName).toBeNull();
  });

  test('a part the subject gives twice is the first one', async () => {
    const { certificate } = await createIdentity({
      commonName: 'Acme Ltd',
      subject: [
        { type: OID.organizationalUnitName, value: 'Legal' },
        { type: OID.organizationalUnitName, value: 'Contracts' },
      ],
    });
    expect(certificateSubject(certificate).organizationalUnit).toBe('Legal');
  });

  test("`serialNumber` is the subject's own, not the certificate's serial number", async () => {
    const { certificate } = await createIdentity({
      commonName: 'Acme Ltd',
      subject: [{ type: OID.nameSerialNumber, value: 'NTRGB-12345678', encoding: 'printable' }],
    });
    expect(certificateSubject(certificate).serialNumber).toBe('NTRGB-12345678');

    // Every certificate has a serial number of its own, and it is not read as the subject's.
    const plain = await createIdentity({ commonName: 'Acme Ltd' });
    expect(certificateSubject(plain.certificate).serialNumber).toBeNull();
  });

  test('throws for bytes that are not a certificate', () => {
    expect(() => certificateSubject(new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x05]))).toThrow();
  });
});

describe('certificateCommonName', () => {
  test("is the subject's common name, or null when it has none", async () => {
    const named = await createIdentity({
      commonName: 'Ada Lovelace',
      subject: [{ type: OID.organizationName, value: 'Acme Ltd' }],
    });
    expect(certificateCommonName(named.certificate)).toBe('Ada Lovelace');

    const unnamed = await createIdentity({
      subject: [{ type: OID.organizationName, value: 'Acme Ltd' }],
    });
    expect(certificateCommonName(unnamed.certificate)).toBeNull();
  });
});

describe('holderNameOf', () => {
  test('is the common name, the organization without one, and null without either', async () => {
    const person = await createIdentity({
      commonName: 'Ada Lovelace',
      subject: [{ type: OID.organizationName, value: 'Acme Ltd' }],
    });
    expect(holderNameOf(person.certificate)).toBe('Ada Lovelace');

    const company = await createIdentity({
      subject: [
        { type: OID.countryName, value: 'GB', encoding: 'printable' },
        { type: OID.organizationName, value: 'Acme Ltd' },
      ],
    });
    expect(holderNameOf(company.certificate)).toBe('Acme Ltd');

    const nameless = await createIdentity({
      subject: [{ type: OID.countryName, value: 'GB', encoding: 'printable' }],
    });
    expect(holderNameOf(nameless.certificate)).toBeNull();
  });
});
