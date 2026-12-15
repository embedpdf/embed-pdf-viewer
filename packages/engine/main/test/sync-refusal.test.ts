import {
  DEFAULT_BUNDLE_LIMITS,
  encodeSyncKey,
  type AnnotationRef,
  type SyncAnswer,
  type SyncRecord,
  type PdfCoordinates,
  type RecordedOp,
  type WireAnnotationResources,
  toPageRef,
} from '@embedpdf/engine-core/runtime';
import { createPdfRuntime, type PdfRuntimeModule } from '@embedpdf/engine-runtime';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { pdf, latin1 } from './helpers/miniPdf';
import { makePng } from './helpers/syncNetwork';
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
import { SyncSubmissions } from '../../services/src/features/sync/internal/SyncSubmissions';
import { transferableResources } from '../src/document/bundleResources';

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
  const pending = () => tracker.pendingSubmissions(signal);
  const settle = (answer: SyncAnswer) => job(() => tracker.answer(answer, signal));
  const write = (change: Operation[] | ChangeRecord, opId?: string) =>
    job((id) => {
      const result = Array.isArray(change)
        ? changes.apply(change, authority, signal, FILE_SPACE)
        : changes.undo(change, authority, signal, FILE_SPACE);
      tracker.noteChange(opId ?? id, result.items, signal, 'file');
      const facts = tracker.takeLocalWrite()!;
      expect(facts).toMatchObject({ enqueued: true, records: [], resources: {}, base: null });
      const { submissionId, change: sent } = pending().at(-1)!;
      const keys = sent.records.map((row) => row.key);
      const answer = (records: readonly SyncRecord[] = []): SyncAnswer => ({
        format: 'embedpdf/sync-answer',
        version: 1,
        base: sent.base,
        submissionId,
        records,
        none: records.length ? [] : keys,
        resources: {},
      });
      const refuse = () => settle(answer()).written;
      return { refuse, answer, record: result.record, sent, keys, submissionId };
    });
  return { tracker, write, list, raw, save, job, changes, session, pending, settle };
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
        expect(doc.tracker.snapshot(signal).records).toEqual([]);
        expect(doc.pending()).toHaveLength(1);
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

  test('editing and confirming a single note need no full annotation list', () => {
    const doc = open(fixture());
    const ref = doc.list()[0]!.ref;
    const scans = vi.spyOn(RawAnnotationReader.prototype, 'listOne');
    try {
      const edit = doc.write([update(ref, 'edit')]);
      doc.settle(edit.answer(edit.sent.records));
      expect(scans).not.toHaveBeenCalled();
    } finally {
      scans.mockRestore();
    }
  });

  test('an over-budget transaction rolls back without losing an earlier capture', () => {
    const doc = open(fixture());
    const before = doc.list();
    const edit = doc.write([update(before[0]!.ref, 'one')]);
    const key = encodeSyncKey(edit.keys[0]!);
    const original = doc.tracker.originalOf(key);
    expect(original).toBeDefined();
    // The submissions alone fit exactly. The pending file original tips the edit over.
    const full = vi
      .spyOn(SyncSubmissions.prototype, 'retain')
      .mockReturnValueOnce(DEFAULT_BUNDLE_LIMITS.bundleBytes);
    try {
      expect(() => doc.write([update(before[0]!.ref, 'two')])).toThrow(
        expect.objectContaining({ details: expect.objectContaining({ reason: 'pending-full' }) }),
      );
    } finally {
      full.mockRestore();
    }
    expect(doc.list()[0]?.contents).toBe('one');
    expect(doc.pending()).toHaveLength(1);
    expect(doc.tracker.originalOf(key)).toBe(original);
    edit.refuse();
    expect(doc.list()).toEqual(before);
    expect(doc.tracker.originalOf(key)).toBeUndefined();
  });

  test.each(['confirmed', 'file'])(
    'a server delete keeps %s attachments outside the pending budget',
    (source) => {
      const bytes = fixture();
      const seed = open(bytes);
      const parent = seed.list()[0]!.ref;
      for (const byte of [1, 2]) {
        const child = seed.write([
          {
            type: 'annotations.create',
            page,
            data: {
              subtype: 'file-attachment',
              rect: { left: 10, bottom: 40, right: 30, top: 60 },
              file: { name: byte + '.bin' },
              reply: { to: parent },
            },
            resources: { file: new Uint8Array(9 * 1024).fill(byte).buffer },
          },
        ]);
        seed.settle(child.answer(child.sent.records));
      }
      const doc = source === 'file' ? open(bytes, seed.save()) : seed;
      const before = doc.list();
      const attachments = before.slice(2).map((a) => a.ref);
      expect(attachments).toHaveLength(2);
      const keys = attachments.map((ref) => encodeSyncKey(doc.tracker.keyOf(ref, signal)!));
      const edit = doc.write([update(before[0]!.ref, 'restored')]);
      const root = edit.sent.records[0]!;
      edit.refuse();
      const limits = { ...DEFAULT_BUNDLE_LIMITS, bundleBytes: 16 * 1024, resources: 1 };
      const apply = (record: SyncRecord) =>
        doc.job(() => doc.tracker.apply([record], {}, limits, signal));
      const snapshot = doc.tracker.snapshot(signal);
      expect(doc.pending()).toEqual([]);
      // Roll back after the native removals and their captures, then retry
      // the identical confirmed revision against the restored layer.
      expect(() =>
        doc.job(() => {
          doc.tracker.apply([{ ...root, data: null }], {}, limits, signal);
          for (const key of keys) expect(doc.tracker.originalOf(key)?.removed).toBeDefined();
          throw new Error('after capture');
        }),
      ).toThrow('after capture');
      expect(doc.list()).toEqual(before);
      for (const key of keys) expect(doc.tracker.originalOf(key)).toBeUndefined();
      expect(doc.tracker.snapshot(signal)).toEqual(snapshot);
      apply({ ...root, data: null });
      expect(doc.list()).toHaveLength(1);
      expect(doc.pending()).toEqual([]);
      for (const key of keys) expect(doc.tracker.originalOf(key)?.removed).toBeDefined();
      const positions = doc.tracker.originalOf(keys[0]!)!.removed!.positions;
      expect(doc.tracker.originalOf(keys[1]!)!.removed!.positions).toBe(positions);
      // Only the two children wait. The server already confirmed the parent delete.
      expect(doc.tracker.originalOf(encodeSyncKey(root.key))).toBeUndefined();
      expect(doc.tracker.snapshot(signal).resources).toEqual(snapshot.resources);

      // Leave room for the edit and its original, but not the hidden files.
      const almostFull = vi
        .spyOn(SyncSubmissions.prototype, 'retain')
        .mockReturnValueOnce(DEFAULT_BUNDLE_LIMITS.bundleBytes - 4096);
      try {
        doc.write([update(before[1]!.ref, 'unrelated')]);
      } finally {
        almostFull.mockRestore();
      }
      expect(doc.pending()).toHaveLength(1);
      apply({ ...root, rev: { ...root.rev, n: root.rev.n + 1 } });
      for (const key of keys) expect(doc.tracker.originalOf(key)).toBeUndefined();
      const restoredParent = doc.tracker.refOf(root.key, signal);
      expect(restoredParent).not.toBeNull();
      expect(doc.list().slice(2)).toEqual(
        before.slice(2).map((child) => ({
          ...child,
          reply: { type: 'reply', to: restoredParent },
        })),
      );
      expect(doc.tracker.snapshot(signal).resources).toEqual(snapshot.resources);
    },
  );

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
        key = encodeSyncKey(doc.pending()[0]!.change.records[0]!.key);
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
        doc.tracker.answer(edit.answer(), signal);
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
    const key = encodeSyncKey(edit.keys[0]!);
    const capture = doc.tracker.originalOf(key)!.removed;
    expect(capture).toBeDefined();
    expect(edit.refuse()).toEqual([]);
    expect(doc.tracker.originalOf(key)!.removed).toBe(capture);
    deletion.refuse();
    expect(doc.tracker.originalOf(key)).toBeUndefined();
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

  test('an answer settles one submission even when a local operation id is reused', () => {
    const doc = open(fixture());
    const ref = doc.list()[0]!.ref;
    const first = doc.write([update(ref, 'one')], 'same');
    const second = doc.write([update(ref, 'two')], 'same');
    expect(first.submissionId).not.toBe(second.submissionId);
    expect(doc.pending().map((s) => s.change.opId)).toEqual(['same', 'same']);
    expect(doc.tracker.snapshot(signal).records).toEqual([]);
    const answer = second.answer(second.sent.records);
    expect(doc.settle(answer)).toEqual({ status: 'settled', written: [] });
    expect(doc.settle(answer)).toEqual({ status: 'ignored', written: [] });
    expect(doc.tracker.snapshot(signal).records).toEqual(second.sent.records);
    expect(doc.pending().map((s) => s.submissionId)).toEqual([first.submissionId]);
    expect(first.refuse()).toEqual([]);
    expect(doc.pending()).toEqual([]);
    expect(doc.list()[0]?.contents).toBe('two');
    const third = doc.write([update(ref, 'three')], 'same');
    expect(doc.settle(answer).status).toBe('ignored');
    expect(doc.pending()[0]?.submissionId).toBe(third.submissionId);
    expect(doc.tracker.snapshot(signal).records).toEqual(second.sent.records);
  });

  test('a cancelled middle answer keeps the original delivery order and every byte', () => {
    const doc = open(fixture());
    const ref = doc.list()[0]!.ref;
    doc.write([update(ref, 'one')]);
    const second = doc.write([update(ref, 'two')]);
    doc.write([update(ref, 'three')]);
    const before = doc.pending();
    expect(() =>
      doc.job(() => {
        doc.tracker.answer(second.answer(second.sent.records), signal);
        throw new Error('dropped');
      }),
    ).toThrow('dropped');
    expect(doc.pending()).toEqual(before);
    expect(doc.tracker.snapshot(signal).records).toEqual([]);
    expect(doc.list()[0]?.contents).toBe('three');
  });

  test('a corrupt deferred row, a wrong base or a partial decision cannot settle a batch', () => {
    const doc = open(fixture());
    const [a, b] = doc.list();
    const first = doc.write([update(a!.ref, 'one'), update(b!.ref, 'other')]);
    doc.write([update(a!.ref, 'two')]);
    const before = doc.pending();
    const visible = doc.list();
    const answer = first.answer(first.sent.records);
    const [row, other] = first.sent.records;
    const invalid = { ...row!, data: { ...row!.data!, rect: 'bad' } } as unknown as SyncRecord;
    for (const bad of [
      { ...answer, records: [row!] },
      { ...answer, records: [row!, row!] },
      { ...answer, records: [other!, invalid] },
      {
        ...answer,
        records: [
          { ...row!, data: { ...row!.data!, reply: { type: 'reply' as const, to: row!.key } } },
          other!,
        ],
      },
    ]) {
      expect(() => doc.settle(bad)).toThrow();
      expect(doc.pending()).toEqual(before);
      expect(doc.list()).toEqual(visible);
      expect(doc.tracker.snapshot(signal).records).toEqual([]);
    }
    const wrong = { ...answer, base: { ...answer.base, layerSha256: 'c'.repeat(64) } };
    expect(() => doc.settle(wrong)).toThrow(expect.objectContaining({ code: 'Conflict' }));
    expect(doc.settle(answer).status).toBe('settled');
    expect(() => doc.settle(wrong)).toThrow(expect.objectContaining({ code: 'Conflict' }));
    expect(doc.tracker.snapshot(signal).records).toEqual(first.sent.records);
  });

  test('a server correction at the provisional revision takes effect and is not echoed', () => {
    const doc = open(fixture());
    const edit = doc.write([update(doc.list()[0]!.ref, 'pending')]);
    const row = edit.sent.records[0]!;
    const confirmed = { ...row, data: { ...row.data!, contents: 'corrected' } };
    const result = doc.settle(edit.answer([confirmed]));
    expect(result.written.map((entry) => entry.item.type)).toEqual(['annotations.update']);
    expect(doc.list()[0]?.contents).toBe('corrected');
    expect(doc.pending()).toEqual([]);
    expect(doc.tracker.snapshot(signal).records).toEqual([confirmed]);
  });

  test('a confirmed deletion is in the snapshot behind a visible undo', () => {
    const doc = open(fixture());
    const deletion = doc.write([remove(doc.list()[0]!.ref)]);
    const undo = doc.write(deletion.record);
    expect(doc.settle(deletion.answer(deletion.sent.records)).written).toEqual([]);
    expect(doc.list()).toHaveLength(2);
    expect(doc.tracker.snapshot(signal).records).toEqual(deletion.sent.records);
    undo.refuse();
    expect(doc.list()).toHaveLength(1);
    expect(doc.pending()).toEqual([]);
  });

  test('a broadcast is confirmed while the submission stays pending', () => {
    const doc = open(fixture());
    const edit = doc.write([update(doc.list()[0]!.ref, 'one')]);
    doc.job(() => doc.tracker.apply(edit.sent.records, {}, undefined, signal));
    expect(doc.pending()).toHaveLength(1);
    expect(doc.tracker.snapshot(signal).records).toEqual(edit.sent.records);
    expect(edit.refuse()).toEqual([]);
    expect(doc.list()[0]?.contents).toBe('one');
  });

  test('pending copies can be transferred without losing the drawing needed for an older answer', () => {
    const doc = open(fixture());
    const first = doc.write([stamp()]);
    const second = doc.write([replaceStamp(doc.list()[2]!.ref)]);
    const copy = doc.pending();
    const drawing = Object.values(copy[0]!.change.resources)[0]!;
    structuredClone(copy, { transfer: [drawing.buffer as ArrayBuffer] });
    expect(drawing.byteLength).toBe(0);
    expect(doc.pending()[0]!.change).toEqual(first.sent);
    const answer = first.answer(first.sent.records);
    expect(doc.settle(answer).written).toEqual([]);
    const confirmed = doc.tracker.snapshot(signal);
    expect(confirmed.records).toEqual(first.sent.records);
    expect(confirmed.resources).toEqual(transferableResources(first.sent.resources));
    second.refuse();
    expect(doc.pending()).toEqual([]);
    expect(doc.tracker.snapshot(signal)).toEqual(confirmed);
    expect(doc.settle(answer).status).toBe('ignored');
  });

  test('answers cannot borrow a different submission’s bytes or supply a bad hash', () => {
    const doc = open(fixture());
    const first = doc.write([stamp()]);
    const second = doc.write([replaceStamp(doc.list()[2]!.ref)]);
    const answer = second.answer(first.sent.records);
    const id = Object.keys(first.sent.resources)[0]!;
    expect(() => doc.settle(answer)).toThrow(expect.objectContaining({ code: 'InvalidArg' }));
    expect(() => doc.settle({ ...answer, resources: { [id]: new Uint8Array([0]) } })).toThrow(
      expect.objectContaining({ code: 'InvalidArg' }),
    );
    expect(() =>
      doc.job(() => doc.tracker.apply(first.sent.records, {}, undefined, signal)),
    ).toThrow(expect.objectContaining({ code: 'InvalidArg' }));
    expect(doc.pending()).toHaveLength(2);
    expect(doc.settle({ ...answer, resources: first.sent.resources }).status).toBe('settled');
    first.refuse();
    expect(doc.tracker.snapshot(signal).records).toEqual(first.sent.records);
  });

  test('a full queue rolls back the edit and accepts the same edit once a slot opens', () => {
    const doc = open(fixture());
    const ref = doc.list()[0]!.ref;
    const submit = (text: string) =>
      doc.job((id) => {
        const result = doc.changes.apply([update(ref, text)], authority, signal, FILE_SPACE);
        doc.tracker.noteChange(id, result.items, signal, 'file');
      });
    const first = doc.write([update(ref, '0')]);
    for (let n = 1; n < 1000; n++) submit(String(n));
    expect(() => submit('retry')).toThrow(
      expect.objectContaining({
        code: 'Conflict',
        details: expect.objectContaining({
          reason: 'pending-full',
          limit: 'submissions',
          max: 1000,
          used: 1001,
        }),
      }),
    );
    expect(doc.list()[0]?.contents).toBe('999');
    expect(doc.pending()).toHaveLength(1000);
    first.refuse();
    submit('retry');
    expect(doc.pending()).toHaveLength(1000);
    expect(doc.list()[0]?.contents).toBe('retry');
  }, 30000);

  test('a refused replacement restores the last confirmed stamp with its drawing', () => {
    const bytes = fixture();
    const source = open(bytes);
    const { sent } = source.write([stamp()]);
    const doc = open(bytes);
    doc.job(() =>
      doc.tracker.apply(sent.records, transferableResources(sent.resources), undefined, signal),
    );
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
