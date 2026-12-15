import { describe, expect, it } from 'vitest';

import { EngineErrorCode } from '../../src/errors/EngineErrorCode';
import { toPageRef } from '../../src/identity/PageRef';
import {
  assertSyncAnswer,
  assertSyncInput,
  parseSyncAnswer,
  parseSyncChange,
  parseSyncSnapshot,
  splitSyncSnapshot,
  stringifySyncAnswer,
  stringifySyncChange,
  stringifySyncSnapshot,
} from '../../src/sync/codec';
import {
  SYNC_CHANGE_FORMAT,
  SYNC_CHANGE_VERSION,
  type SyncChange,
  type SyncRecord,
} from '../../src/sync/types';
import { resourceIdOf, type ResourceId } from '../../src/transfer/bundle';
import { DEFAULT_BUNDLE_LIMITS, manifestBytesOf } from '../../src/transfer/bundleLimits';

const page = toPageRef(3);
const drawing = new Uint8Array([1, 2, 3, 4, 5]);

async function change(): Promise<SyncChange> {
  const id = await resourceIdOf(drawing);
  const stamp: SyncRecord = {
    type: 'annotation',
    key: { kind: 'named', page, name: 'stamp' },
    rev: { n: 3, session: 's' },
    data: { subtype: 'stamp', page, nm: 'stamp', reply: null, contents: 'approved' } as never,
    resources: { appearance: id },
  };
  const deleted: SyncRecord = {
    type: 'annotation',
    key: { kind: 'base', ref: { kind: 'baseIndex', page, baseIndex: 0 } },
    rev: { n: 1, session: 's' },
    data: null,
    owner: { author: 'Ann', userId: 'ann', createdBy: 'ann', groupId: null },
    resources: {},
  };
  return {
    format: SYNC_CHANGE_FORMAT,
    version: SYNC_CHANGE_VERSION,
    base: { sha256: 'a'.repeat(64), sizeBytes: 1000 },
    opId: 'op-1',
    records: [stamp, deleted],
    resources: { [id]: drawing } as Record<ResourceId, Uint8Array>,
  };
}

/** The JSON of a change with `edit` made to it. */
async function edited(edit: (value: Record<string, any>) => void): Promise<string> {
  const value = JSON.parse(stringifySyncChange(await change()));
  edit(value);
  return JSON.stringify(value);
}

const invalid = expect.objectContaining({ code: EngineErrorCode.InvalidArg });
const tooLarge = (limit: string) =>
  expect.objectContaining({
    code: EngineErrorCode.PayloadTooLarge,
    details: expect.objectContaining({ limit }),
  });

describe('assertSyncInput', () => {
  it('bounds a trusted transfer while leaving individual record decisions to the planner', async () => {
    const input = await change();
    const invalidRow = { ...input.records[0]!, type: 'unknown' } as never;
    expect(() => assertSyncInput({ ...input, records: [invalidRow] }, 'envelope')).not.toThrow();
    const chunk = new Uint8Array(1024 * 1024);
    const resources = Object.fromEntries(
      Array.from({ length: 51 }, (_, n) => ['sha256-' + n.toString(16).padStart(64, '0'), chunk]),
    );
    expect(() => assertSyncInput({ ...input, resources }, 'envelope')).toThrow(
      tooLarge('bundleBytes'),
    );
  });

  it('identifies an unsupported version before checking version-specific fields', async () => {
    const future = { format: 'embedpdf/sync', version: 2, extra: true };
    const error = expect.objectContaining({
      code: 'InvalidArg',
      details: { reason: 'unsupported-version', expected: 1, received: 2 },
    });
    expect(() => stringifySyncChange(future as never)).toThrow(error);
    await expect(parseSyncChange(JSON.stringify(future))).rejects.toThrow(error);
    const answer = { ...future, format: 'embedpdf/sync-answer' };
    expect(() => stringifySyncAnswer(answer as never)).toThrow(error);
    await expect(parseSyncAnswer(JSON.stringify(answer))).rejects.toThrow(error);
  });

  it('checks both in-memory formats and refuses a partial change envelope', async () => {
    const input = await change();
    const { base, records, resources } = input;
    const snapshot = { base, records, resources };
    expect(() => assertSyncInput(input)).not.toThrow();
    expect(() => assertSyncInput(snapshot)).not.toThrow();
    expect(() => assertSyncInput({ ...snapshot, opId: 'missing-version' })).toThrow(invalid);
    expect(() => assertSyncInput({ ...snapshot, resources: {} })).toThrow(invalid);
    expect(() => assertSyncInput({ ...snapshot, base: { ...base, sha256: 'bad' } })).toThrow(
      invalid,
    );
    const many = Array.from({ length: DEFAULT_BUNDLE_LIMITS.items + 1 }, () => records[0]!);
    expect(() => assertSyncInput({ ...snapshot, records: many })).toThrow(tooLarge('items'));
  });
});

