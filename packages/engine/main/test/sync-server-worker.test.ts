import {
  EventHub,
  toPageRef,
  type DocumentEvent,
  type SyncAnswer,
  type SyncSubmission,
  type WorkerRequest,
  type WorkerResponse,
  type WorkerResultPayload,
} from '@embedpdf/engine-core/runtime';
import { createPdfRuntime } from '@embedpdf/engine-runtime';
import { describe, expect, test } from 'vitest';

import { pdf } from './helpers/miniPdf';
import { makePng } from './helpers/syncNetwork';
import { WorkerHost } from '../../services/src/worker-host/WorkerHost';
import { LocalSyncTable } from '../src/document/LocalDocumentSync';

const page = toPageRef(3);
const authority = { identity: { userId: 'ann' }, grants: null, protection: null };
const rect = { x: 20, y: 30, width: 60, height: 40 };
const bytes = pdf({
  1: '<< /Type /Catalog /Pages 2 0 R >>',
  2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
  3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate 90 /Resources <<>> /Annots [] >>',
});

type Job = WorkerRequest extends infer T
  ? T extends { kind: string }
    ? Omit<T, 'jobId' | 'docId'>
    : never
  : never;

/** Check the worker protocol and transferred buffers independently of the public handle. */
async function worker(prefer: 'wasm' | 'native', order: 'client' | 'server' = 'server') {
  const runtime = await createPdfRuntime({ prefer });
  const hub = new EventHub();
  const events: DocumentEvent[] = [];
  hub.subscribe((event) => events.push(event));
  const table = new LocalSyncTable(hub, order);
  let id = 0;
  let received: WorkerResponse | undefined;
  let transfers = 0;
  const host = new WorkerHost(runtime, (pack) => {
    transfers = pack.transfer.length;
    received = structuredClone(pack.payload, { transfer: [...pack.transfer] });
  });
  const docId = 'room';
  function send(job: Job): WorkerResultPayload {
    received = undefined;
    const ask = table.ask();
    host.receive(structuredClone({ ...job, docId, jobId: ++id }) as WorkerRequest);
    const response = received as WorkerResponse | undefined;
    if (!response) throw new Error('expected a synchronous worker job');
    if (response.kind === 'reject') throw response.error;
    table.notice(response.result, ask);
    return response.result;
  }
  function open() {
    send({
      kind: 'open.fatMem',
      effect: 'open',
      bytes: bytes.slice().buffer,
      password: null,
      sync: { session: 'writer', order },
    });
  }
  open();
  function pending() {
    const payload = send({ kind: 'sync.pending', effect: 'snapshot' });
    if (payload.tag !== 'sync.pending') throw new Error(payload.tag);
    return payload.submissions;
  }
  function answer(value: SyncAnswer, opId = 'settle-' + id) {
    const result = send({ kind: 'sync.answer', effect: 'write', opId, answer: value });
    if (result.tag !== 'sync.answer') throw new Error(result.tag);
    return result;
  }
  function create(opId: string, drawing?: Uint8Array) {
    return send({
      kind: 'annotations.create',
      effect: 'write',
      opId,
      authority,
      syncSendsNothing: true,
      page,
      ...(drawing
        ? {
            draft: { subtype: 'stamp' as const, rect, name: 'Approved' },
            resources: { appearance: drawing.slice().buffer },
          }
        : { draft: { subtype: 'square' as const, rect, contents: 'local' } }),
    });
  }
  return {
    send,
    open,
    answer,
    pending,
    create,
    events,
    transfers: () => transfers,
    async close() {
      table.close();
      send({ kind: 'shutdown' });
      await runtime.destroy();
    },
  };
}

function refuse({ change, submissionId }: SyncSubmission): SyncAnswer {
  return {
    format: 'embedpdf/sync-answer',
    version: 1,
    submissionId,
    base: change.base,
    records: [],
    none: change.records.map((r) => r.key),
    resources: {},
  };
}

