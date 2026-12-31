import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { EngineErrorCode, validationInfoEntryProblem } from '@embedpdf/engine-core';
import { createLocalEngine, type DocumentHandle, type Engine } from '../src/index';

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures/signature-long-term');

/**
 * The files of `fixtures/signature-long-term` that hold validation data, as an independent
 * reader (qpdf) counts it: each stream once, the store's lists and then what only its index
 * names. Acrobat wrote the first six: lists that are objects of their own, compressed streams
 * and an index. pyHanko wrote the others: lists inside the store, with and without an index.
 */
const WITH_A_STORE = [
  'acrobat-lt.pdf',
  'acrobat-lta+acrobat-comment.pdf',
  'acrobat-lta+acrobat-timestamp.pdf',
  'acrobat-lta.pdf',
  'grow-acrobat-lta+second-signature.pdf',
  'grow-acrobat-lta+second-timestamp.pdf',
  'iso-p1+store-only.pdf',
  'iso-p1-pdf20+store-only.pdf',
  'iso-p2+store-only+timestamp-only.pdf',
  'iso-p2+store-only.pdf',
  'ours-b-t+lt-no-vri+lta.pdf',
  'ours-b-t+lt-no-vri.pdf',
  'ours-certified-p1-b-t+lt-no-vri+lta.pdf',
  'pyhanko-certified-p1-b-lta.pdf',
];
const STORED = { certificates: 5, ocspResponses: 1, crls: 1 };
const NOTHING = { certificates: 0, ocspResponses: 0, crls: 0 };

/** One DER object that no file holds. */
const NEW_LIST = Uint8Array.from([0x30, 0x05, 0x04, 0x03, 0x6e, 0x65, 0x77]);

