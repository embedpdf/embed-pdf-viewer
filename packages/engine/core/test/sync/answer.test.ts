import { describe, expect, it } from 'vitest';

import { EngineErrorCode } from '../../src/errors/EngineErrorCode';
import { answeredRecordOf, planSyncAnswer } from '../../src/sync/answer';
import { decodeSyncKey, encodeSyncKey } from '../../src/sync/key';
import type { SyncRecord } from '../../src/sync/types';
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
  it('refuses an answer that leaves a key of the change out, or holds a record that is not valid', () => {
    const device = answered();
    const change = device.update(NOTE, { contents: 'mine' })!;
    const input = {
      state: device.state,
      opId: change.opId,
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

  it('changes nothing when an answer arrives a second time', () => {
    const device = answered();
    const first = device.update(NOTE, { contents: 'one' })!;
    const second = device.update(NOTE, { contents: 'two' })!;
    device.answer(first.opId, { records: [row(1, 'one')], none: [] });
    device.answer(second.opId, { records: [row(2, 'two')], none: [] });
    const again = planSyncAnswer({
      state: device.state,
      opId: first.opId,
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