describe.each(['wasm', 'native'] as const)('server jobs on %s', (prefer) => {
  test('a replay queues nothing, a correction emits one remote event and no undo entry', async () => {
    const doc = await worker(prefer);
    try {
      expect(doc.create('retry')).toMatchObject({
        sync: { enqueued: true, records: [], resources: {} },
      });
      expect(doc.transfers()).toBe(0);
      expect(doc.create('retry')).not.toHaveProperty('sync');
      const pending = doc.pending();
      expect(pending).toHaveLength(1);
      const submission = pending[0]!;
      const row = submission.change.records[0]!;
      const corrected = {
        ...row,
        rev: { n: 1, session: 'server' },
        data: { ...row.data!, contents: 'corrected' },
      };
      const answer = { ...refuse(submission), records: [corrected], none: [] };
      expect(() => doc.answer({ ...answer, none: [row.key] })).toThrow();
      expect(doc.events).toEqual([]);
      expect(doc.pending()).toEqual(pending);
      const result = doc.answer(answer, 'correction');
      expect(result).toMatchObject({
        status: 'settled',
        written: [
          { item: { type: 'annotations.update', annotation: { rect, contents: 'corrected' } } },
        ],
      });
      expect(result).not.toHaveProperty('sync');
      expect(doc.answer(answer)).toMatchObject({ status: 'ignored', written: [] });
      expect(doc.events).toMatchObject([
        { type: 'annotations.updated', origin: { kind: 'remote', sessionId: 'server' } },
      ]);
      expect(doc.pending()).toEqual([]);
      expect(() =>
        doc.send({
          kind: 'document.apply',
          effect: 'write',
          opId: 'undo',
          authority,
          change: { undoOf: 'correction' },
        }),
      ).toThrow(expect.objectContaining({ code: 'UndoUnavailable' }));
    } finally {
      await doc.close();
    }
  });

  test('a shared drawing transfers once per read and a confirmed answer has no event', async () => {
    const doc = await worker(prefer);
    try {
      const drawing = makePng(8, 4, [255, 0, 0, 255]);
      doc.create('a', drawing);
      doc.create('b', drawing);
      const submissions = doc.pending();
      expect(doc.transfers()).toBe(1);
      expect(doc.pending()).toEqual(submissions);
      for (const submission of submissions) {
        expect(
          doc.answer({ ...refuse(submission), records: submission.change.records, none: [] }),
        ).toMatchObject({ status: 'settled', written: [] });
      }
      expect(doc.pending()).toEqual([]);
      expect(doc.events).toEqual([]);
      const snapshot = doc.send({ kind: 'sync.snapshot', effect: 'snapshot' });
      if (snapshot.tag !== 'sync.snapshot') throw new Error(snapshot.tag);
      expect(snapshot.records).toHaveLength(2);
      expect(Object.values(snapshot.resources)).toHaveLength(1);
    } finally {
      await doc.close();
    }
  });

  test('an answer from a previous open is ignored and cannot settle a new write using the same id', async () => {
    const doc = await worker(prefer);
    try {
      doc.create('same');
      const old = refuse(doc.pending()[0]!);
      doc.send({ kind: 'close', effect: 'close' });
      doc.open();
      doc.create('same');
      expect(doc.answer(old).status).toBe('ignored');
      const [current] = doc.pending();
      expect(current!.submissionId).not.toBe(old.submissionId);
      expect(doc.answer(refuse(current!))).toMatchObject({
        status: 'settled',
        written: [{ item: { type: 'annotations.delete' } }],
      });
      expect(doc.events).toMatchObject([
        { type: 'annotations.deleted', origin: { kind: 'remote' } },
      ]);
      expect(doc.pending()).toEqual([]);
    } finally {
      await doc.close();
    }
  });

  test('a client session rejects both server jobs', async () => {
    const doc = await worker(prefer, 'client');
    try {
      expect(doc.pending).toThrow(expect.objectContaining({ code: 'InvalidArg' }));
      expect(() =>
        doc.answer({
          format: 'embedpdf/sync-answer',
          version: 1,
          submissionId: 'x',
          base: { sha256: 'a'.repeat(64), sizeBytes: 1 },
          records: [],
          none: [],
          resources: {},
        }),
      ).toThrow(expect.objectContaining({ code: 'InvalidArg' }));
    } finally {
      await doc.close();
    }
  });
});