/** A one-page PDF whose security store holds each entry in a stream of its own. */
function withStore(
  entries: readonly Uint8Array[],
  key: 'Certs' | 'OCSPs' | 'CRLs' = 'Certs',
): Uint8Array {
  const first = 4;
  const references = entries.map((_, i) => `${first + i} 0 R`).join(' ');
  const bodies: (string | Uint8Array)[][] = [
    [`<< /Type /Catalog /Pages 2 0 R /DSS << /${key} [${references}] >> >>`],
    ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'],
    ...entries.map((data) => [`<< /Length ${data.length} >>\nstream\n`, data, '\nendstream']),
  ];
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const write = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? new TextEncoder().encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  write('%PDF-1.7\n');
  bodies.forEach((parts, i) => {
    offsets.push(length);
    write(`${i + 1} 0 obj\n`);
    parts.forEach(write);
    write('\nendobj\n');
  });
  const xref = length;
  write(`xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`);
  for (const offset of offsets) write(`${String(offset).padStart(10, '0')} 00000 n \n`);
  write(`trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

describe('validation data in files Acrobat and pyHanko wrote', () => {
  let engine: Engine;
  let opened = 0;

  beforeAll(() => {
    engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
  });
  afterAll(async () => {
    await engine.destroy();
  });

  async function withDocument<T>(bytes: Uint8Array, body: (doc: DocumentHandle) => Promise<T>) {
    const doc = await engine.open({ kind: 'bytes', id: `validation-info-${opened++}`, bytes });
    try {
      return await body(doc);
    } finally {
      await doc.close();
    }
  }
  const fixture = async (file: string) => new Uint8Array(await readFile(resolve(fixtures, file)));
  const counts = async (doc: DocumentHandle) => {
    const info = await doc.signatures.getValidationInfo();
    return {
      certificates: info.certificates.length,
      ocspResponses: info.ocspResponses.length,
      crls: info.crls.length,
    };
  };

  const entryAt = (index: number) =>
    Uint8Array.from([0x30, 0x04, 0x04, 0x02, index >> 8, index & 0xff]);

  test.each([
    ['Certs', 'certificates'],
    ['OCSPs', 'ocspResponses'],
    ['CRLs', 'crls'],
  ] as const)('a store past the limit for %s refuses reads and writes', async (key, kind) => {
    const bytes = withStore(
      Array.from({ length: 2001 }, (_, i) => entryAt(i)),
      key,
    );
    await withDocument(bytes, async (doc) => {
      const error = {
        code: EngineErrorCode.PayloadTooLarge,
        details: { limit: kind, max: 2000, value: 2001 },
      };
      await expect(doc.signatures.getValidationInfo()).rejects.toMatchObject(error);
      await expect(
        doc.signatures.addValidationInfo({ [kind]: [entryAt(2000)] }),
      ).rejects.toMatchObject(error);
    });
  });

  test('only new entries count toward the limit, and a refused batch writes nothing', async () => {
    const bytes = withStore(
      Array.from({ length: 1999 }, (_, i) => entryAt(i)),
      'CRLs',
    );
    await withDocument(bytes, async (doc) => {
      const last = entryAt(1999);
      const extra = entryAt(2000);
      const batch = { certificates: [entryAt(0)], crls: [last, extra] };
      await expect(doc.signatures.addValidationInfo(batch)).rejects.toMatchObject({
        code: EngineErrorCode.PayloadTooLarge,
        details: { limit: 'crls', max: 2000, value: 2001 },
      });
      expect(await counts(doc)).toEqual({ ...NOTHING, crls: 1999 });
      const add = () => doc.signatures.addValidationInfo({ crls: [last, last, entryAt(0)] });
      expect((await add()).added).toEqual({ ...NOTHING, crls: 1 });
      expect((await add()).added).toEqual(NOTHING);
      await expect(doc.signatures.addValidationInfo({ crls: [extra] })).rejects.toMatchObject({
        code: EngineErrorCode.PayloadTooLarge,
      });
      const store = await doc.signatures.getValidationInfo();
      expect(store.crls).toHaveLength(2000);
      expect(store.crls[1999]).toEqual(last);
    });
  });

  test('a store of exactly 2000 entries is read whole', async () => {
    const count = 2000;
    // The first is larger than the buffer a read starts with.
    const large = Uint8Array.from({ length: 100_000 }, (_, i) => i & 0xff);
    const entry = (i: number) =>
      i === 0 ? large : Uint8Array.from([0x04, 0x02, i >> 8, i & 0xff]);
    const bytes = withStore(Array.from({ length: count }, (_, i) => entry(i)));

    await withDocument(bytes, async (doc) => {
      const { certificates } = await doc.signatures.getValidationInfo();
      expect(certificates).toHaveLength(2000);
      expect(Buffer.from(certificates[0]!).equals(Buffer.from(large))).toBe(true);
      expect(Array.from(certificates[1999]!)).toEqual(Array.from(entry(1999)));
    });
  });

  test('every file reads what an independent reader counts, and each entry is one DER object', async () => {
    const files = (await readdir(fixtures)).filter((file) => file.endsWith('.pdf')).sort();
    expect(files.filter((file) => WITH_A_STORE.includes(file))).toEqual(WITH_A_STORE);
    for (const file of files) {
      await withDocument(await fixture(file), async (doc) => {
        const info = await doc.signatures.getValidationInfo();
        expect(await counts(doc), file).toEqual(WITH_A_STORE.includes(file) ? STORED : NOTHING);
        for (const entry of [...info.certificates, ...info.ocspResponses, ...info.crls]) {
          expect(validationInfoEntryProblem(entry), file).toBeNull();
        }
        // What the file holds is not stored again, whatever its layout and compression.
        if (doc.security.allows('doc.sign')) {
          expect((await doc.signatures.addValidationInfo(info)).added, file).toEqual(NOTHING);
        }
      });
    }
  });

  test.each([
    ['a list that is an object of its own (Acrobat)', 'acrobat-lt.pdf'],
    ['a list inside the store (pyHanko)', 'ours-b-t+lt-no-vri.pdf'],
  ])('an entry joins %s, and the signature stays as it was', async (_layout, file) => {
    const loaded = await fixture(file);
    const saved = await withDocument(loaded, async (doc) => {
      const added = await doc.signatures.addValidationInfo({ crls: [NEW_LIST] });
      expect(added.added).toEqual({ ...NOTHING, crls: 1 });
      return doc.download();
    });
    // A revision after the loaded bytes: nothing a signature covers moved.
    expect(Buffer.from(saved.subarray(0, loaded.length)).equals(Buffer.from(loaded))).toBe(true);
    await withDocument(saved, async (doc) => {
      expect(await counts(doc)).toEqual({ ...STORED, crls: 2 });
      const info = await doc.signatures.getValidationInfo();
      expect([...info.crls[1]!]).toEqual([...NEW_LIST]);
      const analysis = await doc.signatures.analyze({ since: { signatureIndex: 0 } });
      expect(analysis.verdict).toBe('unchanged');
      expect(analysis.later).toEqual({ revisionCount: 2, undoneObjectNumbers: [] });
    });
  });
});
