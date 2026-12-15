import {
  MAX_SYNC_SUBMISSIONS,
  SYNC_CHECKPOINT_FORMAT,
  SYNC_CHECKPOINT_VERSION,
  syncSubmissionBytesOf,
  type PositionedSyncSubmission,
  type SyncCheckpoint,
  type SyncCheckpointHeader,
  type SyncCheckpointScope,
} from './checkpoint';
import { assertSyncInput, assertSyncRecordResources, assertSyncVersion } from './codec';
import { syncDraftOf } from './draft';
import { encodeSyncKey, pageOfSyncKey } from './key';
import { SyncPlanner, type SyncPlan } from './plan';
import { problemOf, syncLinksOf } from './recordChecks';
import {
  emptySyncState,
  type SyncDocumentView,
  type SyncServerState,
  type SyncUnansweredWrite,
} from './state';
import { SYNC_CHANGE_FORMAT, type SyncBase, type SyncChange, type SyncRecord } from './types';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import type { PageRef } from '../identity/PageRef';
import { isRecord, type ResourceId } from '../transfer/bundle';
import { assertWithinLimit, DEFAULT_BUNDLE_LIMITS as limits } from '../transfer/bundleLimits';

export interface SyncCheckpointContext extends SyncCheckpointScope {
  hasPage(page: PageRef): boolean;
  cameWithFile(key: string): boolean;
  resourceIdOf(bytes: Uint8Array): ResourceId;
}

export interface CheckedSyncCheckpoint extends SyncCheckpointHeader {
  readonly effective: readonly SyncRecord[];
  readonly server: SyncServerState;
  readonly pending: readonly PositionedSyncSubmission[];
  readonly resources: Readonly<Record<ResourceId, Uint8Array<ArrayBuffer>>>;
}

