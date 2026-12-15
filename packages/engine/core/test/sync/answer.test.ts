import { describe, expect, it } from 'vitest';

import { EngineErrorCode } from '../../src/errors/EngineErrorCode';
import { answeredRecordOf, planSyncAnswer } from '../../src/sync/answer';
import { decodeSyncKey, encodeSyncKey } from '../../src/sync/key';
import type { SyncRecord } from '../../src/sync/types';
import { DEFAULT_BUNDLE_LIMITS } from '../../src/transfer/bundleLimits';
import { SimDevice, SimFile } from '../helpers/syncDevices';

const NOTE = 'named:3:file-note';
const row = (n: number, contents: string): SyncRecord => ({
  type: 'annotation',
  key: decodeSyncKey(NOTE)!,
  rev: { n, session: 'me' },
  data: {
    subtype: 'text',
    page: { kind: 'objectNumber', objectNumber: 3 },
    nm: 'file-note',
    reply: null,
    open: false,
    contents,
  } as never,
  resources: {},
});
const answered = () => new SimDevice('me', new SimFile(), true);

describe('planSyncAnswer', () => {
  it('settles a correction that hides more children than one transfer can hold', () => {
    const device = answered();
    const local = device.update(NOTE, { contents: 'pending' })!;
    const deletion = { ...row(2, ''), data: null };
    const plan = planSyncAnswer({
      state: device.state,
      submissionId: local.opId,
      keys: [deletion.key],
      answer: { records: [deletion], none: [] },
      document: device.view,
      limits: { ...DEFAULT_BUNDLE_LIMITS, items: 1 },
    });
    expect(plan.pending.server!.unanswered.size).toBe(0);
    expect([...plan.waiting.values()].filter(Boolean)).toHaveLength(2);
    expect(plan.accepted.get(NOTE)).toEqual(deletion);
  });

  it('keeps client state free of server queues and rejects a server answer', () => {
    const client = new SimDevice('me', new SimFile(), false);
    const local = client.update(NOTE, { contents: 'local' })!;
    expect(client.state.server).toBeUndefined();
    expect(() =>
      planSyncAnswer({
        state: client.state,
        submissionId: local.opId,
        keys: [decodeSyncKey(NOTE)!],
        answer: { records: [row(7, 'remote')], none: [] },
        document: client.view,
      }),
    ).toThrow(expect.objectContaining({ code: EngineErrorCode.InvalidArg }));
    expect(client.state.records.get(NOTE)?.data?.contents).toBe('local');
  });

  it('installs a confirmed row even when it shares the local provisional revision', () => {
    const device = answered();
    const local = device.update(NOTE, { contents: 'pending' })!;
    const confirmed = row(1, 'server edit');
    expect(local.records[0]!.rev).toEqual(confirmed.rev);
    device.answer(local.opId, { records: [confirmed], none: [] });
    expect(device.state.records.get(NOTE)).toEqual(confirmed);
    expect(device.annotationAt(NOTE)?.contents).toBe('server edit');
    expect(device.state.server!.unanswered.size).toBe(0);
  });

  it('keeps its own copy of a confirmed row while the local write awaits an answer', () => {
    const device = answered();
    const local = device.update(NOTE, { contents: 'local' })!;
    const confirmed = row(7, 'confirmed');
    const result = device.receive([confirmed]);
    expect(result.keptAside[0]).toBe(confirmed);
    Object.assign(confirmed.data!, { contents: 'changed by caller' });
    device.answer(local.opId, { records: [row(4, 'older')], none: [] });
    expect(device.state.records.get(NOTE)?.data?.contents).toBe('confirmed');
  });

  it('keeps the newest confirmed row across pending edits with older answers', () => {
    const device = answered();
    const confirmed = row(9, 'last confirmed');
    device.receive([confirmed]);
    const first = device.update(NOTE, { contents: 'first edit' })!;
    const second = device.update(NOTE, { contents: 'second edit' })!;
    device.answer(second.opId, { records: [row(8, 'stale')], none: [] });
    expect(device.annotationAt(NOTE)?.contents).toBe('second edit');
    device.answer(first.opId, { records: [], none: [decodeSyncKey(NOTE)!] });
    expect(device.annotationAt(NOTE)?.contents).toBe('last confirmed');
    expect(device.state.records.get(NOTE)).toEqual(confirmed);
    expect(device.state.server!.keptAside.size).toBe(0);
  });

  it('refuses an answer that leaves a key of the change out, or holds a record that is not valid', () => {
    const device = answered();
    const change = device.update(NOTE, { contents: 'mine' })!;
    const input = {
      state: device.state,
      submissionId: change.opId,
      keys: [decodeSyncKey(NOTE)!],
      document: device.view,
    };
    expect(() => planSyncAnswer({ ...input, answer: { records: [], none: [] } })).toThrow(
      expect.objectContaining({ code: EngineErrorCode.InvalidArg }),
    );
    expect(() =>
      planSyncAnswer({
        ...input,
        answer: { records: [{ ...row(1, 'x'), rev: { n: 0, session: '' } }], none: [] },
      }),
    ).toThrow(expect.objectContaining({ code: EngineErrorCode.InvalidArg }));
  });

  it('rejects repeated, extra and conflicting answers before consuming any key', () => {
    const device = answered();
    const local = device.update(NOTE, { contents: 'pending' })!;
    const key = decodeSyncKey(NOTE)!;
    const other = decodeSyncKey('named:3:extra')!;
    const stored = row(2, 'server');
    for (const answer of [
      { records: [stored, stored], none: [] },
      { records: [stored], none: [key] },
      { records: [], none: [key, key] },
      { records: [stored], none: [other] },
      { records: [], none: [other] },
    ]) {
      expect(() =>
        planSyncAnswer({
          state: device.state,
          submissionId: local.opId,
          keys: [key],
          answer,
          document: device.view,
        }),
      ).toThrow(expect.objectContaining({ code: EngineErrorCode.InvalidArg }));
    }
    expect(device.state.server!.unanswered.size).toBe(1);
  });

  it('removes an annotation the change made when the server has no row for it', () => {
    const device = answered();
    const change = device.create({ subtype: 'square' })!;
    const key = change.records[0]!.key;
    device.answer(change.opId, { records: [], none: [key] });
    expect(device.annotationAt(encodeSyncKey(key))).toBeNull();
    expect(device.state.records.has(encodeSyncKey(key))).toBe(false);
  });

  it('puts an annotation from the file back as the file has it when the server has no row for it', () => {
    const device = answered();
    const change = device.update(NOTE, { contents: 'refused' })!;
    device.answer(change.opId, { records: [], none: [decodeSyncKey(NOTE)!] });
    expect(device.plans.at(-1)!.writes.map((write) => write.type)).toEqual(['revert']);
    expect(device.annotationAt(NOTE)!.contents).toBe('from the file');
  });

  it('shows the server row, whose n is the server’s own', () => {
    const device = answered();
    const change = device.update(NOTE, { contents: 'mine' })!;
    device.answer(change.opId, { records: [row(7, 'stored')], none: [] });
    expect(device.annotationAt(NOTE)!.contents).toBe('stored');
    expect(device.state.records.get(NOTE)!.rev.n).toBe(7);
  });

  it('reads the file only if no outstanding edit or confirmed row can win', () => {
    const device = answered();
    const first = device.update(NOTE, { contents: 'first' })!;
    const second = device.update(NOTE, { contents: 'second' })!;
    const keys = [decodeSyncKey(NOTE)!];
    const refuse = (opId: string) =>
      planSyncAnswer({
        state: device.state,
        submissionId: opId,
        keys,
        answer: { records: [], none: keys },
        document: {
          ...device.view,
          fileOf: () => {
            throw new Error('unexpected file read');
          },
        },
      });
    expect(refuse(first.opId).writes).toEqual([]);
    device.answer(first.opId, { records: [], none: keys });
    device.receive([row(4, 'confirmed')]);
    expect(refuse(second.opId).writes).toEqual([{ type: 'update', record: row(4, 'confirmed') }]);
  });

  it('changes nothing when an answer arrives a second time', () => {
    const device = answered();
    const first = device.update(NOTE, { contents: 'one' })!;
    const second = device.update(NOTE, { contents: 'two' })!;
    device.answer(first.opId, { records: [row(1, 'one')], none: [] });
    device.answer(second.opId, { records: [row(2, 'two')], none: [] });
    const again = planSyncAnswer({
      state: device.state,
      submissionId: first.opId,
      keys: [decodeSyncKey(NOTE)!],
      answer: { records: [row(1, 'one')], none: [] },
      document: device.view,
    });
    expect(again.writes).toEqual([]);
    expect(again.accepted.size).toBe(0);
    expect(device.state.records.get(NOTE)!.rev.n).toBe(2);
  });
});

describe('answeredRecordOf', () => {
  it('is the later of the answer and what was kept aside', () => {
    expect(answeredRecordOf(row(2, 'row'), row(3, 'aside'))!.data!.contents).toBe('aside');
    expect(answeredRecordOf(row(3, 'row'), row(2, 'aside'))!.data!.contents).toBe('row');
    expect(answeredRecordOf(null, row(2, 'aside'))!.data!.contents).toBe('aside');
    expect(answeredRecordOf(row(2, 'row'), null)!.data!.contents).toBe('row');
    expect(answeredRecordOf(null, null)).toBeNull();
  });
});
