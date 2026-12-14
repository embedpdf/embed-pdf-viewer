/**
 * `doc.sync` reads no key at open: a page's keys are read at its first
 * need, and must be read while the page is still as the file was opened.
 * Every write kind the worker protocol has runs on one engine, and each
 * one that can be undone is undone and redone; the keys of every annotation
 * the file came with must then be the same as on an engine that wrote
 * nothing.
 *
 * The file is made to show a wrong read: two notes of one page share a
 * name (each is known by its ref), a widget shares a name with a square, a
 * redaction with a note, one annotation is written inline in its page, and
 * the same name stands on two pages. A write that changes one of them
 * before its page was read gives that page other keys.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  annotationKey,
  encodeSyncKey,
  EngineError,
  EngineErrorCode,
  isSkippedItem,
  toPageRef,
  type Annotation,
  type AnnotationBundle,
  type AnnotationRef,
  type FormBundle,
  type FormFieldRef,
  type PageRef,
  type SyncChange,
  type SyncKey,
  type WorkerJobRequest,
} from '@embedpdf/engine-core/runtime';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { clientSync, serverSync, refuse } from './helpers/syncHandles';
import { createLocalEngine, type LocalDocumentHandle, type LocalEngine } from '../src/index';
import { pdf } from './helpers/miniPdf';
import { RawAnnotationReader } from '../../services/src/features/annotations/RawAnnotationReader';
import { pagesWrittenBy } from '../../services/src/features/sync/internal/pagesWrittenBy';
import { readPageKeys } from '../../services/src/features/sync/internal/readPageKeys';

// What each write asked to read before it ran, and each page read: the
// same functions, watched.
vi.mock('../../services/src/features/sync/internal/pagesWrittenBy', async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import('../../services/src/features/sync/internal/pagesWrittenBy')
    >();
  return { pagesWrittenBy: vi.fn(original.pagesWrittenBy) };
});
vi.mock('../../services/src/features/sync/internal/readPageKeys', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../services/src/features/sync/internal/readPageKeys')>();
  return { readPageKeys: vi.fn(original.readPageKeys) };
});

const here = dirname(fileURLToPath(import.meta.url));
const protocolSource = resolve(here, '../../core/src/wire/worker-protocol.ts');

const P1 = toPageRef(3);
const P2 = toPageRef(4);
const P3 = toPageRef(5);
const FAKE_CMS = new Uint8Array([0x30, 3, 2, 1, 1]);
const NEW_LIST = Uint8Array.from([0x30, 0x05, 0x04, 0x03, 0x6e, 0x65, 0x77]);
const fqn = (name: string): FormFieldRef => ({ kind: 'fqn', name });
const box = (x: number, y: number) => ({ x, y, width: 30, height: 20 });

/**
 * Three pages, as an app may get them: a file no engine wrote. Each
 * annotation is an object of its own but one, written in its page's list.
 */
