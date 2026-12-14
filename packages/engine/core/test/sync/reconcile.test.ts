import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  parseSyncAnswer,
  parseSyncChange,
  permissionFlagsOf,
  stringifySyncAnswer,
  type SyncKey,
  type SyncReconcileInput,
  type SyncRecord,
} from '../../src/index';
import { reconcileSyncChange } from '../../src/validation';
import { SimServer } from '../helpers/syncDevices';

function fixture(name: string) {
  return JSON.parse(
    readFileSync(new URL(`../../fixtures/sync/${name}.json`, import.meta.url), 'utf8'),
  );
}

async function example(name = 'creation'): Promise<SyncReconcileInput> {
  const { input } = fixture(name);
  input.submission.change = await parseSyncChange(JSON.stringify(input.submission.change));
  for (const [id, bytes] of Object.entries(input.current.resources)) {
    input.current.resources[id] = new Uint8Array(Buffer.from(bytes as string, 'base64'));
  }
  return input;
}

function submitting(input: SyncReconcileInput, ...records: SyncRecord[]): SyncReconcileInput {
  const { submission } = input;
  return { ...input, submission: { ...submission, change: { ...submission.change, records } } };
}

function named(row: SyncRecord, name: string, parent?: SyncKey): SyncRecord {
  const data = row.data!;
  return {
    ...row,
    key: { kind: 'named', page: data.page, name },
    data: { ...data, nm: name, reply: parent ? { to: parent, type: 'reply' } : null },
  };
}

describe('the published server examples', () => {
  it.each([
    'creation',
    'concurrent-edits',
    'tombstone',
    'refused-file-edit',
    'dependent-keys',
    'mixed-outcomes',
    'resource-reuse',
  ])('%s', async (name) => {
    const input = await example(name);
    const original = structuredClone(input);
    const { stored, answer, refused } = await reconcileSyncChange(input);
    const resources = Object.fromEntries(
      Object.entries(stored.resources).map(([id, bytes]) => [
        id,
        Buffer.from(bytes).toString('base64'),
      ]),
    );
    expect({
      stored: { ...stored, resources },
      answer: JSON.parse(stringifySyncAnswer(answer)),
      refused,
    }).toEqual(fixture(name).expected);
    expect(input).toEqual(original);
    expect(await parseSyncAnswer(stringifySyncAnswer(answer))).toEqual(answer);
  });

  it('rejects every malformed answer', async () => {
    const { cases, expected } = fixture('malformed-answers');
    expect(cases).toHaveLength(4);
    for (const row of cases)
      await expect(parseSyncAnswer(JSON.stringify(row))).rejects.toMatchObject(expected);
  });
});