describe('stringifySyncChange and parseSyncChange', () => {
  it('give back the change, its bytes included', async () => {
    const original = await change();
    expect(await parseSyncChange(stringifySyncChange(original))).toEqual(original);
  });

  it('give back the saved layer of a file version, when it has one', async () => {
    const layered = { ...(await change()) };
    layered.base = { ...layered.base, layerSha256: 'b'.repeat(64) };
    expect(await parseSyncChange(stringifySyncChange(layered))).toEqual(layered);
    expect((await parseSyncChange(stringifySyncChange(await change()))).base).not.toHaveProperty(
      'layerSha256',
    );
  });

  it('refuse text that is no change of this format', async () => {
    const cases: Array<(value: Record<string, any>) => void> = [
      (value) => (value.format = 'other'),
      (value) => (value.version = 2),
      (value) => (value.extra = true),
      (value) => (value.base = { sha256: 'nope', sizeBytes: 1 }),
      (value) => (value.base = { sha256: 'a'.repeat(64), sizeBytes: -1 }),
      (value) => (value.base = { ...value.base, layerSha256: 'nope' }),
      (value) => (value.base = { ...value.base, layerSha256: null }),
      (value) => (value.base = { ...value.base, layer: 'b'.repeat(64) }),
      (value) => (value.opId = ''),
      (value) => (value.records = {}),
      (value) => (value.records[0].extra = 1),
      (value) => (value.records[0].type = 'form-value'),
      (value) => (value.records[0].key = 'named:3:stamp'),
      (value) => (value.records[0].rev = { n: '3', session: 's' }),
      (value) => (value.records[0].rev = { n: 3 }),
      (value) => (value.records[0].data = { contents: 'no subtype' }),
      (value) => (value.records[0].resources = { sound: value.records[0].resources.appearance }),
      (value) => (value.records[0].resources = { appearance: 'sha256-nope' }),
      (value) => (value.records[1].resources = { appearance: `sha256-${'b'.repeat(64)}` }),
      (value) => (value.records[0].resources = {}),
      (value) => (value.resources = { 'not-an-id': 'AQID' }),
      (value) => (value.records[0].owner = value.records[1].owner),
      (value) => (value.records[1].owner = { userId: 'ann' }),
      (value) => (value.records[1].owner = { ...value.records[1].owner, extra: 1 }),
      (value) => (value.records[1].owner = { ...value.records[1].owner, groupId: 7 }),
    ];
    for (const edit of cases)
      await expect(parseSyncChange(await edited(edit))).rejects.toThrow(invalid);
    await expect(parseSyncChange('not json')).rejects.toThrow(invalid);
    await expect(parseSyncChange('[]')).rejects.toThrow(invalid);
  });

  it('refuse a resource whose bytes do not match its id, or are not base64', async () => {
    const wrong = await edited((value) => {
      const [id] = Object.keys(value.resources);
      value.resources[id!] = 'AAAA';
    });
    await expect(parseSyncChange(wrong)).rejects.toThrow(invalid);
    const notBase64 = await edited((value) => {
      const [id] = Object.keys(value.resources);
      value.resources[id!] = '***';
    });
    await expect(parseSyncChange(notBase64)).rejects.toThrow(invalid);
  });

  it('refuse a change past each limit, before decoding anything', async () => {
    const text = stringifySyncChange(await change());
    const limits = DEFAULT_BUNDLE_LIMITS;
    await expect(parseSyncChange(text, { limits: { ...limits, items: 1 } })).rejects.toThrow(
      tooLarge('items'),
    );
    await expect(parseSyncChange(text, { limits: { ...limits, resources: 0 } })).rejects.toThrow(
      tooLarge('resources'),
    );
    await expect(
      parseSyncChange(text, { limits: { ...limits, manifestBytes: 50 } }),
    ).rejects.toThrow(tooLarge('manifestBytes'));
    await expect(
      parseSyncChange(text, { limits: { ...limits, resourceBytes: 4 } }),
    ).rejects.toThrow(tooLarge('resourceBytes'));
    await expect(
      parseSyncChange(text, { limits: { ...limits, bundleBytes: 300 } }),
    ).rejects.toThrow(tooLarge('bundleBytes'));
    // Too long to be within the limits: refused before it is parsed.
    const long = `${'x'.repeat(2000)}`;
    await expect(
      parseSyncChange(long, { limits: { ...limits, bundleBytes: 100, resources: 0 } }),
    ).rejects.toThrow(tooLarge('bundleBytes'));
  });

  it('write no change that a parse would refuse for its limits or shape', async () => {
    const original = await change();
    expect(() =>
      stringifySyncChange(original, { limits: { ...DEFAULT_BUNDLE_LIMITS, items: 1 } }),
    ).toThrow(tooLarge('items'));
    expect(() => stringifySyncChange({ ...original, resources: {} })).toThrow(invalid);
  });
});