function trickyFile(links = 0): Uint8Array {
  const rect = (x: number, y: number) => `/Rect [${x} ${y} ${x + 20} ${y + 20}]`;
  const objects: Record<number, string> = {
    1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [12 0 R 20 0 R] /CO [12 0 R] /DR << /Font << /Helv 6 0 R >> >> /DA (/Helv 0 Tf 0 g) >> >>',
    2: '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Annots [7 0 R 8 0 R 9 0 R 10 0 R 11 0 R 21 0 R 13 0 R << /Type /Annot /Subtype /Square /Rect [300 300 350 350] /C [0 0 1] >>] >>',
    4: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Annots [14 0 R 15 0 R 16 0 R] >>',
    5: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Annots [17 0 R 18 0 R 19 0 R 20 0 R] >>',
    6: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    // Page 1: two notes named alike, a named note with its popup and a
    // reply, a text field whose widget shares its name with a square.
    7: `<< /Type /Annot /Subtype /Text ${rect(10, 10)} /NM (twin) /Contents (twin a) /P 3 0 R >>`,
    8: `<< /Type /Annot /Subtype /Text ${rect(40, 10)} /NM (twin) /Contents (twin b) /P 3 0 R >>`,
    9: `<< /Type /Annot /Subtype /Text ${rect(70, 10)} /NM (only) /Contents (only) /Popup 10 0 R /P 3 0 R >>`,
    10: '<< /Type /Annot /Subtype /Popup /Rect [100 10 200 60] /Parent 9 0 R /P 3 0 R >>',
    11: `<< /Type /Annot /Subtype /Text ${rect(70, 40)} /NM (reply) /Contents (reply) /IRT 9 0 R /P 3 0 R >>`,
    12: '<< /FT /Tx /T (name) /V (filled) /DA (/Helv 0 Tf 0 g) /Kids [21 0 R] >>',
    13: '<< /Type /Annot /Subtype /Square /Rect [10 140 60 190] /NM (paired) /C [1 0 0] /P 3 0 R >>',
    // Page 2: page 1's names again, each once here.
    14: `<< /Type /Annot /Subtype /Text ${rect(10, 10)} /NM (only) /Contents (only on two) /P 4 0 R >>`,
    15: '<< /Type /Annot /Subtype /Square /Rect [40 40 90 90] /C [0 1 0] /P 4 0 R >>',
    16: `<< /Type /Annot /Subtype /Text ${rect(100, 10)} /NM (twin) /Contents (twin on two) /P 4 0 R >>`,
    // Page 3: a note and a redaction named alike, a circle, a signature field.
    17: `<< /Type /Annot /Subtype /Text ${rect(10, 10)} /NM (third) /Contents (third) /P 5 0 R >>`,
    18: '<< /Type /Annot /Subtype /Redact /Rect [200 200 260 260] /NM (third) /P 5 0 R >>',
    19: '<< /Type /Annot /Subtype /Circle /Rect [40 40 90 90] /C [0 0 0] /P 5 0 R >>',
    20: '<< /Type /Annot /Subtype /Widget /FT /Sig /T (sig) /Rect [10 300 150 340] /F 4 /P 5 0 R >>',
    21: '<< /Type /Annot /Subtype /Widget /Parent 12 0 R /Rect [10 100 150 120] /NM (paired) /F 4 /P 3 0 R >>',
  };
  for (let i = 0; i < links; i++) {
    const n = 22 + i;
    objects[3] = objects[3]!.replace('/Annots [', `/Annots [${n} 0 R `);
    objects[n] =
      `<< /Type /Annot /Subtype /Link ${rect(10, 10)} /NM (link-${i}) /A << /S /URI /URI (https://example.com) >> >>`;
  }
  return pdf(objects);
}

let one: LocalEngine;
let two: LocalEngine;
let file: Uint8Array;
let artwork: Uint8Array;
/** Every annotation the file came with, widgets included. */
let fileAnnotations: Annotation[];
let annotationBundle: AnnotationBundle;
let formBundle: FormBundle;
let opened = 0;

const open = (on: LocalEngine): Promise<LocalDocumentHandle> =>
  on.open(
    { kind: 'bytes', id: `sync-keys-as-opened-${++opened}`, bytes: file.slice() },
    { sync: 'client' as const, scope: ['*'], identity: { userId: 'user', displayName: 'user' } },
  );

const annotationOf = (page: PageRef, test: (annotation: Annotation) => boolean): AnnotationRef => {
  const found = fileAnnotations.find(
    (annotation) => annotation.ref.page.objectNumber === page.objectNumber && test(annotation),
  );
  if (!found) throw new Error('the file lacks an annotation a case names');
  return found.ref;
};
const named = (page: PageRef, nm: string, contents?: string) =>
  annotationOf(
    page,
    (annotation) =>
      annotation.nm === nm && (contents === undefined || annotation.contents === contents),
  );
const widgetOf = (page: PageRef) =>
  annotationOf(page, (annotation) => annotation.subtype === 'widget');

beforeAll(async () => {
  one = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  two = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  file = trickyFile();
  artwork = new Uint8Array(await readFile(resolve(here, 'fixtures', 'signature_artwork.pdf')));

  const listing = await open(two);
  fileAnnotations = [];
  for (const page of [P1, P2, P3]) {
    fileAnnotations.push(...(await listing.page(page).annotations.list()).annotations);
  }
  fileAnnotations.push(...(await listing.forms.list()).widgets);
  annotationBundle = await listing.annotations.export();
  formBundle = await listing.forms.export({ fields: [fqn('name')] });
  await listing.close();
});

afterAll(async () => {
  await one.destroy();
  await two.destroy();
});

beforeEach(() => {
  vi.mocked(pagesWrittenBy).mockClear();
  vi.mocked(readPageKeys).mockClear();
});

/** The records `write` sends, written on another copy of the file. */
async function recordsOf(write: Write): Promise<SyncChange> {
  const source = await open(two);
  const changes: SyncChange[] = [];
  clientSync(source).onChange((change) => {
    changes.push(change);
  });
  await write(source);
  await new Promise((done) => setTimeout(done, 0));
  await source.close();
  expect(changes).toHaveLength(1);
  return changes[0]!;
}

/** Records that delete the first twin, written on another copy of the file. */
const deleteTwin = () =>
  recordsOf((doc) => doc.page(P1).annotations.delete(named(P1, 'twin', 'twin a')));

