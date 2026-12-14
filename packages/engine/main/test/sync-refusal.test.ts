import {
  DEFAULT_BUNDLE_LIMITS,
  encodeSyncKey,
  type AnnotationRef,
  type PdfCoordinates,
  type RecordedOp,
  type WireAnnotationResources,
  toPageRef,
} from '@embedpdf/engine-core/runtime';
import { createPdfRuntime, type PdfRuntimeModule } from '@embedpdf/engine-runtime';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';

import { makePng } from './helpers/syncNetwork';
import { pdf, latin1 } from './helpers/miniPdf';
import { DocumentSession } from '../../services/src/document-session/DocumentSession';
import { BaseDocumentRegistry } from '../../services/src/document-session/lifecycle/BaseDocumentRegistry';
import {
  openLayerDocument,
  type LayerSource,
} from '../../services/src/document-session/lifecycle/PdfDocumentOpener';
import { AnnotationExporter } from '../../services/src/features/annotations/AnnotationExporter';
import { RawAnnotationReader } from '../../services/src/features/annotations/RawAnnotationReader';
import { ChangeApplier, FILE_SPACE, type ChangeRecord } from '../../services/src/features/changes';
import { exportDict } from '../../services/src/features/changes/internal/captures';
import { DocumentSaver } from '../../services/src/features/save/DocumentSaver';
import { SyncTracker, syncTrackerOf } from '../../services/src/features/sync';

const page = toPageRef(3);
const authority = {
  identity: { userId: 'ann', displayName: 'Ann' },
  grants: null,
  protection: null,
};
const signal = new AbortController().signal;
type Operation = RecordedOp<PdfCoordinates, WireAnnotationResources>;
const update = (ref: AnnotationRef, contents: string): Operation => ({
  type: 'annotations.update',
  ref,
  patch: { contents },
});
const remove = (ref: AnnotationRef): Operation => ({ type: 'annotations.delete', ref });

