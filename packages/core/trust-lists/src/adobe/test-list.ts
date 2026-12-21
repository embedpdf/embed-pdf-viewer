/**
 * Files in the shape of Adobe's, made on the spot: a one-page PDF with the list attached,
 * certified with a throwaway key, so tests and examples need no network and no file of Adobe's.
 * Never trust one outside a test: its keys are made here and kept nowhere.
 */
import { createTestCertificateAuthority, sign, type TestSigner } from '@embedpdf/core-signature';
import type { LocalEngine } from '@embedpdf/engine-core/runtime';

import { sha256Of, toBase64 } from '../bytes';
import { digestList, type AdobeTrustListName } from '../names';

/** An entry of a test file. */
export interface TestAdobeTrustListEntry {
  /** The certificate (DER). */
  certificate: Uint8Array;
  /** `1` or `2` to add it, `3` to take it away. Default `1`. */
  importAction?: 1 | 2 | 3;
  /** A path may end at it. Default `true`. */
  root?: boolean;
  /** It may vouch for a certified document's certifier. Default `false`. */
  certifiedDocuments?: boolean;
  /** The policies (OIDs) a certificate under it must be issued under. Default: any. */
  certificatePolicies?: readonly string[];
  /** Only the signer's certificate must name one of them. Default `false`. */
  nonExplicitProcessing?: boolean;
  /** The country, for Adobe's copy of the EU's lists. Default: none. */
  country?: string;
}

export interface CreateTestAdobeTrustListOptions {
  /** The engine the file is written with. */
  engine: LocalEngine;
  entries: readonly TestAdobeTrustListEntry[];
  /** Which of Adobe's files it stands for. Default `'adobe/approved'`. */
  list?: AdobeTrustListName;
}

export interface TestAdobeTrustList {
  list: AdobeTrustListName;
  /** The file. */
  bytes: Uint8Array;
  /** The certificate that signed it (DER), to pass as `publishers`. */
  publishers: Uint8Array[];
  /** Answers the file's name and its `.sha256`, as a route would. */
  fetch: (list: string) => Promise<Uint8Array>;
}

/** A file in the shape of one of Adobe's, certified with a test key. */
export async function createTestAdobeTrustList(
  options: CreateTestAdobeTrustListOptions,
): Promise<TestAdobeTrustList> {
  const list = options.list ?? 'adobe/approved';
  const publisher = await createTestAdobePublisher();
  const bytes = await writeTestAdobeFile({
    engine: options.engine,
    signer: publisher,
    attachments: [
      { name: 'SecuritySettings.xml', data: securitySettingsOf(options.entries, list) },
    ],
  });
  const digest = new TextEncoder().encode(await sha256Of(bytes));
  return {
    list,
    bytes,
    publishers: [publisher.certificate],
    fetch: async (asked) => {
      if (asked === list) return bytes.slice();
      if (asked === digestList(list)) return digest.slice();
      throw new Error(`the test file is ${list}, not ${asked}`);
    },
  };
}

/** A signer in the place of Adobe's: issued by a test authority, its chain carried with it. */
export async function createTestAdobePublisher(): Promise<TestSigner> {
  const authority = await createTestCertificateAuthority({
    commonName: 'Test document services CA',
  });
  return authority.issueSigner({ commonName: 'Test document service' });
}

/** The security settings `entries` make, as Adobe writes them. */
export function securitySettingsOf(
  entries: readonly TestAdobeTrustListEntry[],
  list: AdobeTrustListName,
): Uint8Array {
  const flag = (value: boolean) => (value ? '1' : '0');
  const source = list === 'adobe/approved' ? 'AATL' : 'EUTL';
  const identities = entries.map((entry) => {
    const policies = entry.certificatePolicies?.length
      ? `<CertificatePolicies>${entry.certificatePolicies.map((oid) => `<OID>${oid}</OID>`).join('')}</CertificatePolicies>`
      : '';
    const country = entry.country ? `<Country>${entry.country}</Country>` : '';
    return [
      '\t\t<Identity>',
      `<ImportAction>${entry.importAction ?? 1}</ImportAction>`,
      `<Certificate>${toBase64(entry.certificate)}</Certificate>`,
      `<Trust><Root>${flag(entry.root ?? true)}</Root>`,
      `<CertifiedDocuments>${flag(entry.certifiedDocuments ?? false)}</CertifiedDocuments>`,
      '<DynamicContent>0</DynamicContent><JavaScript>0</JavaScript>',
      '<SystemOperations><CrossDomain>0</CrossDomain><ExternalStream>0</ExternalStream>',
      '<SilentPrint>0</SilentPrint><WebLink>0</WebLink><DataInjection>0</DataInjection>',
      '<ScriptInjection>0</ScriptInjection></SystemOperations></Trust>',
      `<PolicyRestrictions>${policies}<NonExplicitProcessing>${flag(entry.nonExplicitProcessing ?? false)}</NonExplicitProcessing></PolicyRestrictions>`,
      `<Identification>${country}<Source>${source}</Source></Identification>`,
      '</Identity>',
    ].join('');
  });
  const text = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<SecuritySettings>',
    '\t<TrustedIdentities>',
    ...identities,
    '\t</TrustedIdentities>',
    '</SecuritySettings>',
    '',
  ].join('\n');
  return new TextEncoder().encode(text);
}

/**
 * A one-page PDF with `attachments`, signed by `signer`: a certification that allows no change,
 * unless `certify` is false. The signature says it was made at `signedAt`, now by default.
 */
export async function writeTestAdobeFile(input: {
  engine: LocalEngine;
  signer: TestSigner;
  attachments: readonly { name: string; data: Uint8Array }[];
  certify?: boolean;
  signedAt?: Date;
}): Promise<Uint8Array> {
  const doc = await input.engine.open({ kind: 'bytes', bytes: onePagePdf() });
  try {
    for (const attachment of input.attachments) {
      await doc.attachments.create({
        data: attachment.data,
        name: attachment.name,
        mimeType: 'text/xml',
      });
    }
    await sign(doc, {
      field: { kind: 'fqn', name: SIGNATURE_FIELD },
      key: input.signer,
      ...(input.certify === false ? {} : { certify: { permission: 1 } }),
      ...(input.signedAt ? { signer: { signedAt: input.signedAt } } : {}),
    });
    return await doc.download();
  } finally {
    await doc.close();
  }
}

const SIGNATURE_FIELD = 'Certification';

/** A one-page PDF with an empty signature field, as plain bytes. */
function onePagePdf(): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] /SigFlags 3 >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R] >>',
    `<< /Type /Annot /Subtype /Widget /FT /Sig /T (${SIGNATURE_FIELD}) /Rect [0 0 0 0] /F 132 /P 3 0 R >>`,
  ];
  let text = '%PDF-1.7\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(text.length);
    text += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) text += `${String(offset).padStart(10, '0')} 00000 n \n`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(text);
}