/** The key of each annotation the file came with, as `doc` names it now. */
async function fileKeys(doc: LocalDocumentHandle): Promise<Array<[string, string | null]>> {
  const keys: Array<[string, string | null]> = [];
  for (const { ref } of fileAnnotations) {
    const key = await doc.sync.keyOf(ref);
    keys.push([annotationKey(ref), key && encodeSyncKey(key)]);
  }
  return keys;
}

type WriteKind = Extract<WorkerJobRequest, { effect: 'write' | 'contentWrite' }>['kind'];

/** A write of one kind, on a document that has done nothing yet. */
type Write = (doc: LocalDocumentHandle) => Promise<unknown>;

/** Worker jobs the public handle does not yet send. Check their declared page sets directly. */
interface NeverSent {
  readonly neverSent: string;
  readonly pages?: readonly PageRef[];
  readonly request: object;
}

/**
 * One or more writes for every write kind of the worker protocol. A kind
 * the protocol gains needs its entry here: the type and the test both say
 * so.
 */
const WRITES: Record<WriteKind, readonly Write[] | NeverSent> = {
  'signatures.complete': [
    async (doc) => {
      const prepared = await doc.signatures.prepare({ field: fqn('sig') });
      return doc.signatures.complete({
        signingId: prepared.signingId,
        expectedVersion: prepared.expectedVersion,
        cms: FAKE_CMS,
      });
    },
  ],
  'signatures.addValidationInfo': [(doc) => doc.signatures.addValidationInfo({ crls: [NEW_LIST] })],
  'metadata.update': [(doc) => doc.metadata.update({ title: 'changed' })],
  'metadata.updateCustom': [(doc) => doc.metadata.custom.update({ Probe: 'changed' })],
  'annotations.create': [
    (doc) =>
      doc.page(P2).annotations.create({ subtype: 'text', rect: box(200, 10), nm: 'one more' }),
    (doc) => doc.page(P1).annotations.create({ subtype: 'square', rect: box(200, 200) }),
  ],
  'annotations.update': [
    (doc) => doc.page(P1).annotations.update(named(P1, 'twin', 'twin a'), { nm: 'renamed' }),
    (doc) => doc.page(P1).annotations.update(named(P1, 'only'), { contents: 'changed' }),
  ],
  'document.apply': [
    (doc) => doc.apply({ ops: [{ type: 'annotations.delete', ref: named(P1, 'twin', 'twin a') }] }),
    (doc) =>
      doc.apply({
        ops: [
          { type: 'annotations.update', ref: named(P1, 'twin', 'twin b'), patch: { nm: 'b' } },
          { type: 'annotations.delete', ref: named(P3, 'third', 'third') },
        ],
      }),
    (doc) =>
      doc.apply({
        ops: [{ type: 'annotations.copy', refs: [named(P1, 'twin', 'twin a')], page: P2 }],
      }),
    (doc) => doc.apply({ ops: [{ type: 'forms.deleteWidget', widget: widgetOf(P1) }] }),
    (doc) => doc.apply({ ops: [{ type: 'pages.delete', pages: [P1] }] }),
    async (doc) => {
      const { meta } = await doc.page(P1).annotations.delete(named(P1, 'twin', 'twin a'));
      return doc.apply({ undoOf: meta.opId });
    },
  ],
  'document.applyChanges': {
    neverSent: 'a server runs it, for the changes of its editing sessions',
    request: { kind: 'document.applyChanges', effect: 'write', changes: [] },
  },
  'annotations.delete': [
    (doc) => doc.page(P1).annotations.delete(named(P1, 'twin', 'twin a')),
    (doc) => doc.page(P1).annotations.delete(named(P1, 'only')),
    (doc) => doc.page(P3).annotations.delete(named(P3, 'third', 'third')),
  ],
  'annotations.flatten': [
    (doc) => doc.page(P1).annotations.flatten([named(P1, 'twin', 'twin a')], { usage: 'display' }),
  ],
  'annotations.import': [
    (doc) => doc.annotations.import(annotationBundle, { attribution: 'restore' }),
  ],
  'sync.answer': {
    neverSent: 'the worker takes server answers before the public open option is available',
    request: {
      kind: 'sync.answer',
      effect: 'write',
      answer: {
        records: [{ key: { kind: 'named', page: P1, name: 'only' }, data: null }],
        none: [{ kind: 'named', page: P2, name: 'twin' }],
      },
    },
    pages: [P2, P1],
  },
  'sync.apply': [async (doc) => doc.sync.apply(await deleteTwin())],
  'annotations.reorder': [
    (doc) => doc.page(P1).annotations.reorder([named(P1, 'twin', 'twin b')], 'start'),
  ],
  'forms.setValue': [(doc) => doc.forms.setValue(fqn('name'), { value: 'changed' })],
  'forms.reset': [(doc) => doc.forms.reset(fqn('name'))],
  'forms.import': [(doc) => doc.forms.import(formBundle)],
  'forms.importValues': [(doc) => doc.forms.importValues(formBundle)],
  'forms.repair': [(doc) => doc.forms.repair()],
  'forms.createField': [
    (doc) =>
      doc.forms.create({
        kind: 'text',
        name: 'probe',
        widgets: [{ page: P2, rect: box(200, 200) }],
      }),
  ],
  'forms.updateField': [(doc) => doc.forms.update(fqn('name'), { required: true })],
  'forms.setSignatureAppearance': [
    (doc) => doc.forms.setSignatureAppearance(fqn('sig'), { pdf: artwork }),
  ],
  'forms.deleteField': [(doc) => doc.forms.delete(fqn('name'))],
  'forms.addWidget': [(doc) => doc.forms.addWidget(fqn('name'), { page: P2, rect: box(200, 300) })],
  'forms.detachWidget': [
    async (doc) => {
      const { field } = await doc.forms.addWidget(fqn('name'), { page: P2, rect: box(200, 300) });
      return doc.forms.removeWidget(fqn('name'), field.widgets.at(-1)!.ref!);
    },
  ],
  'forms.deleteWidget': [(doc) => doc.forms.deleteWidget(widgetOf(P1))],
  'forms.reorderCalculations': [(doc) => doc.forms.reorderCalculations([fqn('name')], 'start')],
  'forms.reorderWidgets': [(doc) => doc.forms.reorderWidgets([widgetOf(P1)], 'start')],
  'forms.updateWidget': [(doc) => doc.forms.updateWidget(widgetOf(P1), { rect: box(10, 220) })],
  'pages.setName': [(doc) => doc.pages.setName({ name: 'probe', page: P1 })],
  'pages.removeName': [
    async (doc) => {
      await doc.pages.setName({ name: 'probe', page: P1 });
      return doc.pages.removeName({ name: 'probe' });
    },
  ],
  'pages.flatten': [(doc) => doc.pages.flatten([P1], { usage: 'display' })],
  'redaction.apply': [
    (doc) =>
      doc.redaction.apply({ annotations: [annotationOf(P3, (a) => a.subtype === 'redact')] }),
  ],
  'measure.setScale': {
    neverSent: "the local engine sets a page's scale as a change op",
    request: { kind: 'measure.setScale', effect: 'write', page: P1 },
  },
  'pieceInfo.update': [(doc) => doc.pieceInfo.update('EMBD_Probe', { name: 'piece' })],
  'pieceInfo.delete': [
    async (doc) => {
      await doc.pieceInfo.update('EMBD_Probe', { name: 'piece' });
      return doc.pieceInfo.delete('EMBD_Probe');
    },
  ],
};

