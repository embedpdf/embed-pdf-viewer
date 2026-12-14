import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { iconRect } from '@embedpdf/engine-core/conformance';
import {
  encodeSyncKey,
  planLocalChange,
  planSyncAnswer,
  stringifySyncChange,
  type ResourceId,
  type StoredSyncSubmission,
  type SyncCheckpoint,
  type SyncRecord,
  type SyncSubmission,
} from '@embedpdf/engine-core/runtime';
import { planSyncCheckpoint, readSyncCheckpoint } from '@embedpdf/engine-core/validation';
import { createPdfRuntime } from '@embedpdf/engine-runtime';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { SyncTracker, syncTrackerOf } from '../../services/src/features/sync/SyncTracker';
import type { SyncCheckpointChanges } from '../../services/src/features/sync/internal/SyncCheckpointWriter';
import { SyncRecordStore } from '../../services/src/features/sync/internal/SyncRecordStore';
import { MapJournal } from '../../services/src/shared/journaledMap';
import { LocalEngine } from '../src/LocalEngine';
import { InlineTransport } from '../src/transport/InlineTransport';
import { refuse, serverSync } from './helpers/syncHandles';

function install<T>(table: Map<string, T>, changes: ReadonlyMap<string, T | null>) {
  for (const [key, value] of changes) {
    if (value === null) table.delete(key);
    else table.set(key, value);
  }
}

/** A store that only sees each transaction's detached batch. */
class Store {
  readonly effective = new Map<string, SyncRecord>();
  readonly held = new Map<string, SyncRecord>();
  readonly pending = new Map<string, StoredSyncSubmission>();
  readonly resources: Record<ResourceId, Uint8Array> = {};
  readonly changes: SyncCheckpointChanges[] = [];

  commit(batch: SyncCheckpointChanges) {
    this.changes.push(batch);
    install(this.effective, batch.effective);
    install(this.held, batch.keptAside);
    install(this.pending, batch.pending);
    Object.assign(this.resources, batch.resources);
    for (const id of batch.released) delete this.resources[id];
  }

  read(header: SyncCheckpoint): SyncCheckpoint {
    return structuredClone({
      ...header,
      effective: [...this.effective.values()],
      keptAside: [...this.held.values()],
      pending: [...this.pending.values()].sort((a, b) => a.position - b.position),
      resources: this.resources,
    });
  }
}

async function open(prefer: 'wasm' | 'native') {
  const runtime = await createPdfRuntime({ prefer });
  const engine = LocalEngine.fromTransport({ transport: new InlineTransport(runtime) });
  const keep = vi.spyOn(SyncTracker, 'keep');
  const bytes = await readFile(new URL('./fixtures/hello_world.pdf', import.meta.url));
  const doc = await engine.open(
    { kind: 'bytes', bytes: new Uint8Array(bytes) },
    {
      sync: 'server',
      scope: ['*'],
      identity: { userId: 'ann' },
    },
  );
  const session = keep.mock.calls[0]![1];
  keep.mockRestore();
  const tracker = syncTrackerOf(session)!;
  const page = (await doc.pages.list()).pages[0]!.ref;
  const annotations = doc.page(page).annotations;
  const sync = serverSync(doc);
  const store = new Store();
  tracker.trackCheckpoints();
  const initial = tracker.checkpoint('ann', 'start');
  const commit = session.commitTransaction.bind(session);
  let rollback = false;
  vi.spyOn(session, 'commitTransaction').mockImplementation(() => {
    const batch = tracker.checkpointChanges();
    if (rollback) {
      rollback = false;
      throw new Error('forced rollback');
    }
    commit();
    if (batch) store.commit(batch);
  });
  const check = async () => {
    const saved = store.read(initial);
    const full = tracker.checkpoint('ann', 'start');
    expect(saved).toEqual(full);
    const checked = readSyncCheckpoint(saved, {
      userId: 'ann',
      base: initial.base,
      hasPage: (ref) => ref.objectNumber === page.objectNumber,
      cameWithFile: () => false,
      resourceIdOf: (data) => `sha256-${createHash('sha256').update(data).digest('hex')}`,
    });
    const copy = new SyncRecordStore(new MapJournal(), 'server');
    copy.submissions!.load(checked.pending);
    const plan = planSyncCheckpoint(checked, {
      cameWithFile: () => false,
      shownOf: () => null,
      linkedTo: () => [],
      fileOf: () => null,
    });
    copy.commit(plan);
    const reloaded = copy.trackCheckpoints(() => checked.resources);
    expect(reloaded.full(checked, checked.generation)).toEqual(full);
    const fingerprint = ({ submissionId, change }: SyncSubmission) => [
      submissionId,
      stringifySyncChange(change),
    ];
    expect(copy.submissions!.pending().map(fingerprint)).toEqual(
      (await sync.pending()).map(fingerprint),
    );
    expect([...copy.records()]).toEqual((await sync.snapshot()).records);
    return copy;
  };
  return {
    engine,
    doc,
    page,
    annotations,
    sync,
    store,
    check,
    fail: () => {
      rollback = true;
    },
  };
}

