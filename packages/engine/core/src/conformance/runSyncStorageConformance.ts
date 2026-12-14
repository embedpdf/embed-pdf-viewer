import type { ConformanceTestRunner } from './runMetadataConformance';
import { toPageRef } from '../identity/PageRef';
import {
  SYNC_CHECKPOINT_FORMAT,
  SYNC_CHECKPOINT_VERSION,
  type SyncCheckpointChanges,
  type StoredSyncSubmission,
} from '../sync/checkpoint';
import { encodeSyncKey } from '../sync/key';
import type { SyncStorage, SyncStorageBatch, SyncStorageSession } from '../sync/storage';
import { SYNC_CHANGE_FORMAT, SYNC_CHANGE_VERSION, type SyncRecord } from '../sync/types';

export interface SyncStorageConformanceOptions {
  label: string;
  /** Return an empty, disposable document store per test, bound to the given account. */
  makeStorage: (testId: string, userId: string) => SyncStorage | Promise<SyncStorage>;
}

const scope = { userId: 'ann', base: { sha256: 'a'.repeat(64), sizeBytes: 2048 } };
const claim = {
  version: SYNC_CHECKPOINT_VERSION,
  owner: 'writer',
  expected: null,
  generation: 'g1',
  changes: null,
} as const;
const changes = (overrides: Partial<SyncCheckpointChanges> = {}): SyncCheckpointChanges => ({
  effective: new Map(),
  keptAside: new Map(),
  pending: new Map(),
  resources: {},
  released: [],
  ...overrides,
});
function deletion(name: string): SyncRecord {
  return {
    type: 'annotation',
    key: { kind: 'named', page: toPageRef(3), name },
    rev: { n: 1, session: 'writer' },
    data: null,
    owner: { userId: scope.userId, author: null, groupId: null, createdBy: null },
    resources: {},
  };
}
function submission(submissionId: string, position: number, row: SyncRecord): StoredSyncSubmission {
  return {
    submissionId,
    position,
    change: {
      format: SYNC_CHANGE_FORMAT,
      version: SYNC_CHANGE_VERSION,
      base: scope.base,
      opId: submissionId,
      records: [row],
      resources: [],
    },
  };
}

/** Exercise storage directly, including retries, replacement order and handoff between writers. */
export function runSyncStorageConformance(
  runner: ConformanceTestRunner,
  options: SyncStorageConformanceOptions,
): void {
  const { describe, test, expect } = runner;
  describe('sync storage: ' + options.label, () => {
    const signal = new AbortController().signal;
    async function reserve(storage: SyncStorage) {
      const session = await storage.acquire(structuredClone(scope), signal);
      if (!session) throw new Error('Expected an exclusive storage session');
      return session;
    }
    const commit = (session: SyncStorageSession, batch: SyncStorageBatch) =>
      session.commit(structuredClone(batch), signal);
    test('exclusive claim, idempotent retry, stale generation and owner', async () => {
      const store = await options.makeStorage('claims', scope.userId);
      const first = await reserve(store);
      try {
        expect(await first.load(signal)).toBeNull();
        const other = await store.acquire(structuredClone(scope), signal);
        other?.release();
        expect(other).toBeNull();
        expect(await commit(first, claim)).toBe('stored');
        expect(await commit(first, claim)).toBe('stored');
        expect(await commit(first, { ...claim, generation: 'stale' })).toBe('stale');
      } finally {
        first.release();
      }
      const next = await reserve(store);
      try {
        expect((await next.load(signal))?.generation).toBe('g1');
        expect(
          await commit(next, { ...claim, expected: 'g1', owner: 'next', generation: 'g2' }),
        ).toBe('stored');
        const stale = { ...claim, expected: 'g2', generation: 'g3', changes: changes() };
        expect(await commit(next, stale)).toBe('stale');
        expect((await next.load(signal))?.generation).toBe('g2');
      } finally {
        next.release();
      }
    });

    test('updates keep insertion order, removals append on reinsertion and submissions keep their positions', async () => {
      const store = await options.makeStorage('order', scope.userId);
      const z = deletion('z'),
        a = deletion('a'),
        newZ = { ...z, rev: { ...z.rev, n: 2 } };
      const zk = encodeSyncKey(z.key),
        ak = encodeSyncKey(a.key);
      const first = submission('z', 3, z),
        second = submission('a', 7, a);
      const id = 'sha256-ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
      const resources = { [id]: new Uint8Array([97, 98, 99]) };
      const initial = {
        ...claim,
        expected: 'g1',
        generation: 'g2',
        changes: changes({
          effective: new Map([
            [zk, z],
            [ak, a],
          ]),
          pending: new Map([
            ['z', first],
            ['a', second],
          ]),
          resources,
        }),
      };
      const session = await reserve(store);
      try {
        expect(await commit(session, claim)).toBe('stored');
        expect(await commit(session, initial)).toBe('stored');
        expect(await commit(session, initial)).toBe('stored');
        expect(
          await commit(session, {
            ...claim,
            expected: 'g2',
            generation: 'g3',
            changes: changes({
              effective: new Map([[zk, newZ]]),
              keptAside: new Map([[zk, z]]),
            }),
          }),
        ).toBe('stored');
      } finally {
        session.release();
      }
      const reopened = await reserve(store);
      try {
        expect(await reopened.load(signal)).toEqual({
          format: SYNC_CHECKPOINT_FORMAT,
          version: claim.version,
          ...scope,
          generation: 'g3',
          effective: [newZ, a],
          keptAside: [z],
          pending: [first, second],
          resources,
        });
        const resume = { ...claim, owner: 'resumed', expected: 'g3', generation: 'g4' };
        expect(await commit(reopened, resume)).toBe('stored');
        expect(
          await commit(reopened, {
            ...resume,
            expected: 'g4',
            generation: 'g5',
            changes: changes({
              effective: new Map([[zk, null]]),
              keptAside: new Map([[zk, null]]),
              pending: new Map([['z', null]]),
              released: [id],
            }),
          }),
        ).toBe('stored');
        expect(
          await commit(reopened, {
            ...resume,
            expected: 'g5',
            generation: 'g6',
            changes: changes({
              effective: new Map([[zk, z]]),
            }),
          }),
        ).toBe('stored');
        expect(await reopened.load(signal)).toMatchObject({
          generation: 'g6',
          effective: [a, z],
          keptAside: [],
          pending: [second],
          resources: {},
        });
        expect((await reopened.load(signal))?.resources).toEqual({});
      } finally {
        reopened.release();
      }
    });
  });
}