describe('splitSyncSnapshot', () => {
  it('keeps an empty snapshot and validates the whole input', async () => {
    const { base, records, resources } = await change();
    const empty = { base, records: [], resources: {} };
    expect(splitSyncSnapshot(empty)).toEqual([empty]);
    expect(() => splitSyncSnapshot({ ...empty, resources })).toThrow(invalid);
    expect(() => splitSyncSnapshot({ ...empty, records })).toThrow(invalid);
    expect(() => splitSyncSnapshot({ ...empty, opId: 'wrong' } as never)).toThrow(invalid);
  });

  it('packs exactly to the UTF-8 limit including commas and counts a shared file once per part', async () => {
    const { base, records, resources } = await change();
    const stamp = records[0]!;
    const rows = ['π', '雪', '🌍'].map((name) => ({
      ...stamp,
      key: { kind: 'named' as const, page, name },
      data: { ...stamp.data!, nm: name },
    }));
    const first = rows.slice(0, 2);
    const size = manifestBytesOf({ records: first, none: [] });
    const input = { base, records: rows, resources };
    for (const bound of [
      { items: 2 },
      { manifestBytes: size },
      { bundleBytes: size + drawing.length },
    ]) {
      const options = { limits: { ...DEFAULT_BUNDLE_LIMITS, ...bound } };
      const parts = splitSyncSnapshot(input, options);
      expect(parts.map((part) => part.records)).toEqual([first, rows.slice(2)]);
      for (const part of parts) {
        expect(part.base).toEqual(base);
        expect(Object.values(part.resources)[0]).toBe(drawing);
        await expect(
          parseSyncSnapshot(stringifySyncSnapshot(part, options), options),
        ).resolves.toEqual(part);
      }
    }
    const limits = { ...DEFAULT_BUNDLE_LIMITS, manifestBytes: size - 1 };
    expect(splitSyncSnapshot(input, { limits })).toHaveLength(3);
  });

  it('restarts the resource set at each boundary and omits unused files', async () => {
    const { base, records, resources } = await change();
    const other = new Uint8Array([9]);
    const id = await resourceIdOf(other);
    const next = { ...records[0]!, resources: { appearance: id } };
    const limits = { ...DEFAULT_BUNDLE_LIMITS, resources: 1 };
    const parts = splitSyncSnapshot(
      { base, records: [...records, next], resources: { ...resources, [id]: other } },
      { limits },
    );
    expect(parts).toEqual([
      { base, records, resources },
      { base, records: [next], resources: { [id]: other } },
    ]);
  });

  it.each(['items', 'resources', 'manifestBytes', 'resourceBytes', 'bundleBytes'] as const)(
    'fails before returning parts when a row alone exceeds %s',
    async (limit) => {
      const { base, records, resources } = await change();
      const limits = { ...DEFAULT_BUNDLE_LIMITS, [limit]: 0 };
      expect(() =>
        splitSyncSnapshot({ base, records: [...records].reverse(), resources }, { limits }),
      ).toThrow(tooLarge(limit));
    },
  );
});