describe('reconcileSyncChange', () => {
  it('agrees with the independent server on interleaved writes, deletes, restores and refusals', async () => {
    const input = await example();
    const model = new SimServer();
    const first = fixture('creation').expected.stored.records[0] as SyncRecord;
    const owner = { author: 'Ann', userId: 'ann', createdBy: 'ann', groupId: null };
    for (let step = 0; step < 72; step++) {
      const row = named(first, 'shape-' + (step % 5));
      const data =
        step % 3 === 0 ? { data: null, owner } : { data: { ...row.data!, contents: String(step) } };
      const records = [
        { ...row, ...data, rev: { n: 200 - step, session: 'device-' + (step % 2) } },
      ];
      const refuse = step % 4 === 0;
      const current = { ...input.current, records: [...model.rows.values()] };
      const expected = model.take(records, refuse);
      const result = await reconcileSyncChange({
        ...input,
        current,
        author: { ...input.author, scope: refuse ? [] : ['*'] },
        submission: { change: { ...input.submission.change, records }, submissionId: String(step) },
      });
      expect(result.stored.records).toEqual(expected.stored);
      expect(result.answer).toMatchObject(expected.answer);
      expect(result.refused).toHaveLength(refuse ? 1 : 0);
    }
  });

  it('checks a restoration against the owner kept by the server, including after a delete', async () => {
    const { stored } = await reconcileSyncChange(await example('tombstone'));
    const input = await example('refused-file-edit');
    const result = await reconcileSyncChange({ ...input, originals: [], current: stored });
    expect(result.stored.records).toEqual([]);
    expect(result.answer.records).toEqual(stored.records);
    expect(result.refused[0].reason).toBe('permission-denied');
    const missing = { ...stored.records[0], owner: undefined };
    await expect(
      reconcileSyncChange({ ...input, current: { ...stored, records: [missing] } }),
    ).rejects.toMatchObject({ code: 'InvalidArg' });
  });

  it('uses the PDF flags when the scope grants what the file allows', async () => {
    const input = await example();
    const author = { ...input.author, scope: ['pdf.permissions'] };
    const accepted = await reconcileSyncChange({ ...input, author });
    expect(accepted.stored.records).toHaveLength(1);
    const denied = await reconcileSyncChange({
      ...input,
      author,
      permissionFlags: permissionFlagsOf(null),
    });
    expect(denied.refused[0].reason).toBe('permission-denied');
  });

  it('detaches the owner of a deletion from the original index', async () => {
    const input = await example('refused-file-edit');
    const original = input.originals[0];
    const request = submitting(input, { ...input.submission.change.records[0], data: null });
    const result = await reconcileSyncChange({
      ...request,
      author: { ...input.author, scope: ['*'] },
    });
    const deleted = result.stored.records[0];
    expect(deleted.owner).toEqual(original.owner);
    expect(deleted.owner).not.toBe(original.owner);
  });

  it('respects signature protection and name reservations', async () => {
    const input = await example();
    const protectedFile = await reconcileSyncChange({
      ...input,
      protection: {
        enforced: 'fill',
        judged: 'fill',
        certification: null,
        fieldLocks: [],
        policyVersion: 1,
      },
    });
    expect(protectedFile.refused[0].reason).toBe('protected-document');
    const reserved = await reconcileSyncChange({
      ...input,
      author: { ...input.author, namePrefix: 'own-' },
    });
    expect(reserved.refused[0].reason).toBe('name-prefix');
  });

  it('decides a chain together in either order and keeps unrelated rows', async () => {
    const input = await example('refused-file-edit');
    const [parent] = input.submission.change.records;
    const child = named(parent, 'child', parent.key);
    const leaf = named(parent, 'leaf', child.key);
    const unrelated = named(parent, 'independent');
    for (const rows of [
      [parent, child, leaf],
      [leaf, child, parent],
    ]) {
      const { stored, refused, answer } = await reconcileSyncChange(
        submitting(input, ...rows, unrelated),
      );
      expect(stored.records.map((r) => r.key)).toEqual([unrelated.key]);
      expect(answer.none).toEqual(rows.map((r) => r.key));
      expect(refused.filter((r) => r.reason === 'linked-refusal')).toHaveLength(2);
    }
  });

  it('propagates a refusal from a child to its parent, including a removed link', async () => {
    const input = await example('refused-file-edit');
    const [child] = input.submission.change.records;
    const parent = named(child, 'new');
    const linked = {
      ...child,
      data: {
        ...child.data!,
        ...input.originals[0].owner,
        reply: { type: 'reply' as const, to: parent.key },
      },
    };
    const result = await reconcileSyncChange(submitting(input, parent, linked));
    expect(result.refused[0].reason).toBe('linked-refusal');
    const current = { ...input.current, records: [linked, parent] };
    const deletion = { ...child, data: null };
    const removed = await reconcileSyncChange({ ...submitting(input, parent, deletion), current });
    expect(removed.stored.records).toEqual([]);
    expect(removed.answer.records).toEqual([parent, linked]);
  });

  it('distinguishes a missing parent from a tombstone that may come back', async () => {
    const input = await example();
    const [parent] = input.submission.change.records;
    const child = named(parent, 'child', parent.key);
    const missing = await reconcileSyncChange(submitting(input, child));
    expect(missing.refused[0].reason).toBe('missing-parent');
    const { stored } = await reconcileSyncChange(await example('tombstone'));
    const waiting = await reconcileSyncChange({ ...submitting(input, child), current: stored });
    expect(waiting.stored.records[0].key).toEqual(child.key);
  });

  it('rejects a cycle even through a confirmed or original row', async () => {
    const input = await example();
    const [row] = input.submission.change.records;
    const child = named(row, 'child', row.key);
    const parent = named(row, 'shape', child.key);
    const original = {
      key: child.key,
      links: [parent.key],
      owner: { author: null, userId: null, createdBy: null, groupId: null },
    };
    for (const attempt of [
      submitting(input, parent, child),
      { ...submitting(input, parent), current: { ...input.current, records: [child] } },
      { ...submitting(input, parent), originals: [original] },
    ])
      await expect(reconcileSyncChange(attempt)).rejects.toMatchObject({ code: 'InvalidArg' });
  });

  it('returns only needed confirmed bytes and verifies both sources', async () => {
    const file = await example('resource-reuse');
    const { stored } = await reconcileSyncChange(file);
    const [row] = stored.records;
    const input = await example();
    const denied = { ...input, author: { ...input.author, scope: [] }, current: stored };
    const deletion = { ...row, data: null, resources: {} };
    const result = await reconcileSyncChange(submitting(denied, deletion));
    expect(result.answer.resources).toEqual(stored.resources);
    expect(result.stored.resources).toEqual({});
    const same = await reconcileSyncChange({ ...denied, submission: file.submission });
    expect(same.answer.resources).toEqual({});
    Object.values(stored.resources)[0][0] ^= 1;
    await expect(reconcileSyncChange(submitting(denied, deletion))).rejects.toMatchObject({
      code: 'InvalidArg',
    });
    expect(result.answer.resources).toEqual(file.submission.change.resources);
    Object.values(file.submission.change.resources)[0][0] ^= 1;
    await expect(reconcileSyncChange(file)).rejects.toMatchObject({ code: 'InvalidArg' });
  });

  it('rejects another base or layer and refuses to reuse an exhausted revision', async () => {
    const input = await example('concurrent-edits');
    const { current } = input;
    for (const change of [
      { sizeBytes: 2 },
      { sha256: '0'.repeat(64) },
      { layerSha256: 'a'.repeat(64) },
    ]) {
      await expect(
        reconcileSyncChange({
          ...input,
          current: { ...current, base: { ...current.base, ...change } },
        }),
      ).rejects.toMatchObject({ code: 'Conflict', details: { reason: 'other-version' } });
    }
    const last = { ...current.records[0], rev: { n: Number.MAX_SAFE_INTEGER, session: 'last' } };
    await expect(
      reconcileSyncChange({ ...input, current: { ...current, records: [last] } }),
    ).rejects.toMatchObject({ code: 'Conflict' });
  });

  it('rejects a malformed batch before returning any rows', async () => {
    const input = await example();
    const [row] = input.submission.change.records;
    const extra = named(row, 'independent');
    for (const invalid of [
      row,
      { ...row, rev: { n: 0, session: 'a' } },
      {
        ...row,
        key: { kind: 'base', ref: { kind: 'baseIndex', page: input.pages[0], baseIndex: 2 } },
      },
      { ...row, data: { ...row.data, rect: null } },
      { ...row, data: { ...row.data, reply: { type: 'reply', to: row.key } } },
      { ...row, data: { ...row.data, subtype: 'widget' } },
    ]) {
      const rows = invalid === row ? [row, row] : [invalid as SyncRecord];
      await expect(reconcileSyncChange(submitting(input, extra, ...rows))).rejects.toMatchObject({
        code: 'InvalidArg',
      });
    }
    await expect(reconcileSyncChange({ ...input, pages: [] })).rejects.toMatchObject({
      code: 'InvalidArg',
    });
  });
});
