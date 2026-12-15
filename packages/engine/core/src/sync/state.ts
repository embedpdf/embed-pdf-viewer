import type { SyncAuthorContext } from './rights';
import type { SyncAnnotation, SyncRecord, SyncRevision } from './types';
import type { ResourceId } from '../transfer/bundle';
import type { BundleLimits } from '../transfer/bundleLimits';

export type WaitingUsage = Pick<
  BundleLimits,
  'items' | 'manifestBytes' | 'resources' | 'bundleBytes'
>;

/** A local write whose server hasn't answered yet. */
export interface SyncUnansweredWrite {
  readonly submissionId: string;
  /** What the device sent; never compared with incoming records. */
  readonly rev: SyncRevision;
}

export interface SyncServerState {
  /** Pending local changes by key in submission order. */
  readonly unanswered: ReadonlyMap<string, readonly SyncUnansweredWrite[]>;
  /** Highest confirmed row received while a key has outstanding changes. */
  readonly keptAside: ReadonlyMap<string, SyncRecord>;
}

/** A record its author may not create, waiting for its annotation to be there, and who it is checked as. */
export interface SyncUnconfirmedRecord {
  readonly record: SyncRecord;
  readonly author: SyncAuthorContext;
}

/**
 * What a document's sync remembers besides the document itself, by key
 * string ({@link encodeSyncKey}). Kept from the moment the document opens:
 *
 * - `records`: the effective record for each changed key, shown,
 *   waiting or deleted. A key not listed stands as the file has it.
 * - `waiting`: records that stand for their key but are not in the
 *   document: what they link to isn't, or another popup holds the place.
 * - `unconfirmed`: records an author may not create, waiting for the
 *   annotation they change.
 * - `server`: only documents awaiting server decisions keep pending writes.
 */
export interface SyncState {
  readonly records: ReadonlyMap<string, SyncRecord>;
  readonly waiting: ReadonlyMap<string, SyncRecord>;
  /** The waiting keys that can move when their parent or target changes. */
  readonly waitingByLink: ReadonlyMap<string, ReadonlySet<string>>;
  readonly unconfirmed: ReadonlyMap<string, readonly SyncUnconfirmedRecord[]>;
  /** Derived client indexes. A writer's unresolved work is a subset of all their waits. */
  readonly unresolved: ReadonlyMap<string, boolean>;
  readonly waitingUsage: ReadonlyMap<string, WaitingUsage>;
  readonly waitingReferences: ReadonlyMap<string, number>;
  readonly server?: SyncServerState;
  /** Waiting and unconfirmed records together, including multiple candidates for one key. */
  readonly waitingCount: number;
  /** The size of the waiting and unconfirmed records, as UTF-8 JSON. */
  readonly waitingBytes: number;
}

/** The state of a document as it opened: nothing changed yet. */
export function emptySyncState(order: 'client' | 'server' = 'client'): SyncState {
  return {
    records: new Map(),
    waiting: new Map(),
    waitingByLink: new Map(),
    unconfirmed: new Map(),
    unresolved: new Map(),
    waitingUsage: new Map(),
    waitingReferences: new Map(),
    ...(order === 'server' ? { server: { unanswered: new Map(), keptAside: new Map() } } : {}),
    waitingCount: 0,
    waitingBytes: 0,
  };
}

/**
 * The highest `n` the device has seen for `key`: standing, waiting, kept
 * aside or its own unanswered writes; 0 for the file's state. Unconfirmed
 * records are left out: nothing has checked them yet.
 */
export function highestSeenOf(state: SyncState, key: string): number {
  let highest = state.records.get(key)?.rev.n ?? 0;
  if (!state.server) return highest;
  highest = Math.max(highest, state.server.keptAside.get(key)?.rev.n ?? 0);
  for (const write of state.server.unanswered.get(key) ?? [])
    highest = Math.max(highest, write.rev.n);
  return highest;
}

/** An annotation the document shows, as a record would carry it. */
export interface SyncShown {
  readonly data: SyncAnnotation;
  readonly resources: SyncRecord['resources'];
}

/**
 * The document as sync reads it, by key string. Only what is in the
 * document now: an apply keeps its own writes on top.
 */
export interface SyncDocumentView {
  /** Length of a retained or incoming buffer, when the engine holds resource bytes. */
  resourceBytesOf?(id: ResourceId): number;
  /** The annotation the document shows under `key`, linked by keys; `null` when it shows none. */
  shownOf(key: string): SyncShown | null;
  /** The keys of the annotations the document shows whose `reply.to`, or popup `parent`, is `key`. */
  linkedTo(key: string): readonly string[];
  /** Whether the file as opened holds an annotation under `key`. */
  cameWithFile(key: string): boolean;
  /** The annotation under `key` as the file as opened holds it; `null` when it holds none. */
  fileOf(key: string): SyncShown | null;
}