/**
 * Why a case's write is not undone: `UndoUnavailable`'s reason (`expired`:
 * the session keeps no record of the write), or an undo that writes nothing.
 */
type NotUndone = 'final-change' | 'expired' | 'writes nothing';

/** The kinds whose cases are not undone, and why. Every other case is undone, then redone. */
const NOT_UNDONE: Partial<Record<WriteKind, NotUndone>> = {
  'signatures.complete': 'expired',
  'signatures.addValidationInfo': 'expired',
  'annotations.flatten': 'expired',
  'sync.apply': 'expired',
  'forms.import': 'writes nothing',
  'forms.importValues': 'writes nothing',
  'forms.repair': 'expired',
  'forms.reorderCalculations': 'writes nothing',
  'pages.setName': 'expired',
  'pages.removeName': 'expired',
  'pages.flatten': 'expired',
  'redaction.apply': 'expired',
  'pieceInfo.update': 'expired',
  'pieceInfo.delete': 'expired',
};

/**
 * Undo the last job of `kind` the worker got, then redo it (the undo of the
 * undo); or why it isn't undone.
 */
async function undoAndRedo(
  doc: LocalDocumentHandle,
  kind: WriteKind,
): Promise<'undone' | NotUndone> {
  const sent = vi.mocked(pagesWrittenBy).mock.calls.map(([request]) => request);
  const last = sent.filter((request) => request.kind === kind).at(-1);
  if (!last || !('opId' in last)) throw new Error(`no ${kind} job with an opId was sent`);
  let undo: Awaited<ReturnType<LocalDocumentHandle['apply']>>;
  try {
    undo = await doc.apply({ undoOf: last.opId });
  } catch (error) {
    if (EngineError.is(error) && error.code === EngineErrorCode.UndoUnavailable) {
      return error.details?.reason as NotUndone;
    }
    throw error;
  }
  if (undo.items.every(isSkippedItem)) return 'writes nothing';
  await doc.apply({ undoOf: undo.meta.opId });
  return 'undone';
}

