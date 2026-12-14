import { assertSyncAnswer, assertSyncInput, assertSyncRecordResources } from './codec';
import { syncDraftOf } from './draft';
import { encodeSyncKey, isSyncKey, pageOfSyncKey } from './key';
import { isSyncOwner, syncOwnerOf } from './owner';
import { problemOf, syncLinksOf } from './recordChecks';
import { assertSyncAuthor, checkSyncRecord, type SyncAuthorContext } from './rights';
import {
  SYNC_ANSWER_FORMAT,
  SYNC_ANSWER_VERSION,
  SYNC_CHANGE_FORMAT,
  type SyncAnswer,
  type SyncKey,
  type SyncOwner,
  type SyncRecord,
  type SyncSnapshot,
  type SyncSubmission,
} from './types';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import { encodePageKey, type PageRef } from '../identity/PageRef';
import { assertResourceIds, type ResourceId } from '../transfer/bundle';

/** Only the submission comes from the writer. Supply all other facts from the server. */
export interface SyncReconcileInput extends SyncAuthorContext {
  readonly submission: SyncSubmission;
  /** Confirmed rows for the submitted keys and their ancestors, including deletions. */
  readonly current: SyncSnapshot;
  /** The pages in this version of the file. */
  readonly pages: readonly PageRef[];
  /** Include named annotations too. Supply the targets of replies and popups as links. */
  readonly originals: readonly {
    readonly key: SyncKey;
    readonly owner: SyncOwner;
    readonly links?: readonly SyncKey[];
  }[];
}

/** Why the server kept its previous value for this key. */
export interface SyncRefusal {
  readonly key: SyncKey;
  readonly reason:
    | 'permission-denied'
    | 'protected-document'
    | 'name-prefix'
    | 'missing-parent'
    | 'linked-refusal';
}

export interface SyncReconcileResult {
  /** Upsert and broadcast only these rows. Includes all the bytes another device needs. */
  readonly stored: SyncSnapshot;
  /** Return to this writer. Its submission already holds some or all of the bytes. */
  readonly answer: SyncAnswer;
  /** Application feedback. A refused key is also accounted for in the answer. */
  readonly refused: readonly SyncRefusal[];
}

/**
 * Decide one new submission against a consistent view of the document. Authenticate the
 * writer and check for a replay first. Save the rows, request fingerprint and answer
 * atomically before delivery. Calling this twice on successive states counts as two edits.
 *
 * Invalid input throws before any result is returned. A permission refusal is a result:
 * the writer receives the confirmed row, or its key in `none` if there is no row.
 */
export async function reconcileSyncChange(input: SyncReconcileInput): Promise<SyncReconcileResult> {
  const { current, submission } = input;
  assertSyncAuthor(input);
  if (
    !submission?.submissionId ||
    typeof submission.submissionId !== 'string' ||
    submission.change?.format !== SYNC_CHANGE_FORMAT
  )
    invalid('expected a submission with a change');
  assertSyncInput(submission.change);
  const expected = current.base;
  const actual = submission.change.base;
  if (
    actual.sha256 !== expected.sha256 ||
    actual.sizeBytes !== expected.sizeBytes ||
    actual.layerSha256 !== expected.layerSha256
  ) {
    throw new EngineError(
      EngineErrorCode.Conflict,
      'sync: submission for another version of the file',
      {
        details: { reason: 'other-version', expected, actual },
      },
    );
  }

  const change = structuredClone(submission.change);
  const proposed = byKey(change.records);
  const previous = byKey(current.records);
  const decisions = decideGroups(input, proposed, previous);
  const result = resultOf(
    { submissionId: submission.submissionId, change },
    current,
    previous,
    decisions,
  );
  assertSyncAnswer(result.answer, undefined, change.resources);
  await assertResourceIds('annotation', change.resources);
  await assertResourceIds('annotation', result.answer.resources);
  return result;
}

interface Decisions {
  readonly accepted: ReadonlyMap<string, SyncRecord>;
  readonly reasons: ReadonlyMap<string, SyncRefusal['reason']>;
}

