import type { SyncAuthorContext } from './rights';
import type { SyncAnnotation, SyncOwner, SyncRecord, SyncRevision } from './types';

/**
 * Where one key stands: the revision of its standing record, whether that
 * is a delete, and for a delete whose annotation it was, when that is known.
 */
export interface SyncKeyEntry {
  readonly rev: SyncRevision;
  readonly deleted: boolean;
  readonly owner?: SyncOwner;
}

/** A local write whose server hasn't answered yet. */
export interface SyncUnansweredWrite {
  readonly opId: string;
  /** What the device sent; never compared with incoming records. */
  readonly rev: SyncRevision;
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
 * - `keys`: every key whose standing record changed since then, shown,
 *   waiting or deleted. A key not listed stands as the file has it.
 * - `waiting`: records that stand for their key but are not in the
 *   document: what they link to isn't, or another popup holds the place.
 * - `unconfirmed`: records an author may not create, waiting for the
 *   annotation they change.
 * - `unanswered`: local writes the server hasn't answered, oldest first.
 * - `keptAside`: the latest record that arrived for a key while it had an
 *   unanswered write.
 */
export interface SyncState {
  readonly keys: ReadonlyMap<string, SyncKeyEntry>;
  readonly waiting: ReadonlyMap<string, SyncRecord>;
  readonly unconfirmed: ReadonlyMap<string, readonly SyncUnconfirmedRecord[]>;
  readonly unanswered: ReadonlyMap<string, readonly SyncUnansweredWrite[]>;
  readonly keptAside: ReadonlyMap<string, SyncRecord>;
  /** The size of the waiting and unconfirmed records, as UTF-8 JSON. */
  readonly waitingBytes: number;
}

/** The state of a document as it opened: nothing changed yet. */
export function emptySyncState(): SyncState {
  return {
    keys: new Map(),
    waiting: new Map(),
    unconfirmed: new Map(),
    unanswered: new Map(),
    keptAside: new Map(),
    waitingBytes: 0,
  };
}

/**
 * The highest `n` the device has seen for `key`: standing, waiting, kept
 * aside or its own unanswered writes; 0 for the file's state. Unconfirmed
 * records are left out: nothing has checked them yet.
 */
export function highestSeenOf(state: SyncState, key: string): number {
  let highest = state.keys.get(key)?.rev.n ?? 0;
  highest = Math.max(highest, state.waiting.get(key)?.rev.n ?? 0);
  highest = Math.max(highest, state.keptAside.get(key)?.rev.n ?? 0);
  for (const write of state.unanswered.get(key) ?? []) highest = Math.max(highest, write.rev.n);
  return highest;
}

/**
 * Whether the device has anything under `key`: a standing record, shown,
 * waiting or deleted, a record held for its author or kept aside, or a
 * write not yet answered. Whether an annotation came with the file under
 * it is the document's to say.
 */
export function holdsSyncKey(state: SyncState, key: string): boolean {
  return (
    state.keys.has(key) ||
    state.waiting.has(key) ||
    state.unconfirmed.has(key) ||
    state.keptAside.has(key) ||
    state.unanswered.has(key)
  );
}

/** How many records wait: the waiting and the unconfirmed ones. */
export function waitingCountOf(state: SyncState): number {
  let count = state.waiting.size;
  for (const records of state.unconfirmed.values()) count += records.length;
  return count;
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
  /** The annotation the document shows under `key`, linked by keys; `null` when it shows none. */
  shownOf(key: string): SyncShown | null;
  /** The keys of the annotations the document shows whose `reply.to`, or popup `parent`, is `key`. */
  linkedTo(key: string): readonly string[];
  /** Whether the file as opened holds an annotation under `key`. */
  cameWithFile(key: string): boolean;
  /** The annotation under `key` as the file as opened holds it; `null` when it holds none. */
  fileOf(key: string): SyncShown | null;
}
