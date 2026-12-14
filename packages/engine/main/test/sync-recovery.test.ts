import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';

import {
  createLocalEngine,
  indexedDBSyncStorage,
  type LocalEngine,
  type SyncStorage,
  type SyncStorageSession,
  type SyncCheckpoint,
} from '../src/index';
import { fileSyncStorage } from './helpers/fileSyncStorage';
import { serverSync, refuse } from './helpers/syncHandles';

const file = async (name = 'hello_world.pdf') =>
  new Uint8Array(await readFile(new URL('./fixtures/' + name, import.meta.url)));
const bytes = await file();
const input = (id = 'a') => ({ kind: 'bytes' as const, id, bytes: bytes.slice() });
const options = { sync: 'server' as const, identity: { userId: 'ann' }, scope: ['*'] };
const engines: LocalEngine[] = [];
function local(prefer: 'native' | 'wasm' = 'native') {
  const engine = createLocalEngine({ runtime: { prefer } });
  engines.push(engine);
  return engine;
}
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.destroy();
});
function store() {
  const load = vi.fn<SyncStorageSession['load']>().mockResolvedValue(null);
  const commit = vi.fn<SyncStorageSession['commit']>().mockResolvedValue('stored');
  const release = vi.fn();
  const session = { load, commit, release };
  const acquire = vi.fn<SyncStorage['acquire']>().mockResolvedValue(session);
  return { load, commit, release, acquire, session };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
const paused = () => {
  let resume!: () => void;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  return { resume, wait };
};

test('a Node file restores offline across runtimes and isolates the same document by account and layer', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'embedpdf-annotations-'));
  const a = local('wasm'),
    b = local();
  const open = (engine: LocalEngine, userId = 'ann') =>
    engine.open(input(), {
      ...options,
      identity: { userId },
      syncStorage: fileSyncStorage(directory),
    });
  try {
    const first = await open(a);
    const page = (await first.pages.list()).pages[0]!.ref;
    const notes = first.page(page).annotations;
    const sync = serverSync(first);
    expect(sync.recovery?.state).toBe('active');
    expect(serverSync(first.with({ view: 'copy' })).recovery).toBe(sync.recovery);
    await expect(open(b)).rejects.toMatchObject({ details: { reason: 'storage-busy' } });
    const other = await open(b, 'bob');
    expect(await serverSync(other).pending()).toEqual([]);
    await other.close();
    await notes.create(
      {
        subtype: 'file-attachment',
        rect: { x: 12, y: 14, width: 20, height: 20 },
        file: { name: 'saved.bin' },
      },
      { resources: { file: new Uint8Array([0, 44, 55, 66, 0]).subarray(1, 4) } },
    );
    const pending = await sync.pending();
    const layer = await first.downloadLayer();
    await a.destroy();
    expect(sync.recovery?.state).toBe('closed');
    const overlay = await b.open(
      { kind: 'layerBytes', baseBytes: bytes.slice(), layer: { kind: 'artifact', bytes: layer } },
      { ...options, syncStorage: fileSyncStorage(directory) },
    );
    expect(await serverSync(overlay).pending()).toEqual([]);
    await overlay.close();
    const again = await open(b);
    const wake = vi.fn();
    serverSync(again).onPending(wake);
    await tick();
    expect(wake).toHaveBeenCalledTimes(1);
    expect(await serverSync(again).pending()).toEqual(pending);
    await serverSync(again).answer(refuse(pending[0]!));
    await again.close();
    const third = await open(b);
    expect(await serverSync(third).pending()).toEqual([]);
    expect((await third.page(page).annotations.list()).annotations).toEqual([]);
    await third.close();
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

test('only an identified server writer with current access can touch the store', async () => {
  const engine = local(),
    storage = store();
  const open = (opts: Parameters<LocalEngine['open']>[1]) =>
    engine.open(input(), { ...opts, syncStorage: storage });
  for (const invalid of [
    {},
    { sync: 'server' as const },
    { ...options, sync: 'client' as const },
    { ...options, identity: { userId: '  ' } },
  ]) {
    await expect(open(invalid)).rejects.toMatchObject({ code: 'InvalidArg' });
  }
  await expect(open({ ...options, scope: ['doc.open'] })).rejects.toMatchObject({
    code: 'Forbidden',
  });
  expect(storage.acquire).not.toHaveBeenCalled();
  const ordinary = await engine.open(input(), options);
  expect(serverSync(ordinary).recovery).toBeNull();
  await ordinary.close();
  const doc = await open(options);
  expect(storage.acquire.mock.calls[0]![0]).toEqual({
    userId: 'ann',
    base: (await doc.sync.snapshot()).base,
  });
  await doc.close();
  expect(storage.release).toHaveBeenCalledTimes(1);
});

test('recovery deadlines are validated before acquiring a slot', async () => {
  const engine = local(),
    storage = store();
  const ids = { workspaceId: 'w', documentId: 'd', userId: 'ann' };
  expect(indexedDBSyncStorage(ids)).toMatchObject({
    storageTimeoutMs: 30_000,
    workerTimeoutMs: 120_000,
    retryDecisionTimeoutMs: 300_000,
  });
  const timeouts = { storageTimeoutMs: 150, workerTimeoutMs: 900, retryDecisionTimeoutMs: 1200 };
  expect(indexedDBSyncStorage({ ...ids, ...timeouts })).toMatchObject(timeouts);
  for (const key of Object.keys(timeouts)) {
    for (const ms of [0, -1, 0.1, Infinity, 2147483648]) {
      const bad = { [key]: ms };
      expect(() => indexedDBSyncStorage({ ...ids, ...bad })).toThrowError(/timeout/);
      await expect(
        engine.open(input(), { ...options, syncStorage: { ...storage, ...bad } }),
      ).rejects.toMatchObject({ code: 'InvalidArg' });
    }
  }
  expect(storage.acquire).not.toHaveBeenCalled();
});

test.each(['wasm', 'native'] as const)(
  'recovery keeps the file permissions and explicit overrides on %s',
  async (prefer) => {
    const engine = local(prefer);
    const pdf = await file('uscis-i-140-protected.pdf');
    const open = (scope?: string[]) =>
      engine.open(
        { kind: 'bytes', bytes: pdf.slice() },
        {
          identity: options.identity,
          sync: 'server',
          scope,
          syncStorage: store(),
        },
      );
    const doc = await open();
    const page = (await doc.pages.list()).pages[0]!.ref;
    expect(doc.security.allows('doc.annotate.modify')).toBe(true);
    expect(doc.security.allows('doc.text.copy')).toBe(false);
    await expect(doc.pages.rotate([page], 90)).rejects.toMatchObject({ code: 'Forbidden' });
    await doc.close();
    const grants = ['*'];
    const opening = open(grants);
    grants.length = 0;
    const admin = await opening;
    await admin.pages.rotate([page], 90);
    await admin.close();
  },
);

test.each(['open', 'unlock'])(
  'a file denying comments refuses recovery before storage at %s',
  async (when) => {
    const engine = local();
    const storage = store();
    const opening = engine.open(
      { kind: 'bytes', bytes: await file('encrypted.pdf') },
      {
        sync: 'server',
        identity: options.identity,
        syncStorage: storage,
        password: when === 'open' ? '1234' : undefined,
      },
    );
    const denied =
      when === 'open' ? opening : (await opening).security.unlock({ password: '1234' });
    await expect(denied).rejects.toMatchObject({ code: 'Forbidden' });
    expect(storage.acquire).not.toHaveBeenCalled();
  },
);

test('password retries leave storage untouched until access is known, then reads wait for the claim', async () => {
  const engine = local(),
    storage = store(),
    claim = paused(),
    started = paused();
  const doc = await engine.open(
    { kind: 'bytes', bytes: await file('encrypted.pdf') },
    { ...options, syncStorage: storage },
  );
  const recovery = serverSync(doc).recovery!;
  expect(recovery.state).toBe('opening');
  await expect(doc.security.unlock({ password: 'invalid' })).rejects.toMatchObject({
    code: 'DocPasswordIncorrect',
  });
  expect(storage.acquire).not.toHaveBeenCalled();
  storage.commit.mockImplementationOnce(async () => {
    started.resume();
    await claim.wait;
    return 'stored';
  });
  const unlocking = doc.security.unlock({ password: '5678' });
  await started.wait;
  const seen = vi.fn();
  const reading = doc.with({ view: 'other' }).pages.list().then(seen);
  await tick();
  expect(seen).not.toHaveBeenCalled();
  claim.resume();
  await Promise.all([unlocking, reading]);
  expect(seen).toHaveBeenCalledTimes(1);
  expect(recovery.state).toBe('active');
  await doc.close();
  expect(storage.release).toHaveBeenCalledTimes(1);
});

test.each(['missing', 'newer', 'rejected', 'stale', 'aborted', 'timeout'] as const)(
  'a %s checkpoint or claim leaves the slot reusable',
  async (failure) => {
    const engine = local(),
      storage = store();
    const syncStorage = {
      ...storage,
      storageTimeoutMs: failure === 'timeout' ? 60 : 5000,
      requireExisting: failure === 'missing',
    };
    const reasons = {
      missing: 'missing-checkpoint',
      newer: 'unsupported-version',
      rejected: 'storage-unavailable',
      stale: 'stale-checkpoint',
      aborted: 'storage-unavailable',
      timeout: 'storage-timeout',
    };
    if (failure === 'newer')
      storage.load.mockResolvedValueOnce({
        format: 'embedpdf/sync-checkpoint',
        version: 9,
      } as unknown as SyncCheckpoint);
    if (failure === 'rejected') storage.load.mockRejectedValueOnce(new Error('disk'));
    if (failure === 'stale' || failure === 'aborted') storage.commit.mockResolvedValueOnce(failure);
    if (failure === 'timeout') storage.load.mockImplementationOnce(() => new Promise(() => {}));
    await expect(engine.open(input(), { ...options, syncStorage })).rejects.toMatchObject({
      details: { reason: reasons[failure] },
    });
    expect(storage.release).toHaveBeenCalledTimes(1);
    expect(storage.commit).toHaveBeenCalledTimes(
      failure === 'stale' || failure === 'aborted' ? 1 : 0,
    );
    const doc = await engine.open(input(), { ...options, syncStorage: storage });
    await doc.close();
    expect(storage.release).toHaveBeenCalledTimes(2);
  },
);

test.each(['abort', 'shutdown', 'timeout'] as const)(
  'a late acquisition after %s releases its lock without a read',
  async (outcome) => {
    const engine = local(),
      storage = store(),
      gate = paused(),
      entered = paused();
    storage.acquire.mockImplementationOnce(async () => {
      entered.resume();
      await gate.wait;
      return storage.session;
    });
    const opening = engine.open(input(), {
      ...options,
      syncStorage: { ...storage, storageTimeoutMs: outcome === 'timeout' ? 45 : 5000 },
    });
    const error = opening.catch((e) => e);
    await entered.wait;
    if (outcome === 'abort') opening.abort();
    if (outcome === 'shutdown') await engine.destroy();
    expect(await error).toMatchObject(
      outcome === 'timeout' ? { details: { reason: 'storage-timeout' } } : { name: 'AbortError' },
    );
    gate.resume();
    await tick();
    expect(storage.release).toHaveBeenCalledTimes(1);
    expect(storage.load).not.toHaveBeenCalled();
  },
);

test('closing a document waits for an in-flight storage retry before releasing the slot', async () => {
  const engine = local(),
    storage = store();
  const doc = await engine.open(input(), { ...options, syncStorage: storage });
  const recovery = serverSync(doc).recovery!;
  const page = (await doc.pages.list()).pages[0]!.ref;
  storage.commit.mockResolvedValueOnce('aborted').mockResolvedValueOnce('aborted');
  await expect(
    doc
      .page(page)
      .annotations.create({ subtype: 'square', rect: { x: 10, y: 15, width: 50, height: 25 } }),
  ).rejects.toMatchObject({ details: { outcome: 'aborted' } });
  expect(recovery.canRetry).toBe(true);
  const gate = paused();
  storage.commit.mockImplementationOnce(async () => {
    await gate.wait;
    return 'stored';
  });
  const retry = recovery.retry();
  const close = doc.close();
  await tick();
  expect(storage.release).not.toHaveBeenCalled();
  gate.resume();
  await Promise.all([retry, close]);
  expect(storage.release).toHaveBeenCalledTimes(1);
  expect(recovery.state).toBe('closed');
  await expect(recovery.retry()).rejects.toMatchObject({ code: 'Conflict' });
});

test('release failures report an error without stranding another open of the same ID', async () => {
  const engine = local(),
    storage = store();
  storage.release.mockImplementationOnce(() => {
    throw new Error('failed release');
  });
  const doc = await engine.open(input(), { ...options, syncStorage: storage });
  await expect(doc.close()).rejects.toMatchObject({
    details: { reason: 'storage-release-failed' },
  });
  const other = await engine.open(input(), options);
  await other.close();
});

test('a recovery copy preserves the signed revisions and both approval signatures', async () => {
  const engine = local(),
    storage = store();
  const original = await file('signed_two_approvals.pdf');
  const doc = await engine.open(
    { kind: 'bytes', bytes: original.slice() },
    { ...options, syncStorage: storage },
  );
  const page = (await doc.pages.list()).pages[0]!.ref;
  storage.commit.mockResolvedValue('aborted');
  await expect(
    doc.page(page).annotations.create({
      subtype: 'square',
      contents: 'review',
      rect: { x: 12, y: 14, width: 24, height: 22 },
    }),
  ).rejects.toMatchObject({ details: { outcome: 'aborted' } });
  const copy = await serverSync(doc).recovery!.downloadCopy();
  expect(Buffer.from(original).equals(copy.subarray(0, original.length))).toBe(true);
  const reopened = await engine.open({ kind: 'bytes', bytes: copy }, { scope: ['*'] });
  expect((await reopened.signatures.list()).signatures).toHaveLength(2);
  await expect(doc.close()).rejects.toMatchObject({ details: { reason: 'recovery-required' } });
});

test('a change of base releases the old claim and recovery waits for reopen', async () => {
  const engine = local(),
    storage = store();
  const doc = await engine.open(input(), { ...options, syncStorage: storage });
  const sync = serverSync(doc);
  await doc.pages.insertBlank({ size: { width: 150, height: 150 } });
  expect(sync.recovery?.state).toBe('reopen');
  expect(sync.recovery?.canDownloadCopy).toBe(false);
  await expect(sync.recovery!.downloadCopy()).rejects.toMatchObject({
    details: { reason: 'no-recovery-copy' },
  });
  expect((await doc.download()).length).toBeGreaterThan(0);
  expect(storage.release).toHaveBeenCalledTimes(1);
  await expect(sync.snapshot()).rejects.toMatchObject({ details: { reason: 'needs-new-base' } });
  await doc.close();
  expect(storage.release).toHaveBeenCalledTimes(1);
});
