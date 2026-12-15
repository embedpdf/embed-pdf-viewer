import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_BUNDLE_LIMITS,
  EngineErrorCode,
  emptySyncState,
  encodeSyncKey,
  highestSeenOf,
  parseSyncChange,
  planSyncAnswer,
  stringifySyncChange,
  syncCheckpointOf,
  type SyncCheckpoint,
  type SyncRecord,
  type SyncSubmission,
} from '../../src/runtime';
import {
  planSyncCheckpoint,
  readSyncCheckpoint,
  type SyncCheckpointContext,
} from '../../src/validation';

async function fixture(name: string): Promise<SyncSubmission> {
  const { input } = JSON.parse(
    readFileSync(new URL(`../../fixtures/sync/${name}.json`, import.meta.url), 'utf8'),
  );
  const { submissionId, change } = input.submission;
  return { submissionId, change: await parseSyncChange(JSON.stringify(change)) };
}

const creation = await fixture('creation');
const attachment = await fixture('resource-reuse');
const base = creation.change.base;
const row = creation.change.records[0]!;
const key = encodeSyncKey(row.key);
const context: SyncCheckpointContext = {
  userId: 'ann',
  base,
  hasPage: (page) => page.objectNumber === 3,
  cameWithFile: () => false,
  resourceIdOf: (bytes) => `sha256-${createHash('sha256').update(bytes).digest('hex')}`,
};
const document = { ...context, shownOf: () => null, linkedTo: () => [], fileOf: () => null };
const revise = (n: number, contents: string): SyncRecord => ({
  ...row,
  rev: { n, session: 'writer' },
  data: { ...row.data!, contents },
});

function saved(): SyncCheckpoint {
  const first = revise(1, 'first');
  const second = revise(2, 'second');
  const visible = revise(3, 'visible');
  const confirmed = revise(9, 'confirmed');
  return syncCheckpointOf(
    context,
    'generation',
    {
      ...emptySyncState('server'),
      records: new Map([[key, visible]]),
      server: {
        keptAside: new Map([[key, confirmed]]),
        unanswered: new Map([
          [
            key,
            [
              { submissionId: 'a', rev: first.rev },
              { submissionId: 'b', rev: second.rev },
            ],
          ],
        ]),
      },
    },
    [first, second].map((record, i) => ({
      position: i * 5,
      submissionId: i ? 'b' : 'a',
      change: { ...creation.change, records: [record] },
    })),
    () => ({}),
  );
}