function invalid(message: string): never {
  throw new EngineError(EngineErrorCode.InvalidArg, 'sync checkpoint: ' + message, {
    details: { reason: 'invalid-checkpoint' },
  });
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function checkBase(expected: SyncBase, actual: SyncBase): void {
  if (
    actual.sha256 !== expected.sha256 ||
    actual.sizeBytes !== expected.sizeBytes ||
    actual.layerSha256 !== expected.layerSha256
  ) {
    throw new EngineError(EngineErrorCode.Conflict, 'sync checkpoint: different file or layer', {
      details: { reason: 'other-version', expected, actual },
    });
  }
}

/**
 * Validate a complete generation before installing any part of it. Check each submission as
 * one legal change. The confirmed history can span many such changes, so validate its rows
 * individually. The caller supplies file membership and hashing from the opening document.
 */
export function readSyncCheckpoint(
  input: unknown,
  context: SyncCheckpointContext,
): CheckedSyncCheckpoint {
  try {
    return validateCheckpoint(input, context);
  } catch (error) {
    // Shared record and change validators also run outside recovery.
    // Keep specific reasons such as unsupported-version intact.
    if (!EngineError.is(error, EngineErrorCode.InvalidArg) || error.details?.reason !== undefined)
      throw error;
    throw new EngineError(error.code, error.message, {
      cause: error,
      details: { ...error.details, reason: 'invalid-checkpoint' },
    });
  }
}

function validateCheckpoint(input: unknown, context: SyncCheckpointContext): CheckedSyncCheckpoint {
  if (!isRecord(input) || input.format !== SYNC_CHECKPOINT_FORMAT) invalid('unknown format');
  assertSyncVersion('checkpoint', SYNC_CHECKPOINT_VERSION, input.version);
  if (!hasText(input.generation) || !hasText(input.userId)) invalid('missing generation or writer');
  if (input.userId !== context.userId) {
    throw new EngineError(EngineErrorCode.Forbidden, 'sync checkpoint: different writer');
  }
  const fields = [
    'format',
    'version',
    'base',
    'userId',
    'generation',
    'effective',
    'keptAside',
    'pending',
    'resources',
  ];
  if (
    Object.keys(input).some((field) => !fields.includes(field)) ||
    !Array.isArray(input.effective) ||
    !Array.isArray(input.keptAside) ||
    !Array.isArray(input.pending) ||
    !isRecord(input.resources)
  )
    invalid('invalid tables');
  const base = input.base as SyncBase;
  assertSyncInput({ base, records: [], resources: {} });
  checkBase(context.base, base);
  if (input.pending.length > MAX_SYNC_SUBMISSIONS) invalid('too many pending submissions');

  const resources: Record<ResourceId, Uint8Array<ArrayBuffer>> = {};
  const named = new Set<ResourceId>();
  const pendingIds = new Set<ResourceId>();
  for (const [id, bytes] of Object.entries(input.resources)) {
    if (!/^sha256-[0-9a-f]{64}$/.test(id) || !(bytes instanceof Uint8Array))
      invalid('invalid resource');
    assertWithinLimit('annotation', limits, 'resourceBytes', bytes.byteLength);
    // A store may return a view into a whole generation. A retry transfers the entire
    // backing buffer, so isolate that view before the queue and the PDF share it.
    const resource =
      bytes.buffer instanceof ArrayBuffer && bytes.byteLength === bytes.buffer.byteLength
        ? (bytes as Uint8Array<ArrayBuffer>)
        : new Uint8Array(bytes);
    if (context.resourceIdOf(resource) !== id) invalid('resource hash mismatch');
    resources[id as ResourceId] = resource;
  }

  function resolve(ids: readonly ResourceId[]): SyncChange['resources'] {
    const found: Record<ResourceId, Uint8Array> = {};
    for (const id of ids) {
      if (typeof id !== 'string' || !Object.hasOwn(resources, id) || Object.hasOwn(found, id))
        invalid('missing or repeated resource');
      named.add(id);
      found[id] = resources[id]!;
    }
    return found;
  }

  function checkRow(row: SyncRecord): string {
    const problem = problemOf(row, context);
    if (problem) invalid(problem);
    const key = encodeSyncKey(row.key);
    if (!context.hasPage(pageOfSyncKey(row.key))) invalid('unknown page');
    assertSyncRecordResources(row.data, row.resources, 'change', key);
    if (row.data) {
      for (const link of syncLinksOf(row.data)) {
        if (link.startsWith('base:') && !context.cameWithFile(link)) invalid('unknown file link');
      }
      syncDraftOf(row);
    }
    return key;
  }

  function index(rows: readonly SyncRecord[]): Map<string, SyncRecord> {
    const result = new Map<string, SyncRecord>();
    for (const row of rows) {
      if (!isRecord(row?.resources)) invalid('missing row resources');
      assertSyncInput({ base, records: [row], resources: resolve(Object.values(row.resources)) });
      const key = checkRow(row);
      if (result.has(key)) invalid('repeated row');
      result.set(key, row);
    }
    return result;
  }

  const effective = index(input.effective);
  const keptAside = index(input.keptAside);
  const pending: PositionedSyncSubmission[] = [];
  const unanswered = new Map<string, SyncUnansweredWrite[]>();
  const seen = new Set<string>();
  let last = -1;
  let bytes = 0;
  for (const entry of input.pending as SyncCheckpoint['pending']) {
    if (
      !entry ||
      !Number.isSafeInteger(entry.position) ||
      entry.position <= last ||
      entry.position >= Number.MAX_SAFE_INTEGER
    )
      invalid('invalid submission order');
    last = entry.position;
    const { submissionId, change } = entry;
    if (!hasText(submissionId) || seen.has(submissionId))
      invalid('missing or repeated submission id');
    seen.add(submissionId);
    if (change?.format !== SYNC_CHANGE_FORMAT || !Array.isArray(change.resources))
      invalid('missing change');
    const submission = {
      position: entry.position,
      submissionId,
      change: { ...change, resources: resolve(change.resources) },
    };
    assertSyncInput(submission.change);
    checkBase(base, change.base);
    if (!change.records.length) invalid('empty submission');
    bytes += syncSubmissionBytesOf(submission);
    for (const id of change.resources) {
      if (!pendingIds.has(id)) bytes += resources[id]!.byteLength;
      pendingIds.add(id);
    }
    assertWithinLimit('annotation', limits, 'bundleBytes', bytes);
    const keys = new Set<string>();
    for (const row of change.records) {
      const key = checkRow(row);
      if (keys.has(key)) invalid('repeated key in submission');
      keys.add(key);
      const current = effective.get(key);
      const writes = unanswered.get(key) ?? [];
      if (!current || current.rev.n < row.rev.n || (writes.at(-1)?.rev.n ?? 0) > row.rev.n)
        invalid('missing or older effective row');
      writes.push({ submissionId, rev: row.rev });
      unanswered.set(key, writes);
    }
    pending.push(submission);
  }
  for (const key of keptAside.keys()) {
    if (!unanswered.has(key)) invalid('confirmed row without a pending write');
  }
  if (named.size !== Object.keys(resources).length) invalid('unreferenced resource');
  // The adapter may retain the supplied generation. Protect retries and held rows from later
  // mutation, while preserving one shared byte buffer per hash within the recovered session.
  return structuredClone({
    format: SYNC_CHECKPOINT_FORMAT,
    version: SYNC_CHECKPOINT_VERSION,
    base,
    userId: input.userId,
    generation: input.generation,
    effective: [...effective.values()],
    server: { unanswered, keptAside },
    pending,
    resources,
  });
}

/**
 * Rebuild waiting links on the clean opening file in stored order. A checkpoint may cover
 * many transfers. Each row has already passed validation. A child can precede its
 * parent anywhere in the generation.
 * Install the server indexes only after planning so a provisional edit cannot block itself.
 */
export function planSyncCheckpoint(
  checked: CheckedSyncCheckpoint,
  document: SyncDocumentView,
): SyncPlan {
  const planner = new SyncPlanner(emptySyncState('server'), document);
  for (const row of checked.effective) {
    planner.accept(encodeSyncKey(row.key), row);
    // A reply saved before its parent takes its place as soon as the
    // parent is available, before later independent annotations.
    planner.release();
  }
  const plan = planner.finish();
  return { ...plan, pending: { ...plan.pending, server: checked.server } };
}