describe('stringifySyncSnapshot and parseSyncSnapshot', () => {
  it('round-trips an empty snapshot and a saved layer with shared bytes and a deletion', async () => {
    const { base, records, resources } = await change();
    const empty = { base, records: [], resources: {} };
    expect(await parseSyncSnapshot(stringifySyncSnapshot(empty))).toEqual(empty);
    const [stamp, deleted] = records;
    const second: SyncRecord = {
      ...stamp!,
      key: { kind: 'named', page, name: 'second' },
      data: { ...stamp!.data!, nm: 'second' },
    };
    const snapshot = {
      base: { ...base, layerSha256: 'b'.repeat(64) },
      records: [stamp!, second, deleted!],
      resources,
    };
    const text = stringifySyncSnapshot(snapshot);
    expect(JSON.parse(text)).toEqual({
      format: 'embedpdf/sync-snapshot',
      version: 1,
      ...snapshot,
      resources: { [await resourceIdOf(drawing)]: 'AQIDBAU=' },
    });
    const parsed = await parseSyncSnapshot(text);
    expect(parsed).toStrictEqual(snapshot);
    expect(Object.keys(parsed).sort()).toEqual(['base', 'records', 'resources']);
    expect(() => assertSyncInput(parsed)).not.toThrow();
    expect(Object.values(parsed.resources)[0]).not.toBe(drawing);
  });

  it('reports an unsupported version before reading records or resources', async () => {
    const { base } = await change();
    const future = {
      format: 'embedpdf/sync-snapshot',
      version: 2,
      base,
      records: [{ type: 'form-value' }],
    };
    for (const message of [
      { ...future, resources: {} },
      { ...future, extra: true },
    ]) {
      await expect(parseSyncSnapshot(JSON.stringify(message))).rejects.toMatchObject({
        code: EngineErrorCode.InvalidArg,
        details: { reason: 'unsupported-version', expected: 1, received: 2 },
      });
    }
  });

  it('requires a valid snapshot header only in JSON', async () => {
    const { base } = await change();
    const snapshot = { base, records: [], resources: {} };
    const format = 'embedpdf/sync-snapshot';
    for (const header of [
      {},
      { format },
      { version: 1 },
      { format: 'embedpdf/sync-answer', version: 1 },
      { format, version: null },
      { format, version: '1' },
      { format, version: 1.5 },
    ]) {
      const reading = parseSyncSnapshot(JSON.stringify({ ...header, ...snapshot }));
      await expect(reading).rejects.toThrow(invalid);
      await expect(reading).rejects.not.toHaveProperty('details.reason');
    }
    const tagged = { format, version: 1, ...snapshot };
    expect(() => stringifySyncSnapshot(tagged)).toThrow(invalid);
    expect(() => assertSyncInput(tagged)).toThrow(invalid);
    const unknownFormat = { ...tagged, format: 'other' };
    expect(() => assertSyncInput(unknownFormat)).toThrow('sync change: unknown format');
  });

  it('requires exactly the named bytes and keeps change and answer fields out', async () => {
    const original = await change();
    const { base, records, resources } = original;
    const snapshot = { base, records, resources };
    const json = JSON.parse(stringifySyncSnapshot(snapshot));
    for (const edit of [
      { resources: {} },
      { records: [] },
      { opId: 'op-1' },
      { submissionId: 'sub-1' },
      { none: [] },
      { base: { ...base, sha256: 'invalid' } },
      { records: [{ ...records[0], key: null }] },
    ]) {
      await expect(parseSyncSnapshot(JSON.stringify({ ...json, ...edit }))).rejects.toThrow(
        invalid,
      );
      expect(() => stringifySyncSnapshot({ ...snapshot, ...edit } as never)).toThrow(invalid);
    }
    await expect(parseSyncSnapshot(stringifySyncChange(original))).rejects.toThrow(invalid);
    expect(() => stringifySyncSnapshot(original)).toThrow(invalid);
    await expect(parseSyncSnapshot('bad json')).rejects.toThrow(invalid);
  });

  it('checks resource encoding and content against the hash', async () => {
    const { base, records, resources } = await change();
    const id = await resourceIdOf(drawing);
    const json = JSON.parse(stringifySyncSnapshot({ base, records, resources }));
    for (const wrong of ['***', 'AAAA', [1, 2, 3, 4, 5]]) {
      json.resources[id] = wrong;
      await expect(parseSyncSnapshot(JSON.stringify(json))).rejects.toThrow(invalid);
    }
    expect(() => stringifySyncSnapshot(json)).toThrow(/sync snapshot: resource .* is not bytes/);
  });

  it.each(['items', 'resources', 'manifestBytes', 'resourceBytes', 'bundleBytes'] as const)(
    'checks %s on both sides of the transfer',
    async (limit) => {
      const { base, records, resources } = await change();
      const snapshot = { base, records, resources };
      const text = stringifySyncSnapshot(snapshot);
      const options = { limits: { ...DEFAULT_BUNDLE_LIMITS, [limit]: 0 } };
      expect(() => stringifySyncSnapshot(snapshot, options)).toThrow(tooLarge(limit));
      await expect(parseSyncSnapshot(text, options)).rejects.toThrow(tooLarge(limit));
    },
  );
});