const note = '/Type /Annot /Subtype /Text /Rect [20 20 40 40] /Contents (base) /MyApp (keep)';
const other = '<< /Type /Annot /Subtype /Text /Rect [60 60 80 80] /Contents (other) >>';
function fixture(inline = false, extra = '', child = other) {
  const members = inline ? `<< ${note} >> ${other}` : '4 0 R 5 0 R';
  return pdf({
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate 90 /Resources <<>> /Annots [${members}] >>`,
    4: `<< ${note} /NM (n) /AP << /N 6 0 R >> ${extra} >>`,
    5: child,
    6: '<< /Type /XObject /Subtype /Form /BBox [0 0 20 20] /Resources <<>> /Length 23 >>\nstream\n0 0 1 rg 0 0 20 20 re f\nendstream',
  });
}
const linked = () =>
  fixture(
    false,
    '/Popup 5 0 R',
    '<< /Type /Annot /Subtype /Popup /Parent 4 0 R /Rect [60 60 160 160] /NM (popup) >>',
  );

let runtime: PdfRuntimeModule;
const sessions: DocumentSession[] = [];
let serial = 0;

/** Run the same change and transaction callbacks as a write job, with a real layer. */
function open(bytes: Uint8Array, layer?: LayerSource) {
  const registry = new BaseDocumentRegistry(runtime);
  const base = registry.acquireMemoryBase({ key: 'file', bytes });
  const session = new DocumentSession(runtime);
  session.openFromHandle(openLayerDocument(runtime, base, layer));
  sessions.push(session);
  SyncTracker.keep(runtime, session, undefined, 'writer', 'server');
  const tracker = syncTrackerOf(session)!;
  const changes = new ChangeApplier(runtime, session);
  const list = () => new RawAnnotationReader(runtime, session).listOne(3, signal).annotations;
  const raw = (num: number) => {
    // Read the base first to include its hash in both sides of a raw comparison.
    tracker.base();
    return exportDict(runtime, session.requireDocPtr(), num, ['AP', 'FS']);
  };
  const save = (): LayerSource => ({
    kind: 'artifact',
    bytes: new DocumentSaver(runtime, session).saveLayerArtifact().bytes,
  });
  function job<T>(run: (id: string) => T): T {
    const id = 'write-' + ++serial;
    tracker.beforeWrite([page], signal);
    session.beginTransaction(id);
    tracker.beginJob(false);
    try {
      const result = run(id);
      session.invalidateDerived();
      session.commitTransaction();
      tracker.endJob(true);
      return result;
    } catch (error) {
      session.abortTransaction();
      tracker.endJob(false);
      throw error;
    } finally {
      tracker.writeEnded();
    }
  }
  const write = (change: Operation[] | ChangeRecord) =>
    job((id) => {
      const result = Array.isArray(change)
        ? changes.apply(change, authority, signal, FILE_SPACE)
        : changes.undo(change, authority, signal, FILE_SPACE);
      tracker.noteChange(id, result.items, signal, 'file');
      const sent = tracker.takeLocalWrite()!;
      const keys = sent.records.map((row) => row.key);
      const refuse = () => job(() => tracker.answer(id, keys, { records: [], none: keys }, signal));
      return { refuse, record: result.record, sent, keys };
    });
  return { tracker, write, list, raw, save, job, changes, session };
}

describe.each(['wasm', 'native'] as const)('server refusals on %s', (prefer) => {
  beforeAll(async () => {
    runtime = await createPdfRuntime({ prefer });
    expect(runtime.kind).toBe(prefer);
    runtime.fn.FPDF_InitLibrary();
  });
  afterEach(() => {
    for (const session of sessions.splice(0)) session.close();
  });
  afterAll(async () => {
    runtime.fn.FPDF_DestroyLibrary();
    await runtime.destroy();
  });

  for (const source of ['file', 'layer', 'inline']) {
    test.each(['edit', 'delete', 'edit-delete'])(
      source + ' restores a refused %s and keeps an independent edit',
      (action) => {
        const bytes = fixture(source === 'inline');
        let doc = open(bytes);
        if (source === 'layer') {
          doc.write([update(doc.list()[0]!.ref, 'saved')]);
          doc = open(bytes, doc.save());
        }
        const [first, second] = doc.list();
        const before = source === 'inline' ? null : doc.raw(4);
        const edit = action.includes('edit') ? doc.write([update(first!.ref, 'pending')]) : null;
        doc.write([update(second!.ref, 'separate')]);
        const other = doc.list()[1]!;
        const deletion = action.includes('delete') ? doc.write([remove(first!.ref)]) : null;
        if (edit && deletion) expect(edit.refuse()).toEqual([]);
        const written = (deletion ?? edit)!.refuse();
        expect(written.map((entry) => entry.item.type)).toEqual([
          deletion ? 'annotations.restore' : 'annotations.update',
        ]);
        expect(doc.list()).toEqual([first, other]);
        if (before) expect(doc.raw(4)).toEqual(before);
        expect(open(bytes, doc.save()).list()).toEqual([first, other]);
        expect(doc.tracker.snapshot(signal).records).toHaveLength(1);
      },
    );
  }

  test('a refused creation leaves no original or tombstone', () => {
    const doc = open(fixture());
    const before = doc.list();
    const create = doc.write([
      {
        type: 'annotations.create',
        page,
        data: {
          subtype: 'text',
          rect: { left: 10, bottom: 40, right: 30, top: 60 },
          contents: 'new',
        },
      },
    ]);
    expect(doc.tracker.originalOf(encodeSyncKey(create.keys[0]!))).toBeUndefined();
    create.refuse();
    expect(doc.list()).toEqual(before);
    expect(doc.tracker.snapshot(signal).records).toEqual([]);
  });

  test('an over-budget transaction rolls back without losing an earlier capture', () => {
    const doc = open(fixture());
    const before = doc.list();
    const edit = doc.write([update(before[0]!.ref, 'one')]);
    const key = encodeSyncKey(edit.keys[0]!);
    const original = doc.tracker.originalOf(key);
    expect(original).toBeDefined();
    const limits = { ...DEFAULT_BUNDLE_LIMITS, bundleBytes: 1 };
    expect(() => doc.job(() => doc.tracker.apply([], {}, limits, signal))).toThrow(
      expect.objectContaining({ details: expect.objectContaining({ reason: 'pending-full' }) }),
    );
    expect(doc.tracker.originalOf(key)).toBe(original);
    edit.refuse();
    expect(doc.list()).toEqual(before);
    expect(doc.tracker.originalOf(key)).toBeUndefined();
  });

  test('dropping a local edit discards its capture with the PDF write', () => {
    const doc = open(fixture());
    const before = doc.list();
    let key = '';
    expect(() =>
      doc.job((id) => {
        const result = doc.changes.apply(
          [update(before[0]!.ref, 'cancel')],
          authority,
          signal,
          FILE_SPACE,
        );
        doc.tracker.noteChange(id, result.items, signal, 'file');
        key = encodeSyncKey(doc.tracker.takeLocalWrite()!.records[0]!.key);
        expect(doc.tracker.originalOf(key)).toBeDefined();
        throw new Error('dropped');
      }),
    ).toThrow('dropped');
    expect(doc.list()).toEqual(before);
    expect(doc.tracker.originalOf(key)).toBeUndefined();
    expect(doc.tracker.snapshot(signal).records).toEqual([]);
  });

  test('a refused import removes the new thread and leaves the existing one alone', () => {
    const doc = open(linked());
    const before = doc.list();
    const bundle = new AnnotationExporter(runtime, doc.session).export(
      {},
      DEFAULT_BUNDLE_LIMITS,
      signal,
    );
    const imported = doc.write([
      {
        type: 'annotations.import',
        bundle,
        attribution: 'stamp',
        limits: DEFAULT_BUNDLE_LIMITS,
      },
    ]);
    expect(doc.list()).toHaveLength(4);
    imported.refuse();
    expect(doc.list()).toEqual(before);
    expect(doc.tracker.snapshot(signal).records).toEqual([]);
  });

  test('a refused batch puts back the first version without the undo record', () => {
    const doc = open(fixture());
    const before = doc.list();
    const ref = before[0]!.ref;
    doc.write([update(ref, 'one'), update(ref, 'two'), remove(ref)]).refuse();
    expect(doc.list()).toEqual(before);
    expect(doc.tracker.snapshot(signal).records).toEqual([]);
  });

  test('a cancelled settlement leaves the edit and its capture available to retry', () => {
    const doc = open(fixture());
    const before = doc.list();
    const edit = doc.write([update(before[0]!.ref, 'one')]);
    expect(() =>
      doc.job(() => {
        doc.tracker.answer(edit.sent.opId, edit.keys, { records: [], none: edit.keys }, signal);
        throw new Error('dropped');
      }),
    ).toThrow('dropped');
    expect(doc.list()[0]?.contents).toBe('one');
    edit.refuse();
    expect(doc.list()).toEqual(before);
  });

  test('the first edit undone before either answer needs no extra write', () => {
    const doc = open(fixture());
    const before = doc.list();
    const edit = doc.write([update(before[0]!.ref, 'one')]);
    const undo = doc.write(edit.record);
    expect(undo.refuse()).toEqual([]);
    expect(edit.refuse()).toEqual([]);
    expect(doc.list()).toEqual(before);
  });

  test('a confirmed row held behind two edits wins even after both are refused', () => {
    const doc = open(fixture());
    const ref = doc.list()[0]!.ref;
    const first = doc.write([update(ref, 'one')]);
    const second = doc.write([update(ref, 'two')]);
    const row = first.sent.records[0]!;
    const confirmed = {
      ...row,
      rev: { n: 9, session: 'remote' },
      data: { ...row.data!, contents: 'confirmed' },
    };
    doc.job(() => doc.tracker.apply([confirmed], {}, undefined, signal));
    expect(second.refuse()).toEqual([]);
    expect(doc.list()[0]?.contents).toBe('two');
    first.refuse();
    expect(doc.list()[0]?.contents).toBe('confirmed');
    expect(doc.tracker.snapshot(signal).records).toEqual([confirmed]);
  });

  test('a refused popup creation rolls back the shared open flag on an existing note', () => {
    const doc = open(fixture());
    const before = doc.list();
    const popup = doc.write([
      {
        type: 'annotations.create',
        page,
        data: {
          subtype: 'popup',
          rect: { left: 100, bottom: 100, right: 180, top: 180 },
          parent: before[0]!.ref,
          open: true,
        },
      },
    ]);
    expect(popup.keys).toHaveLength(2);
    popup.refuse();
    expect(doc.list()).toEqual(before);
  });

  test('a restored popup takes the current open flag and leaves its parent edit alone', () => {
    const doc = open(linked());
    const [parent, popup] = doc.list();
    const deletion = doc.write([remove(popup!.ref)]);
    doc.write([
      { type: 'annotations.update', ref: parent!.ref, patch: { contents: 'separate', open: true } },
    ]);
    deletion.refuse();
    expect(doc.list()[0]).toMatchObject({
      contents: 'separate',
      open: true,
      popup: popup!.ref,
      modifiedBy: 'ann',
    });
    expect(doc.list()[1]).toMatchObject({ open: true, parent: parent!.ref });
  });

  test('two refused deletes keep page order when their answers arrive in submission order', () => {
    const doc = open(fixture());
    const before = doc.list();
    const first = doc.write([remove(before[0]!.ref)]);
    const second = doc.write([remove(before[1]!.ref)]);
    first.refuse();
    second.refuse();
    expect(doc.list()).toEqual(before);
  });

  test('restoring a reply after its parent returns preserves its private fields and link', () => {
    const bytes = fixture(
      false,
      '',
      '<< /Type /Annot /Subtype /Text /IRT 4 0 R /Rect [60 60 80 80] /MyApp (child) >>',
    );
    const doc = open(bytes);
    const before = doc.list();
    const edit = doc.write([update(before[1]!.ref, 'pending')]);
    const deletion = doc.write([remove(before[0]!.ref)]);
    expect(edit.refuse()).toEqual([]);
    deletion.refuse();
    expect(doc.list()).toEqual(before);
    expect(latin1(doc.raw(5))).toContain('/MyApp(child)');
    expect(open(bytes, doc.save()).list()).toEqual(before);
  });

  const stamp = (): Operation => ({
    type: 'annotations.create',
    page,
    data: {
      subtype: 'stamp',
      rect: { left: 10, bottom: 80, right: 90, top: 120 },
      name: 'Approved',
    },
    resources: { appearance: makePng(8, 4, [255, 0, 0, 255]).slice().buffer },
  });
  const replaceStamp = (ref: AnnotationRef): Operation => ({
    type: 'annotations.update',
    ref,
    patch: {},
    resources: { appearance: makePng(8, 4, [0, 0, 255, 255]).slice().buffer },
  });

  test('a refused replacement restores the last confirmed stamp with its drawing', () => {
    const bytes = fixture();
    const source = open(bytes);
    const { sent } = source.write([stamp()]);
    const doc = open(bytes);
    doc.job(() => doc.tracker.apply(sent.records, sent.resources, undefined, signal));
    const before = doc.tracker.snapshot(signal);
    const ref = doc.list()[2]!.ref;
    const pending = doc.write([replaceStamp(ref)]);
    expect(pending.sent.records[0]!.resources).not.toEqual(before.records[0]!.resources);
    pending.refuse();
    expect(doc.tracker.snapshot(signal)).toEqual(before);
    expect(open(bytes, doc.save()).list()).toEqual(doc.list());
  });

  test('a saved stamp keeps its original drawing after a replacement is refused', () => {
    const bytes = fixture();
    const seed = open(bytes);
    seed.write([stamp()]);
    const doc = open(bytes, seed.save());
    const before = doc.list();
    const ref = before[2]!.ref;
    if (ref.kind !== 'objectNumber') throw new Error('expected an indirect stamp');
    const raw = doc.raw(ref.objectNumber);
    doc.write([replaceStamp(ref)]).refuse();
    expect(doc.raw(ref.objectNumber)).toEqual(raw);
    expect(doc.list()).toEqual(before);
    expect(open(bytes, doc.save()).list()).toEqual(before);
  });

  test('a provisional reply comes back before its own answer under its original ref', () => {
    const doc = open(
      fixture(
        false,
        '',
        '<< /Type /Annot /Subtype /Text /IRT 4 0 R /Rect [60 60 80 80] /MyApp (child) >>',
      ),
    );
    const before = doc.list();
    const edit = doc.write([update(before[1]!.ref, 'pending')]);
    doc.write([remove(before[0]!.ref)]).refuse();
    expect(doc.list()[1]).toMatchObject({ ref: before[1]!.ref, contents: 'pending' });
    edit.refuse();
    expect(doc.list()).toEqual(before);
    expect(latin1(doc.raw(5))).toContain('/MyApp(child)');
  });

  test('a refused move relinks both parents without changing their attribution', () => {
    const bytes = pdf({
      1: '<< /Type /Catalog /Pages 2 0 R >>',
      2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
      3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources <<>> /Annots [4 0 R 5 0 R 6 0 R] >>',
      4: `<< ${note} /Popup 5 0 R >>`,
      5: '<< /Type /Annot /Subtype /Popup /Parent 4 0 R /Rect [60 60 160 160] /NM (popup) >>',
      6: other,
    });
    const doc = open(bytes);
    const before = doc.list();
    const move = doc.write([
      { type: 'annotations.update', ref: before[1]!.ref, patch: { parent: before[2]!.ref } },
    ]);
    doc.write([update(before[0]!.ref, 'unrelated')]);
    move.refuse();
    expect(doc.list()[0]).toMatchObject({
      popup: before[1]!.ref,
      contents: 'unrelated',
      modifiedBy: 'ann',
    });
    expect(doc.list().slice(1)).toEqual(before.slice(1));
  });

  test('restoring one delete respects the order chosen before the delete', () => {
    const doc = open(fixture());
    const ref = doc.list()[1]!.ref;
    doc.job((id) => {
      const result = doc.changes.apply(
        [{ type: 'annotations.reorder', page, refs: [ref], position: 'start' }],
        authority,
        signal,
        FILE_SPACE,
      );
      doc.tracker.noteChange(id, result.items, signal, 'file');
    });
    const before = doc.list();
    doc.write([remove(ref)]).refuse();
    expect(doc.list()).toEqual(before);
  });

  test('refusing a deletion of a saved attachment restores its original bytes', () => {
    const bytes = fixture();
    const seed = open(bytes);
    seed.write([
      {
        type: 'annotations.create',
        page,
        data: {
          subtype: 'file-attachment',
          rect: { left: 10, bottom: 40, right: 30, top: 60 },
          file: { name: 'example.bin' },
        },
        resources: { file: new Uint8Array([0, 5, 8, 7]).buffer },
      },
    ]);
    const doc = open(bytes, seed.save());
    const before = doc.list();
    const ref = before[2]!.ref;
    if (ref.kind !== 'objectNumber') throw new Error('expected an indirect attachment');
    const captured = doc.raw(ref.objectNumber);
    doc.write([remove(ref)]).refuse();
    expect(doc.raw(ref.objectNumber)).toEqual(captured);
    expect(open(bytes, doc.save()).list()).toEqual(before);
  });

  test('a refused edit on a shared appearance preserves the other annotation', () => {
    const doc = open(
      fixture(
        false,
        '',
        '<< /Type /Annot /Subtype /Text /Rect [60 60 80 80] /Contents (other) /AP << /N 6 0 R >> >>',
      ),
    );
    const before = doc.list();
    const first = doc.write([update(before[0]!.ref, 'pending')]);
    doc.write([update(before[1]!.ref, 'independent')]);
    const otherBytes = doc.raw(5);
    first.refuse();
    expect(doc.list()[0]).toEqual(before[0]);
    expect(doc.raw(5)).toEqual(otherBytes);
  });

  test('refusing an edit never brings back a separately deleted popup link', () => {
    const bytes = linked();
    const doc = open(bytes);
    const [parent, popup] = doc.list();
    const edit = doc.write([update(parent!.ref, 'pending')]);
    doc.write([remove(popup!.ref)]);
    edit.refuse();
    expect(latin1(doc.raw(4))).not.toContain('/Popup');
    expect(doc.list()[0]?.contents).toBe('base');
    expect(open(bytes, doc.save()).list()).toEqual(doc.list());
  });

  test('refusing a parent delete restores its original popup under its own key', () => {
    const doc = open(linked());
    const before = doc.list();
    const raw = doc.raw(5);
    doc.write([remove(before[0]!.ref)]).refuse();
    expect(doc.list()).toEqual(before);
    expect(doc.raw(5)).toEqual(raw);
    expect(doc.tracker.snapshot(signal).records).toEqual([]);
  });
});