afterEach(() => vi.restoreAllMocks());

const rect = { x: 10, y: 30, width: 40, height: 50 };

describe.each(['wasm', 'native'] as const)('checkpoint transactions (%s)', (prefer) => {
  test('a recovered queue can accept another write and settle an older answer first', async () => {
    const { engine, annotations, sync, check } = await open(prefer);
    try {
      const first = await annotations.create({ subtype: 'square', rect, contents: 'one' });
      await annotations.update(first.annotation.ref, { contents: 'two' });
      await annotations.update(first.annotation.ref, { contents: 'three' });
      const [a, b, c] = await sync.pending();
      await sync.answer(refuse(b!));
      const recovered = await check();
      const queue = recovered.submissions!;
      expect(queue.ordered().map((entry) => entry.position)).toEqual([0, 2]);
      const old = c!.change;
      const next = { ...old.records[0]!, rev: { n: 4, session: 'new-session' } };
      const id = queue.add(old.opId, old.base, [next], old.resources);
      const document = {
        cameWithFile: () => false,
        shownOf: () => ({ data: next.data!, resources: next.resources }),
        linkedTo: () => [],
        fileOf: () => null,
      };
      recovered.commit(
        planLocalChange({
          state: recovered.state,
          document,
          submissionId: id,
          change: { records: [next], removed: [], keys: [], restored: [], unlinked: [] },
        }),
      );
      expect(queue.ordered().map((entry) => entry.position)).toEqual([0, 2, 3]);
      expect(queue.pending().map((entry) => entry.submissionId)).toEqual([
        a!.submissionId,
        c!.submissionId,
        id,
      ]);
      const plan = planSyncAnswer({
        state: recovered.state,
        document,
        keys: a!.change.records.map((row) => row.key),
        submissionId: a!.submissionId,
        answer: { records: a!.change.records, none: [] },
      });
      queue.remove(a!.submissionId);
      recovered.commit(plan);
      expect(plan.writes).toEqual([]);
      expect(
        recovered.state
          .server!.unanswered.get(encodeSyncKey(next.key))!
          .map((write) => write.submissionId),
      ).toEqual([c!.submissionId, id]);
      expect(plan.pending.server!.keptAside.get(encodeSyncKey(next.key))).toEqual(
        a!.change.records[0],
      );
    } finally {
      await engine.destroy();
    }
  });

  test('a batch with one accepted creation and one refusal restores only the accepted row', async () => {
    const { engine, doc, page, annotations, sync, check } = await open(prefer);
    try {
      await doc.apply({
        ops: [
          {
            type: 'annotations.create',
            page,
            data: { subtype: 'square', rect, contents: 'accepted' },
          },
          {
            type: 'annotations.create',
            page,
            data: { subtype: 'square', rect, contents: 'refused' },
          },
        ],
      });
      const [entry] = await sync.pending();
      const [accepted, refused] = entry!.change.records;
      const before = await check();
      expect(before.state.server!.unanswered.size).toBe(2);
      await sync.answer({ ...refuse(entry!), records: [accepted!], none: [refused!.key] });
      const after = await check();
      expect(after.submissions!.size).toBe(0);
      expect([...after.records()]).toEqual([accepted]);
      expect((await annotations.list()).annotations).toHaveLength(1);
    } finally {
      await engine.destroy();
    }
  });

  test('a rolled back refusal preserves the relative order of overlapping creations', async () => {
    const { engine, annotations, sync, check, fail } = await open(prefer);
    try {
      await annotations.create({ subtype: 'square', rect, contents: 'bottom' });
      await annotations.create({ subtype: 'square', rect, contents: 'top' });
      const first = (await sync.pending())[0]!;
      await check();
      fail();
      await expect(sync.answer(refuse(first))).rejects.toThrow('forced rollback');
      await check();
      expect(await sync.answer(refuse(first))).toBe('settled');
      await check();
    } finally {
      await engine.destroy();
    }
  });

  test('a later refused attachment stays visible while an older submission waits', async () => {
    const { engine, annotations, sync, store, check, fail } = await open(prefer);
    try {
      const file = new Uint8Array([5, 4, 3]);
      const { annotation } = await annotations.create(
        {
          subtype: 'file-attachment',
          rect: iconRect(150, 150),
          file: { name: 'one.bin' },
        },
        { resources: { file } },
      );
      await check();
      const [a] = await sync.pending();
      const replacement = () =>
        annotations.update(
          annotation.ref,
          { file: { name: 'two.bin' } },
          { resources: { file: new Uint8Array([9, 8, 7]) } },
        );
      fail();
      await expect(replacement()).rejects.toThrow('forced rollback');
      await check();
      await replacement();
      await check();
      const [, b] = await sync.pending();
      const oldId = a!.change.records[0]!.resources.file!;
      const newId = b!.change.records[0]!.resources.file!;
      expect(Object.keys(store.changes.at(-1)!.resources)).toEqual([newId]);
      await sync.answer(refuse(b!));
      await check();
      expect(store.changes.at(-1)!.effective.size).toBe(0);
      expect(store.resources[oldId]).toEqual(file);
      expect(store.resources[newId]).toEqual(new Uint8Array([9, 8, 7]));
      const size = store.changes.length;
      expect(await sync.answer(refuse(b!))).toBe('ignored');
      expect(store.changes).toHaveLength(size);
      await sync.answer(refuse(a!));
      await check();
      expect([...store.changes.at(-1)!.released].sort()).toEqual([oldId, newId].sort());
      expect(store.resources).toEqual({});
    } finally {
      await engine.destroy();
    }
  });

  test('one blob survives repeated writes, broadcasts and out-of-order settlement', async () => {
    const { engine, annotations, sync, store, check } = await open(prefer);
    try {
      const { annotation } = await annotations.create(
        {
          subtype: 'file-attachment',
          rect: iconRect(150, 150),
          file: { name: 'note.bin' },
        },
        { resources: { file: new Uint8Array([1, 2, 3]) } },
      );
      for (let i = 0; i < 5; i++) {
        await annotations.update(annotation.ref, { contents: String(i) });
        await check();
        expect(store.changes.at(-1)!.resources).toEqual({});
      }
      const pending = await sync.pending();
      const change = pending[0]!.change;
      const confirmed = { ...change.records[0]!, rev: { n: 21, session: 'remote' } };
      await sync.apply({ base: change.base, records: [confirmed], resources: change.resources });
      await check();
      expect(store.held.size).toBe(1);
      expect(store.changes.at(-1)!.effective.size).toBe(0);
      for (const entry of [...pending].reverse()) {
        await sync.answer(refuse(entry));
        await check();
      }
      expect(store.held.size).toBe(0);
      expect([...store.effective.values()]).toEqual([confirmed]);
      expect(store.changes.flatMap((delta) => Object.keys(delta.resources))).toHaveLength(1);
      expect(store.changes.flatMap((delta) => delta.released)).toHaveLength(0);
    } finally {
      await engine.destroy();
    }
  });

  test('a hidden reply, its deleted parent and a restored parent rebuild the same waiting index', async () => {
    const { engine, annotations, sync, store, check } = await open(prefer);
    try {
      const { annotation } = await annotations.create({
        subtype: 'text',
        rect,
        contents: 'parent',
      });
      const { annotation: child } = await annotations.create({
        subtype: 'text',
        rect: iconRect(150, 150),
        contents: 'child',
        reply: { to: annotation.ref },
      });
      const key = encodeSyncKey((await sync.keyOf(child.ref))!);
      for (const entry of await sync.pending()) {
        await sync.answer({ ...refuse(entry), records: entry.change.records, none: [] });
      }
      await check();
      await annotations.delete(annotation.ref);
      const deleted = await check();
      expect(deleted.state.waiting.has(key)).toBe(true);
      expect(store.effective.size).toBe(2);
      const [removal] = await sync.pending();
      await sync.answer(refuse(removal!));
      const restored = await check();
      expect(restored.state.waitingCount).toBe(0);
      expect((await annotations.list()).annotations).toHaveLength(2);
    } finally {
      await engine.destroy();
    }
  });

  test('reloading after each transition matches an uninterrupted history', async () => {
    const { engine, annotations, sync, check } = await open(prefer);
    try {
      const refs = [];
      for (let i = 0; i < 3; i++) {
        const { annotation } = await annotations.create({
          subtype: 'square',
          rect: { ...rect, x: 10 + i * 50 },
        });
        refs.push(annotation.ref);
      }
      let seed = 937;
      function choose(n: number) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed % n;
      }
      for (let step = 0; step < 40; step++) {
        const pending = await sync.pending();
        if (step < 3 || !pending.length || choose(3) === 0) {
          await annotations.update(refs[choose(refs.length)]!, { contents: String(step) });
        } else {
          const entry = pending[choose(pending.length)]!;
          const { base, records, resources } = entry.change;
          const confirmed = records.map((record) => ({
            ...record,
            rev: { n: 100 + step, session: 'remote' },
          }));
          if (step % 4 === 0) await sync.apply({ base, records: confirmed, resources });
          else if (step % 4 === 1 && step > 10) await sync.answer(refuse(entry));
          else await sync.answer({ ...refuse(entry), records: confirmed, none: [] });
        }
        await check();
      }
    } finally {
      await engine.destroy();
    }
  });
});