describe('stringifySyncAnswer and parseSyncAnswer', () => {
  const envelope = {
    format: 'embedpdf/sync-answer',
    version: 1,
    submissionId: 'submission-1',
    base: { sha256: 'a'.repeat(64), sizeBytes: 1000, layerSha256: 'b'.repeat(64) },
  } as const;

  it('verifies supplied bytes and leaves resolution of references to the pending submission', async () => {
    const { records, resources } = await change();
    const answer = {
      ...envelope,
      records,
      none: [{ kind: 'named' as const, page, name: 'gone' }],
      resources,
    };
    expect(await parseSyncAnswer(stringifySyncAnswer(answer))).toEqual(answer);
    const reference = { ...answer, resources: {} };
    expect(await parseSyncAnswer(stringifySyncAnswer(reference))).toEqual(reference);
    expect(() => assertSyncAnswer(reference, DEFAULT_BUNDLE_LIMITS, {})).toThrow(invalid);
    expect(() => assertSyncAnswer(reference, DEFAULT_BUNDLE_LIMITS, resources)).not.toThrow();
    expect(() =>
      assertSyncAnswer(
        reference,
        { ...DEFAULT_BUNDLE_LIMITS, resourceBytes: drawing.length - 1 },
        resources,
      ),
    ).toThrow(tooLarge('resourceBytes'));
    const corrupt = JSON.parse(stringifySyncAnswer(answer));
    corrupt.resources[Object.keys(resources)[0]!] = 'AAAA';
    await expect(parseSyncAnswer(JSON.stringify(corrupt))).rejects.toThrow(invalid);
  });

  it('requires a valid base, id and distinct results in both direct calls and JSON', async () => {
    const { records } = await change();
    const key = records[0]!.key;
    const valid = { ...envelope, records, none: [], resources: {} };
    for (const bad of [
      { format: 'other' },
      { version: 2 },
      { submissionId: '' },
      { base: undefined },
      { resources: undefined },
      { none: [key] },
      { records: [], none: [key, key] },
      { records: [records[0], records[0]] },
      { records: [{ ...records[0], rev: { n: 0, session: 's' } }] },
      { records: [{ ...records[1], resources: records[0]!.resources }] },
      { records: [{ ...records[0], resources: {} }] },
      { records: [{ ...records[0], resources: { file: records[0]!.resources.appearance } }] },
      { records: [{ ...records[0], data: { ...records[0]!.data!, subtype: 'unknown' } }] },
    ]) {
      const answer = { ...valid, ...bad };
      expect(() => assertSyncAnswer(answer as never)).toThrow(invalid);
      await expect(parseSyncAnswer(JSON.stringify(answer))).rejects.toThrow(invalid);
    }
  });

  it('refuses invalid keys and counts none toward the items limit', async () => {
    const answer = { ...envelope, records: [], resources: {} };
    await expect(
      parseSyncAnswer(JSON.stringify({ ...answer, none: ['named:3:x'] })),
    ).rejects.toThrow(invalid);
    const none = [
      { kind: 'named', page, name: 'a' },
      { kind: 'named', page, name: 'b' },
    ];
    await expect(
      parseSyncAnswer(JSON.stringify({ ...answer, none }), {
        limits: { ...DEFAULT_BUNDLE_LIMITS, items: 1 },
      }),
    ).rejects.toThrow(tooLarge('items'));
  });
});