/** The write kinds the protocol's source declares: each request with `effect: 'write'` or `'contentWrite'`. */
async function protocolWriteKinds(): Promise<string[]> {
  const source = await readFile(protocolSource, 'utf8');
  const kinds = [...source.matchAll(/kind: '([^']+)';\s*\n\s*effect: '(write|contentWrite)';/g)];
  return kinds.map((match) => match[1]!).sort();
}

describe('doc.sync reads each page as the file opened', () => {
  test('every write kind of the protocol has its writes here', async () => {
    expect(Object.keys(WRITES).sort()).toEqual(await protocolWriteKinds());
  });

  test('the file shows a wrong read: its names give these keys', async () => {
    const doc = await open(two);
    const keyOf = async (ref: AnnotationRef) => {
      const key = await doc.sync.keyOf(ref);
      return key && key.kind;
    };
    expect(await keyOf(named(P1, 'twin', 'twin a'))).toBe('base');
    expect(await keyOf(named(P1, 'twin', 'twin b'))).toBe('base');
    expect(await keyOf(named(P1, 'only'))).toBe('named');
    expect(await keyOf(widgetOf(P1))).toBe(null);
    expect(await keyOf(annotationOf(P1, (a) => a.subtype === 'square' && a.nm === 'paired'))).toBe(
      'base',
    );
    expect(await keyOf(named(P2, 'twin'))).toBe('named');
    expect(await keyOf(named(P3, 'third', 'third'))).toBe('base');
    // One annotation is no object of its own: its ref is its place in the file.
    expect(fileAnnotations.some((annotation) => annotation.ref.kind === 'baseIndex')).toBe(true);
    await doc.close();
  });

  for (const [kind, writes] of Object.entries(WRITES) as Array<
    [WriteKind, (typeof WRITES)[WriteKind]]
  >) {
    if ('neverSent' in writes) {
      test(`${kind} reads the pages it needs (${writes.neverSent})`, () => {
        expect(pagesWrittenBy(writes.request as WorkerJobRequest<never>)).toEqual(
          writes.pages ?? 'every',
        );
      });
      continue;
    }
    writes.forEach((write, index) => {
      test(`${kind} (${index + 1}): the file's keys after it are the keys as opened`, async () => {
        const quiet = await open(two);
        const written = await open(one);
        vi.mocked(pagesWrittenBy).mockClear();
        await write(written);
        const sent = vi.mocked(pagesWrittenBy).mock.calls.map(([request]) => request.kind);
        expect(sent).toContain(kind);
        expect(await fileKeys(written)).toEqual(await fileKeys(quiet));
        await written.close();
        await quiet.close();
      });

      test(`${kind} (${index + 1}): its undo and its redo read no page and leave the keys as opened`, async () => {
        const quiet = await open(two);
        const asOpened = await fileKeys(quiet);
        await quiet.close();
        const written = await open(one);
        vi.mocked(pagesWrittenBy).mockClear();
        await write(written);
        const reads = vi.mocked(readPageKeys).mock.calls.length;
        const outcome = await undoAndRedo(written, kind);
        expect(outcome).toBe(NOT_UNDONE[kind] ?? 'undone');
        expect(vi.mocked(readPageKeys).mock.calls.length).toBe(reads);
        expect(await fileKeys(written)).toEqual(asOpened);
        await written.close();
      });
    });
  }
});