describe('server checkpoint', () => {
  it('keeps visible, confirmed and submitted values separate through late answers', () => {
    const restored = readSyncCheckpoint(saved(), context);
    expect(restored.effective[0]?.data?.contents).toBe('visible');
    expect(restored.pending.map((entry) => entry.change.opId)).toEqual(['edit', 'edit']);
    expect(restored.server.unanswered.get(key)?.map((entry) => entry.submissionId)).toEqual([
      'a',
      'b',
    ]);
    const state = {
      ...emptySyncState(),
      records: new Map([[key, restored.effective[0]!]]),
      server: restored.server,
    };
    expect(highestSeenOf(state, key)).toBe(9);
    const answer = { records: [], none: [row.key] };
    const plan = planSyncAnswer({ state, document, keys: [row.key], submissionId: 'b', answer });
    expect(plan.writes).toEqual([]);
    const last = planSyncAnswer({
      state: { ...state, ...plan.pending },
      document,
      keys: [row.key],
      submissionId: 'a',
      answer,
    });
    expect(last.accepted.get(key)?.data?.contents).toBe('confirmed');
    expect(last.pending.server?.unanswered.size).toBe(0);
    expect(last.pending.server?.keptAside.size).toBe(0);
  });

  it('preserves the original request including resource order and shares one detached copy per hash', () => {
    const file = attachment.change.records[0]!;
    const next = new Uint8Array([55, 9, 8, 7, 66]).subarray(1, 4);
    const id = context.resourceIdOf(next);
    const other = {
      ...file,
      key: { kind: 'named', page: row.data!.page, name: 'other' } as const,
      resources: { file: id },
    };
    const records = [file, other];
    const resources = { [id]: next, ...attachment.change.resources };
    const change = { ...attachment.change, records, resources };
    const state = {
      ...emptySyncState('server'),
      records: new Map(records.map((r) => [encodeSyncKey(r.key), r])),
    };
    const copy = syncCheckpointOf(
      context,
      'one',
      state,
      [{ position: 7, submissionId: 'a', change }],
      () => resources,
    );
    const restored = readSyncCheckpoint(copy, context);
    expect(stringifySyncChange(restored.pending[0]!.change)).toBe(stringifySyncChange(change));
    expect(restored.pending[0]!.change.resources[id]).toBe(restored.resources[id]);
    expect(restored.resources[id]!.buffer.byteLength).toBe(3);
    expect(restored.resources[id]).not.toBe(next);
    expect(restored.resources[id]).not.toBe(copy.resources[id]);
    expect(restored.effective[0]).not.toBe(file);
    expect(restored.pending[0]?.position).toBe(7);
    next[0] = 0;
    expect(restored.resources[id]![0]).toBe(9);
    const missing = { ...copy, resources: attachment.change.resources };
    expect(() => readSyncCheckpoint(missing, context)).toThrow(/missing/);
    expect(() => readSyncCheckpoint({ ...copy, resources }, context)).toThrow(/hash/);
    expect(() =>
      readSyncCheckpoint({ ...saved(), resources: attachment.change.resources }, context),
    ).toThrow(/unreferenced/);
  });

  it('omits file revisions and accepts more confirmed rows than one legal transfer', () => {
    const file = { ...row, rev: { n: 0, session: '' } };
    const copy = syncCheckpointOf(
      context,
      'one',
      { ...emptySyncState('server'), records: new Map([[key, file]]) },
      [],
      () => ({}),
    );
    expect(copy.effective).toEqual([]);
    const effective = Array.from({ length: DEFAULT_BUNDLE_LIMITS.items + 1 }, (_, i) => ({
      ...row,
      key: { kind: 'named' as const, page: row.data!.page, name: 'shape' + i },
      data: null,
    }));
    const checked = readSyncCheckpoint({ ...copy, effective }, context);
    expect(planSyncCheckpoint(checked, document).accepted.size).toBe(effective.length);
  });

  it('restores children saved before their parent even when temporary waits exceed a transfer', () => {
    const children = Array.from({ length: DEFAULT_BUNDLE_LIMITS.items + 1 }, (_, i) => ({
      ...row,
      key: { kind: 'named' as const, page: row.data!.page, name: 'child-' + i },
      data: { ...row.data!, reply: { type: 'reply' as const, to: row.key } },
    }));
    const checked = readSyncCheckpoint(
      { ...saved(), effective: [...children, row], pending: [], keptAside: [] },
      context,
    );
    const plan = planSyncCheckpoint(checked, document);
    expect(plan.writes).toHaveLength(children.length + 1);
    expect([...plan.waiting.values()].every((row) => row === null)).toBe(true);
    expect([...plan.waitingByLink.values()].every((keys) => keys.size === 0)).toBe(true);
  });

  it('releases each saved reply before moving to the next independent thread', () => {
    const named = (name: string) => ({ kind: 'named' as const, page: row.data!.page, name });
    const effective = [1, 2, 3].flatMap((i) => {
      const parent = { ...row, key: named('parent-' + i) };
      return [
        {
          ...row,
          key: named('reply-' + i),
          data: { ...row.data!, reply: { type: 'reply' as const, to: parent.key } },
        },
        parent,
      ];
    });
    const checked = readSyncCheckpoint(
      { ...saved(), effective, pending: [], keptAside: [] },
      context,
    );
    const plan = planSyncCheckpoint(checked, document);
    expect(plan.writes.map((w) => w.type === 'create' && w.record.key)).toEqual(
      [1, 2, 3].flatMap((i) => [named('parent-' + i), named('reply-' + i)]),
    );
    expect([...plan.accepted.keys()]).toEqual(effective.map((r) => encodeSyncKey(r.key)));
  });

  it('counts shared bytes once for pending writes and allows a larger confirmed history', () => {
    const blobs = [new Uint8Array(26 * 1024 * 1024), new Uint8Array(26 * 1024 * 1024)];
    blobs[1]![0] = 1;
    const ids = blobs.map((bytes) => context.resourceIdOf(bytes));
    const resources = Object.fromEntries(ids.map((id, i) => [id, blobs[i]!]));
    const effective = ids.map((id, i) => ({
      ...attachment.change.records[0]!,
      key: { kind: 'named' as const, page: row.data!.page, name: 'large-' + i },
      resources: { file: id },
    }));
    const copy = { ...saved(), effective, resources, pending: [], keptAside: [] };
    expect(readSyncCheckpoint(copy, context).effective).toHaveLength(2);
    const pending = effective.map((record, position) => ({
      submissionId: 'large-' + position,
      position,
      change: { ...attachment.change, records: [record], resources: [ids[position]!] },
    }));
    expect(() => readSyncCheckpoint({ ...copy, pending }, context)).toThrow(
      expect.objectContaining({ code: EngineErrorCode.PayloadTooLarge }),
    );
    const repeated = [pending[0]!, { ...pending[0]!, position: 1, submissionId: 'second' }];
    expect(readSyncCheckpoint({ ...copy, pending: repeated }, context).pending).toHaveLength(2);
  });

  it('checks the version before any version-specific fields and requires the opening file, layer and writer', () => {
    const copy = saved();
    expect(() => readSyncCheckpoint({ format: copy.format, version: 2 }, context)).toThrow(
      expect.objectContaining({
        code: EngineErrorCode.InvalidArg,
        details: { reason: 'unsupported-version', expected: 1, received: 2 },
      }),
    );
    expect(() => readSyncCheckpoint(copy, { ...context, userId: 'bob' })).toThrow(
      expect.objectContaining({ code: EngineErrorCode.Forbidden }),
    );
    for (const other of [
      { sha256: 'a'.repeat(64) },
      { layerSha256: 'b'.repeat(64) },
      { sizeBytes: 2 },
    ]) {
      expect(() => readSyncCheckpoint(copy, { ...context, base: { ...base, ...other } })).toThrow(
        expect.objectContaining({ code: EngineErrorCode.Conflict }),
      );
    }
    expect(() => readSyncCheckpoint(copy, { ...context, hasPage: () => false })).toThrow(/page/);
  });

  it('names malformed checkpoint data from shared validators and preserves specific reasons', () => {
    const copy = saved();
    const [first] = copy.pending;
    const pending = (change: object) => ({
      pending: [{ ...first!, change: { ...first!.change, ...change } }],
    });
    const unexpected = { ...row, unknown: true };
    for (const bad of [
      { version: null },
      { base: { ...base, unexpected: true } },
      { effective: [unexpected] },
      { keptAside: [unexpected] },
      pending({ records: [unexpected] }),
      pending({ version: null }),
    ]) {
      expect(() => readSyncCheckpoint({ ...copy, ...bad }, context)).toThrow(
        expect.objectContaining({
          code: EngineErrorCode.InvalidArg,
          details: expect.objectContaining({ reason: 'invalid-checkpoint' }),
        }),
      );
    }
    expect(() => readSyncCheckpoint({ ...copy, ...pending({ version: 2 }) }, context)).toThrow(
      expect.objectContaining({
        code: EngineErrorCode.InvalidArg,
        details: { reason: 'unsupported-version', expected: 1, received: 2 },
      }),
    );
    expect(() =>
      readSyncCheckpoint(
        { ...copy, ...pending({ base: { ...base, sizeBytes: base.sizeBytes + 1 } }) },
        context,
      ),
    ).toThrow(
      expect.objectContaining({
        code: EngineErrorCode.Conflict,
        details: expect.objectContaining({ reason: 'other-version' }),
      }),
    );
  });

  it('rejects inconsistent indexes and malformed rows even when hidden behind a newer edit', () => {
    const copy = saved();
    const [a, b] = copy.pending;
    const pending = (change: object) => ({
      pending: [{ ...a!, change: { ...a!.change, ...change } }, b!],
    });
    const invalid = [
      { format: 'other' },
      { generation: '' },
      { pending: [] },
      { effective: [] },
      { effective: [row, row] },
      { keptAside: [row, row] },
      { effective: [revise(1, 'old')] },
      { pending: [b, a] },
      { pending: [a, { ...b, position: 0 }] },
      { pending: [a, { ...b, submissionId: 'a' }] },
      {
        pending: Array.from({ length: 1001 }, (_, i) => ({
          ...a,
          position: i,
          submissionId: String(i),
        })),
      },
      { keptAside: [{ ...row, data: { ...row.data, rect: null } }] },
      pending({ base: { ...base, sizeBytes: 1 } }),
      pending({ version: 2 }),
      pending({ records: [] }),
      pending({ records: [row, row] }),
      pending({ records: [{ ...row, rev: { n: 0, session: 'writer' } }] }),
      pending({
        records: [{ ...row, data: { ...row.data, reply: { to: row.key, type: 'reply' } } }],
      }),
      pending({ records: [{ ...row, data: { ...row.data, subtype: 'widget' } }] }),
      pending({ records: [{ ...row, data: { ...row.data, rect: null } }] }),
      pending({ records: [{ ...row, resources: { file: 'wrong' } }] }),
    ];
    for (const bad of invalid) {
      expect(() => readSyncCheckpoint({ ...copy, ...bad }, context)).toThrow(
        expect.objectContaining({ code: expect.any(String) }),
      );
    }
  });
});