function decideGroups(
  input: SyncReconcileInput,
  proposed: ReadonlyMap<string, SyncRecord>,
  previous: ReadonlyMap<string, SyncRecord>,
): Decisions {
  const pages = new Set(input.pages.map(encodePageKey));
  const originals = byKey(input.originals);
  const document = { cameWithFile: (key: string) => originals.has(key) };
  const accepted = new Map<string, SyncRecord>();
  const reasons = new Map<string, SyncRefusal['reason']>();
  const related = new Map<string, string[]>();

  function oldLinks(key: string): string[] {
    const row = previous.get(key);
    if (row) return linksOf(row);
    return originals.get(key)?.links?.map(encodeSyncKey) ?? [];
  }

  for (const [key, row] of proposed) {
    const problem = problemOf(row, document);
    if (problem) invalid(`${key}: ${problem}`);
    if (!pages.has(encodePageKey(pageOfSyncKey(row.key)))) invalid(`unknown page for ${key}`);
    assertSyncRecordResources(row.data, row.resources, 'change', key);
    if (row.data) syncDraftOf(row);
    const before = previous.get(key);
    if (before && problemOf(before, document)) invalid(`invalid current row for ${key}`);
    const owner = before
      ? before.data
        ? syncOwnerOf(before.data)
        : before.owner
      : originals.get(key)?.owner;
    if ((before || originals.has(key)) && !isSyncOwner(owner)) invalid(`missing owner for ${key}`);

    const verdict = checkSyncRecord(row, owner ? { owner: { ...owner } } : null, input);
    if (verdict.status === 'allowed') accepted.set(key, verdict.record);
    else reasons.set(key, verdict.status === 'refused' ? verdict.reason : 'name-prefix');

    const links = linksOf(row);
    for (const parent of links) {
      // A deletion still names a known parent. Its replies can wait for a restore.
      if (
        !proposed.has(parent) &&
        !previous.has(parent) &&
        !originals.has(parent) &&
        !reasons.has(key)
      )
        reasons.set(key, 'missing-parent');
    }
    // A move or deletion can also change the note the popup just left.
    for (const parent of [...oldLinks(key), ...links]) {
      if (!proposed.has(parent)) continue;
      connect(related, key, parent);
      connect(related, parent, key);
    }
  }

  // Map iteration visits new entries too, so each refused key propagates once in both directions.
  for (const key of reasons.keys()) {
    for (const other of related.get(key) ?? []) {
      if (!reasons.has(other)) reasons.set(other, 'linked-refusal');
    }
  }
  for (const key of reasons.keys()) accepted.delete(key);
  assertAcyclic(accepted, oldLinks);
  return { accepted, reasons };
}

/** Only accepted rows go to other devices. The writer also needs a decision on each refusal. */
function resultOf(
  { submissionId, change }: SyncSubmission,
  current: SyncSnapshot,
  previous: ReadonlyMap<string, SyncRecord>,
  { accepted, reasons }: Decisions,
): SyncReconcileResult {
  const stored: SyncRecord[] = [];
  const records: SyncRecord[] = [];
  const none: SyncKey[] = [];
  const refused: SyncRefusal[] = [];
  const broadcast: Record<ResourceId, Uint8Array> = {};
  const resources: Record<ResourceId, Uint8Array> = {};
  for (const row of change.records) {
    const key = encodeSyncKey(row.key);
    const before = previous.get(key);
    const allowed = accepted.get(key);
    if (allowed) {
      const n = (before?.rev.n ?? 0) + 1;
      if (!Number.isSafeInteger(n))
        throw new EngineError(EngineErrorCode.Conflict, `sync: revision exhausted for ${key}`);
      const confirmed = { ...allowed, rev: { n, session: row.rev.session } };
      stored.push(confirmed);
      records.push(confirmed);
      for (const id of Object.values(row.resources)) broadcast[id] = change.resources[id];
    } else {
      refused.push({ key: row.key, reason: reasons.get(key)! });
      if (!before) {
        none.push(row.key);
        continue;
      }
      records.push(structuredClone(before));
      for (const id of Object.values(before.resources)) {
        if (change.resources[id] || resources[id]) continue;
        const bytes = current.resources[id];
        if (!bytes) invalid(`missing confirmed resource ${id}`);
        resources[id] = new Uint8Array(bytes);
      }
    }
  }
  const answer: SyncAnswer = {
    format: SYNC_ANSWER_FORMAT,
    version: SYNC_ANSWER_VERSION,
    submissionId,
    base: change.base,
    records,
    none,
    resources,
  };
  return { stored: { base: change.base, records: stored, resources: broadcast }, answer, refused };
}

function byKey<T extends { readonly key: SyncKey }>(rows: readonly T[]): Map<string, T> {
  const result = new Map<string, T>();
  for (const row of rows) {
    if (!isSyncKey(row.key)) invalid('invalid key');
    const key = encodeSyncKey(row.key);
    if (result.has(key)) invalid(`repeated key ${key}`);
    result.set(key, row);
  }
  return result;
}

function linksOf(row: SyncRecord): string[] {
  return row.data ? syncLinksOf(row.data) : [];
}

function connect(related: Map<string, string[]>, from: string, to: string): void {
  const links = related.get(from);
  if (links) links.push(to);
  else related.set(from, [to]);
}

/** Follow the final links through unchanged ancestors without recursing on long reply chains. */
function assertAcyclic(
  accepted: ReadonlyMap<string, SyncRecord>,
  oldLinks: (key: string) => string[],
): void {
  const visiting = new Set<string>();
  const done = new Set<string>();
  for (const start of accepted.keys()) {
    const stack = [{ key: start, leaving: false }];
    while (stack.length) {
      const { key, leaving } = stack.pop()!;
      if (leaving) {
        visiting.delete(key);
        done.add(key);
      } else if (!done.has(key)) {
        if (visiting.has(key)) invalid(`circular link at ${key}`);
        visiting.add(key);
        stack.push({ key, leaving: true });
        const row = accepted.get(key);
        for (const parent of row ? linksOf(row) : oldLinks(key)) {
          stack.push({ key: parent, leaving: false });
        }
      }
    }
  }
}

function invalid(message: string): never {
  throw new EngineError(EngineErrorCode.InvalidArg, `sync reconciliation: ${message}`);
}