describe('doc.sync lookups', () => {
  test('the first call after open, on a page nothing touched, reads that page only', async () => {
    const doc = await open(one);
    const ref = named(P2, 'only');
    const key = await doc.sync.keyOf(ref);
    expect(key).toEqual({ kind: 'named', page: P2, name: 'only' });
    expect(await doc.sync.refOf(key!)).toEqual(ref);
    const read = vi.mocked(readPageKeys).mock.calls.map(([, , , page]) => page);
    expect(read).toEqual([P2.objectNumber]);
    await doc.close();
  });

  test('after a rename, the key is still the name as opened', async () => {
    const doc = await open(one);
    const ref = named(P1, 'only');
    await doc.page(P1).annotations.update(ref, { nm: 'renamed' });
    const key: SyncKey = { kind: 'named', page: P1, name: 'only' };
    expect(await doc.sync.keyOf(ref)).toEqual(key);
    expect(await doc.sync.refOf(key)).toEqual(ref);
    // The other annotation of that name, on its own page, keeps its key.
    expect(await doc.sync.keyOf(named(P2, 'only'))).toEqual({
      kind: 'named',
      page: P2,
      name: 'only',
    });
    await doc.close();
  });

  test("a deleted page's keys show nothing, and show again after the delete is undone", async () => {
    const doc = await open(one);
    const ref = named(P2, 'twin');
    const key: SyncKey = { kind: 'named', page: P2, name: 'twin' };
    const { meta } = await doc.pages.delete([P2]);
    expect(await doc.sync.refOf(key)).toBeNull();
    expect(await doc.sync.keyOf(ref)).toEqual(key);
    await doc.apply({ undoOf: meta.opId });
    expect(await doc.sync.refOf(key)).toEqual(ref);
    expect(await doc.sync.keyOf(ref)).toEqual(key);
    await doc.close();
  });

  test("a flattened annotation's key shows nothing", async () => {
    const doc = await open(one);
    const ref = named(P2, 'only');
    const key: SyncKey = { kind: 'named', page: P2, name: 'only' };
    expect(await doc.sync.refOf(key)).toEqual(ref);
    await doc.page(P2).annotations.flatten([ref], { usage: 'display' });
    expect(await doc.sync.refOf(key)).toBeNull();
    expect(await doc.sync.keyOf(ref)).toEqual(key);
    await doc.close();
  });

  test('filling and undoing a field leave every page unread and all annotation keys intact', async () => {
    const quiet = await open(two);
    const doc = await open(one);
    try {
      const expected = await fileKeys(quiet);
      vi.mocked(readPageKeys).mockClear();
      await doc.forms.setValue(fqn('name'), { value: 'first' });
      const { meta } = await doc.apply({
        ops: [{ type: 'forms.setValue', field: fqn('name'), value: { value: 'second' } }],
      });
      await doc.apply({ undoOf: meta.opId });
      expect((await doc.sync.snapshot()).records).toEqual([]);
      expect(vi.mocked(readPageKeys)).not.toHaveBeenCalled();
      expect(await fileKeys(doc)).toEqual(expected);
    } finally {
      await doc.close();
      await quiet.close();
    }
  });

  test('a page read stays read: a write that is refused leaves its reads, and nothing reads them again', async () => {
    const quiet = await open(two);
    const asOpened = await fileKeys(quiet);
    await quiet.close();
    const doc = await open(one);
    vi.mocked(readPageKeys).mockClear();
    await expect(doc.forms.update(fqn('no such field'), { required: true })).rejects.toThrow();
    expect(vi.mocked(readPageKeys)).toHaveBeenCalledTimes(3);
    await doc.page(P1).annotations.delete(named(P1, 'twin', 'twin a'));
    expect(await fileKeys(doc)).toEqual(asOpened);
    expect(vi.mocked(readPageKeys)).toHaveBeenCalledTimes(3);
    await doc.close();
  });

  test('on a document that syncs, a write whose kind leaves out a page it changes fails, naming the page, and reads none', async () => {
    const quiet = await open(two);
    const asOpened = await fileKeys(quiet);
    await quiet.close();
    // A layer document: the failed write is taken back.
    const doc = await one.open(
      {
        kind: 'layerBytes',
        id: `sync-keys-as-opened-${++opened}`,
        baseBytes: file.slice(),
        layer: { kind: 'fresh' },
      },
      { sync: 'client' as const, scope: ['*'], identity: { userId: 'user', displayName: 'user' } },
    );
    vi.mocked(readPageKeys).mockClear();
    // As if the update named no page.
    vi.mocked(pagesWrittenBy).mockImplementationOnce(() => []);
    await expect(
      doc.page(P1).annotations.update(named(P1, 'only'), { nm: 'renamed' }),
    ).rejects.toMatchObject({
      code: EngineErrorCode.Unknown,
      details: { page: P1.objectNumber },
    });
    expect(vi.mocked(readPageKeys)).not.toHaveBeenCalled();
    expect(await fileKeys(doc)).toEqual(asOpened);
    await doc.close();
  });

  test('a lookup needs doc.annotate.read', async () => {
    const doc = await one.open(
      { kind: 'bytes', id: `sync-keys-as-opened-${++opened}`, bytes: file.slice() },
      { sync: 'client' as const, scope: ['doc.open'] },
    );
    await expect(doc.sync.keyOf(named(P1, 'only'))).rejects.toThrow();
    await expect(doc.sync.refOf({ kind: 'named', page: P1, name: 'only' })).rejects.toThrow();
    await doc.close();
  });
});

describe('a changed working copy requires a new sync base', () => {
  const conflict = { code: EngineErrorCode.Conflict, details: { reason: 'needs-new-base' } };
  const changes: [string, Write][] = [
    ['delete', (doc) => doc.pages.delete([P2])],
    ['insert', (doc) => doc.pages.insertBlank({ size: { width: 200, height: 200 } })],
    ['rotate', (doc) => doc.pages.rotate([P2], 90)],
    ['reorder', (doc) => doc.pages.reorder([P2], 'start')],
    [
      'flatten annotation',
      (doc) => doc.page(P2).annotations.flatten([named(P2, 'only')], { usage: 'display' }),
    ],
    ['flatten page', (doc) => doc.pages.flatten([P2], { usage: 'display' })],
    [
      'redact',
      (doc) =>
        doc.redaction.apply({ annotations: [annotationOf(P3, (a) => a.subtype === 'redact')] }),
    ],
  ];
  test.each(changes)(
    '%s rolls back with pending server edits, then succeeds after settlement',
    async (_, write) => {
      const doc = await one.open(
        { kind: 'bytes', bytes: file.slice() },
        { sync: 'server', scope: ['*'], identity: { userId: 'user' } },
      );
      try {
        const sync = serverSync(doc);
        await doc.page(P1).annotations.update(named(P1, 'only'), { contents: 'pending' });
        const pending = await sync.pending();
        expect(pending).toHaveLength(1);
        const before = await doc.pages.list();
        const page = await doc.page(P2).annotations.list();
        const third = await doc.page(P3).annotations.list();
        await doc.redaction.apply({ pages: [P2] });
        await expect(write(doc)).rejects.toMatchObject({
          code: 'Conflict',
          details: { reason: 'pending-submissions' },
        });
        expect(await doc.pages.list()).toEqual(before);
        expect(await doc.page(P2).annotations.list()).toEqual(page);
        expect(await doc.page(P3).annotations.list()).toEqual(third);
        expect(await sync.pending()).toEqual(pending);
        await sync.answer(refuse(pending[0]!));
        await write(doc);
        await expect(sync.snapshot()).rejects.toMatchObject(conflict);
        expect(await sync.pending()).toEqual([]);
      } finally {
        await doc.close();
      }
    },
  );

  test('a server batch cannot hide edits behind a page change, in either order', async () => {
    const doc = await one.open(
      { kind: 'bytes', bytes: file.slice() },
      { sync: 'server', scope: ['*'], identity: { userId: 'user' } },
    );
    try {
      const sync = serverSync(doc);
      const rotate = { type: 'pages.rotate' as const, pages: [P2], rotation: 90 as const };
      const edit = {
        type: 'annotations.update' as const,
        ref: named(P1, 'only'),
        patch: { contents: 'lost' },
      };
      const before = await doc.page(P1).annotations.list();
      const layout = await doc.pages.list();
      for (const ops of [
        [rotate, edit],
        [edit, rotate],
      ]) {
        await expect(doc.apply({ ops })).rejects.toMatchObject({
          code: 'Conflict',
          details: { reason: 'mixed-base-change' },
        });
        expect(await doc.pages.list()).toEqual(layout);
        expect(await doc.page(P1).annotations.list()).toEqual(before);
      }
      await doc.apply({ ops: [] });
      expect(await sync.pending()).toEqual([]);
      expect((await sync.snapshot()).records).toEqual([]);
    } finally {
      await doc.close();
    }
  });

  test.each(changes)(
    '%s pauses exchange while editing and key lookup continue',
    async (_, write) => {
      const change = await recordsOf((doc) =>
        doc.apply({
          ops: [
            { type: 'annotations.update', ref: named(P1, 'only'), patch: { contents: 'late' } },
            { type: 'annotations.delete', ref: named(P2, 'only') },
            { type: 'annotations.update', ref: named(P2, 'twin'), patch: { contents: 'later' } },
          ],
        }),
      );
      const doc = await open(one);
      try {
        const sent: SyncChange[] = [];
        clientSync(doc).onChange((c) => {
          sent.push(c);
        });
        const events: string[] = [];
        doc.events.subscribe((e) => events.push(e.type));
        await write(doc);
        expect(events.length).toBeGreaterThan(0);
        const page = doc.page(P1).annotations;
        const before = await page.list();
        await expect(doc.sync.apply(change)).rejects.toMatchObject(conflict);
        expect(await page.list()).toEqual(before);
        await expect(doc.sync.snapshot()).rejects.toMatchObject(conflict);
        const ref = named(P1, 'only');
        await page.update(ref, { contents: 'local' });
        expect(await doc.sync.keyOf(ref)).toBeTruthy();
        await new Promise((done) => setTimeout(done, 0));
        expect(sent).toEqual([]);
        const reopened = await two.open(
          { kind: 'bytes', id: `new-base-${++opened}`, bytes: await doc.download() },
          { sync: 'client' as const, scope: ['*'] },
        );
        try {
          expect((await reopened.sync.snapshot()).records).toEqual([]);
          await expect(reopened.sync.apply(change)).rejects.toMatchObject({
            code: EngineErrorCode.Conflict,
            details: { reason: 'other-version' },
          });
        } finally {
          await reopened.close();
        }
      } finally {
        await doc.close();
      }
    },
  );

  test('creating an annotation after rotation never decodes unrelated link actions', async () => {
    // Listing the whole page would exceed the action model limit.
    const doc = await one.open(
      { kind: 'bytes', id: `many-links-${++opened}`, bytes: trickyFile(520) },
      { sync: 'client' as const, scope: ['*'], identity: { userId: 'user' } },
    );
    const read = vi.spyOn(RawAnnotationReader.prototype, 'listOne');
    try {
      await doc.pages.rotate([P2], 90);
      read.mockClear();
      const { annotation } = await doc
        .page(P1)
        .annotations.create({ subtype: 'square', rect: box(20, 200) });
      expect(read).not.toHaveBeenCalled();
      const key = await doc.sync.keyOf(annotation.ref);
      expect(key).toMatchObject({ kind: 'named', name: annotation.nm });
      expect(await doc.sync.refOf(key!)).toEqual(annotation.ref);
      await expect(doc.sync.snapshot()).rejects.toMatchObject(conflict);
    } finally {
      read.mockRestore();
      await doc.close();
    }
  });

  test('paused exchange keeps the keys of a renamed thread through delete, undo and redo', async () => {
    const doc = await open(one);
    try {
      const sent: SyncChange[] = [];
      clientSync(doc).onChange((change) => {
        sent.push(change);
      });
      await doc.pages.rotate([P2], 90);
      const page = doc.page(P1).annotations;
      const { annotation: note } = await page.create({
        subtype: 'text',
        rect: box(10, 10),
        nm: 'given',
      });
      const { annotation: reply } = await page.create({
        subtype: 'text',
        rect: box(10, 10),
        reply: { to: note.ref },
      });
      const key = await doc.sync.keyOf(note.ref);
      const child = await doc.sync.keyOf(reply.ref);
      expect(key).toBeTruthy();
      expect(key).not.toMatchObject({ name: 'given' });
      expect(child).toBeTruthy();
      await page.update(note.ref, { nm: 'new' });
      expect(await doc.sync.keyOf(note.ref)).toEqual(key);
      const removed = await page.delete(note.ref);
      expect(await doc.sync.refOf(key!)).toBeNull();
      expect(await doc.sync.refOf(child!)).toBeNull();
      expect(await doc.sync.keyOf(reply.ref)).toEqual(child);
      const undone = await doc.apply({ undoOf: removed.meta.opId });
      expect(await doc.sync.refOf(key!)).toEqual(note.ref);
      expect(await doc.sync.refOf(child!)).toEqual(reply.ref);
      await doc.apply({ undoOf: undone.meta.opId });
      expect(await doc.sync.refOf(key!)).toBeNull();
      expect(await doc.sync.refOf(child!)).toBeNull();
      await expect(doc.sync.snapshot()).rejects.toMatchObject(conflict);
      expect(sent).toEqual([]);
    } finally {
      await doc.close();
    }
  });

  test('applying no redactions keeps the current base', async () => {
    const doc = await open(one);
    try {
      const saved = await doc.sync.snapshot();
      await doc.redaction.apply({ pages: [P2] });
      expect(await doc.sync.snapshot()).toEqual(saved);
    } finally {
      await doc.close();
    }
  });

  test('undo cannot resume the old exchange', async () => {
    const doc = await open(one);
    const { meta } = await doc.pages.delete([P2]);
    await doc.apply({ undoOf: meta.opId });
    await expect(doc.sync.snapshot()).rejects.toMatchObject(conflict);
    await doc.close();
  });

  test('reading keys needs no download permission but exporting records does', async () => {
    const doc = await one.open(
      { kind: 'bytes', id: `read-only-${++opened}`, bytes: file.slice() },
      { sync: 'client' as const, scope: ['doc.open', 'doc.annotate.read'] },
    );
    expect(await doc.sync.keyOf(named(P1, 'only'))).toBeTruthy();
    await expect(doc.sync.snapshot()).rejects.toThrow();
    expect(() => clientSync(doc).onChange(() => undefined)).toThrow();
    await doc.close();
  });
});
