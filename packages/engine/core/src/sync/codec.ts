/**
 * Changes, snapshots and answers as JSON, each resource in base64, for a relay, a
 * server or a database. Input may be hostile, so a parse checks the shape,
 * the limits and every resource against its id before anything uses it,
 * the cheapest checks first.
 */
import { answerRowsOf } from './answerKeys';
import { isSyncKey } from './key';
import { isSyncOwner } from './owner';
import { isValidSyncRevision } from './revision';
import {
  SYNC_ANSWER_FORMAT,
  SYNC_ANSWER_VERSION,
  SYNC_CHANGE_FORMAT,
  SYNC_CHANGE_VERSION,
  type SyncAnswer,
  type SyncChange,
  type SyncRecord,
  type SyncSnapshot,
} from './types';
import { ANNOTATION_RESOURCE_ROLE_NAMES, assertAnnotationResources } from '../annotation/resources';
import { ANNOTATION_SUBTYPES, type AnnotationSubtype } from '../annotation/subtype';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import { decodedLengthOf, fromBase64, toBase64 } from '../resource/base64';
import { isRecord, resourceIdOf, type ResourceId } from '../transfer/bundle';
import {
  DEFAULT_BUNDLE_LIMITS,
  manifestBytesOf,
  type BundleLimits,
} from '../transfer/bundleLimits';

export interface SyncTransferOptions {
  /** Changes, snapshots and answers use the bundle limits unless specified here. */
  readonly limits?: BundleLimits;
}

type Payload = 'change' | 'answer' | 'snapshot';

// Only snapshot JSON carries these fields. A server can build SyncSnapshot directly from its rows.
const SYNC_SNAPSHOT_FORMAT = 'embedpdf/sync-snapshot';
const SYNC_SNAPSHOT_VERSION = 1;

const PAYLOAD_FIELDS: Record<Payload, readonly string[]> = {
  change: ['format', 'version', 'base', 'opId', 'records', 'resources'],
  snapshot: ['base', 'records', 'resources'],
  answer: ['format', 'version', 'base', 'submissionId', 'records', 'none', 'resources'],
};
const RECORD_FIELDS = ['type', 'key', 'rev', 'data', 'owner', 'resources'] as const;
const RESOURCE_ID_PATTERN = /^sha256-[0-9a-f]{64}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
/** A resource's entry in the text besides its base64: its id, quotes and separators. */
const RESOURCE_ENTRY_CHARACTERS = 81;
/** The text's own keys and punctuation. */
const ENVELOPE_CHARACTERS = 512;

/**
 * Checked and server imports validate the whole transfer. A trusted client
 * snapshot can already be in memory without ever having been encoded. Keep
 * its row and resource limits and let the planner decide individual records.
 */
export function assertSyncInput(
  input: SyncChange | SyncSnapshot,
  check: 'manifest' | 'envelope' = 'manifest',
): void {
  if (!isRecord(input)) invalid('change', 'it is not an object');
  if (input.format === SYNC_SNAPSHOT_FORMAT)
    invalid('snapshot', 'use parseSyncSnapshot(text) before calling apply()');
  const payload =
    'format' in input || 'version' in input || 'opId' in input ? 'change' : 'snapshot';
  assertEnvelope(payload, input);
  const sizes = sizesOf(payload, input.resources);
  if (check === 'envelope') {
    if (!Array.isArray(input.records)) invalid(payload, 'records is not a list');
    transferBytes(
      payload,
      { records: input.records, none: [] },
      sizes,
      DEFAULT_BUNDLE_LIMITS,
      payload === 'change',
    );
    return;
  }
  assertManifest(payload, input, sizes, DEFAULT_BUNDLE_LIMITS);
}

/**
 * The JSON of `change`. Its shape and limits are checked first, so no text
 * is written that {@link parseSyncChange} refuses for them.
 */
export function stringifySyncChange(change: SyncChange, options?: SyncTransferOptions): string {
  const limits = options?.limits ?? DEFAULT_BUNDLE_LIMITS;
  assertEnvelope('change', change);
  assertManifest('change', change, sizesOf('change', change.resources), limits);
  const { format, version, base, opId, records } = change;
  return JSON.stringify({
    format,
    version,
    base,
    opId,
    records,
    resources: encode(change.resources),
  });
}

/**
 * The change a text holds, checked whole: `InvalidArg` for anything that
 * isn't a change of this format and version, a record of the wrong shape,
 * a resource that doesn't match its id, a record naming a resource that
 * isn't there, or a resource no record names; `PayloadTooLarge` past a
 * limit, before anything is decoded. A record's revision and data are
 * checked when it is applied, which drops what is wrong in them.
 */
export async function parseSyncChange(
  text: string,
  options?: SyncTransferOptions,
): Promise<SyncChange> {
  const limits = options?.limits ?? DEFAULT_BUNDLE_LIMITS;
  const { value, sizes } = readText('change', text, limits);
  assertManifest('change', value, sizes, limits);
  const resources = await decode('change', value.resources as Record<string, string>);
  const { format, version, base, opId, records } = value as unknown as SyncChange;
  return { format, version, base, opId, records, resources };
}

/**
 * Split a snapshot into ordered, self-contained transfers for stringifySyncSnapshot
 * or apply. Each part shares the original records and byte arrays. An empty
 * snapshot gives one empty part. If one record and its resources cannot fit,
 * the call fails with PayloadTooLarge before returning any parts.
 */
export function splitSyncSnapshot(
  snapshot: SyncSnapshot,
  options?: SyncTransferOptions,
): SyncSnapshot[] {
  const limits = options?.limits ?? DEFAULT_BUNDLE_LIMITS;
  assertEnvelope('snapshot', snapshot);
  assertFields('snapshot', snapshot);
  const sizes = sizesOf('snapshot', snapshot.resources);
  const named = new Set<string>();
  const parts: SyncSnapshot[] = [];
  const emptyBytes = manifestBytesOf({ records: [], none: [] });
  let records: SyncRecord[] = [];
  let resources: Record<ResourceId, Uint8Array> = {};
  let manifest = emptyBytes;
  let files = 0;
  let count = 0;
  function flush() {
    parts.push({ base: snapshot.base, records, resources });
    records = [];
    resources = {};
    manifest = emptyBytes;
    files = count = 0;
  }

  for (const [index, record] of snapshot.records.entries()) {
    assertRecord('snapshot', record, index, sizes, named);
    const ids = new Set(Object.values(record.resources));
    const bytes = manifestBytesOf(record);
    let additional = 0;
    let newFiles = 0;
    for (const id of ids) {
      const size = sizes.get(id)!;
      withinLimit('snapshot', limits, 'resourceBytes', size);
      if (!(id in resources)) {
        additional++;
        newFiles += size;
      }
    }
    // A nonempty array gains a comma as well as the new row.
    const next = manifest + 1 + bytes;
    if (
      records.length &&
      (records.length + 1 > limits.items ||
        count + additional > limits.resources ||
        next > limits.manifestBytes ||
        next + files + newFiles > limits.bundleBytes)
    )
      flush();
    manifest += bytes + (records.length ? 1 : 0);
    records.push(record);
    for (const id of ids) {
      if (id in resources) continue;
      resources[id] = snapshot.resources[id]!;
      count++;
      files += resources[id]!.byteLength;
    }
    if (records.length === 1) {
      withinLimit('snapshot', limits, 'items', 1);
      withinLimit('snapshot', limits, 'resources', count);
      withinLimit('snapshot', limits, 'manifestBytes', manifest);
      withinLimit('snapshot', limits, 'bundleBytes', manifest + files);
    }
  }
  assertNamedResources('snapshot', sizes, named);
  if (!records.length) transferBytes('snapshot', { records, none: [] }, sizes, limits);
  flush();
  return parts;
}

/** Encode a full snapshot or a server broadcast as versioned JSON with all referenced bytes. */
export function stringifySyncSnapshot(
  snapshot: SyncSnapshot,
  options?: SyncTransferOptions,
): string {
  const limits = options?.limits ?? DEFAULT_BUNDLE_LIMITS;
  assertEnvelope('snapshot', snapshot);
  const { base, records, resources } = snapshot;
  assertManifest('snapshot', snapshot, sizesOf('snapshot', resources), limits);
  return JSON.stringify({
    format: SYNC_SNAPSHOT_FORMAT,
    version: SYNC_SNAPSHOT_VERSION,
    base,
    records,
    resources: encode(resources),
  });
}

/** Check the snapshot version, manifest, limits and resource hashes, then return the rows for apply(). */
export async function parseSyncSnapshot(
  text: string,
  options?: SyncTransferOptions,
): Promise<SyncSnapshot> {
  const limits = options?.limits ?? DEFAULT_BUNDLE_LIMITS;
  const { value, sizes } = readText('snapshot', text, limits);
  assertManifest('snapshot', value, sizes, limits);
  const resources = await decode('snapshot', value.resources as Record<string, string>);
  const { base, records } = value as unknown as SyncSnapshot;
  return { base, records, resources };
}

/** Check a direct answer. Only the matching submission can supply omitted bytes. */
export function assertSyncAnswer(
  answer: SyncAnswer,
  limits: BundleLimits = DEFAULT_BUNDLE_LIMITS,
  submitted?: SyncChange['resources'],
): void {
  assertEnvelope('answer', answer);
  assertManifest('answer', answer, sizesOf('answer', answer.resources), limits, submitted);
}

/** Encode an answer. Resources already in this submission need not travel twice. */
export function stringifySyncAnswer(answer: SyncAnswer, options?: SyncTransferOptions): string {
  assertSyncAnswer(answer, options?.limits);
  return JSON.stringify({ ...answer, resources: encode(answer.resources) });
}

/** Decode the envelope and verify supplied bytes. Settlement checks omitted bytes against the submission. */
export async function parseSyncAnswer(
  text: string,
  options?: SyncTransferOptions,
): Promise<SyncAnswer> {
  const limits = options?.limits ?? DEFAULT_BUNDLE_LIMITS;
  const { value, sizes } = readText('answer', text, limits);
  assertManifest('answer', value, sizes, limits);
  const resources = await decode('answer', value.resources as Record<string, string>);
  const { format, version, base, submissionId, records, none } = value as unknown as SyncAnswer;
  return { format, version, base, submissionId, records, none, resources };
}

/** Parse the text once its length allows it, and size each resource from its base64. */
function readText(
  payload: Payload,
  text: string,
  limits: BundleLimits,
): { value: Record<string, unknown>; sizes: Map<string, number> } {
  const maxLength =
    Math.ceil((limits.bundleBytes * 4) / 3) +
    limits.resources * RESOURCE_ENTRY_CHARACTERS +
    ENVELOPE_CHARACTERS;
  if (typeof text !== 'string') invalid(payload, 'it is not text');
  if (text.length > maxLength) {
    throw new EngineError(
      EngineErrorCode.PayloadTooLarge,
      `the sync ${payload} is ${text.length} characters, more than one within ` +
        `${limits.bundleBytes} bytes can be`,
      { details: { limit: 'bundleBytes', max: limits.bundleBytes, fileLength: text.length } },
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new EngineError(EngineErrorCode.InvalidArg, `the text is not a sync ${payload}`, {
      cause: error,
    });
  }
  if (payload === 'snapshot') {
    if (!isRecord(value)) invalid(payload, 'it is not an object');
    const { format, version, ...snapshot } = value;
    if (format !== SYNC_SNAPSHOT_FORMAT) invalid(payload, 'unknown format');
    assertSyncVersion(payload, SYNC_SNAPSHOT_VERSION, version);
    value = snapshot;
  }
  assertEnvelope(payload, value);
  const encoded = value.resources;
  const sizes = new Map<string, number>();
  for (const [id, base64] of Object.entries(encoded)) {
    const size = typeof base64 === 'string' ? decodedLengthOf(base64) : null;
    if (size === null) invalid(payload, `resource ${id} is not base64`);
    sizes.set(id, size);
  }
  return { value, sizes };
}

/** Check this before reading any fields specific to a version of a stored or transmitted value. */
export function assertSyncVersion(
  payload: Payload | 'checkpoint',
  expected: number,
  received: unknown,
): void {
  if (!Number.isSafeInteger(received))
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      `sync ${payload}: missing or malformed version`,
      payload === 'checkpoint' ? { details: { reason: 'invalid-checkpoint' } } : undefined,
    );
  if (received !== expected) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      `sync ${payload}: unsupported version ${received}`,
      {
        details: { reason: 'unsupported-version', expected, received },
      },
    );
  }
}

/** Check the version before interpreting any fields specific to that version. */
function assertEnvelope(
  payload: Payload,
  value: unknown,
): asserts value is Record<string, unknown> & { resources: object } {
  if (!isRecord(value)) invalid(payload, 'it is not an object');
  if (payload !== 'snapshot') {
    const format = payload === 'change' ? SYNC_CHANGE_FORMAT : SYNC_ANSWER_FORMAT;
    if (value.format !== format) invalid(payload, 'unknown format');
    const expected = payload === 'change' ? SYNC_CHANGE_VERSION : SYNC_ANSWER_VERSION;
    assertSyncVersion(payload, expected, value.version);
  }
  if (!isRecord(value.resources)) invalid(payload, 'missing resources');
  if (payload === 'change' && (typeof value.opId !== 'string' || value.opId.length === 0))
    invalid(payload, 'missing operation id');
  if (
    payload === 'answer' &&
    (typeof value.submissionId !== 'string' || value.submissionId.length === 0)
  )
    invalid(payload, 'missing submission id');
}

function transferBytes(
  payload: Payload,
  manifest: { records: readonly unknown[]; none: readonly unknown[]; [field: string]: unknown },
  sizes: ReadonlyMap<string, number>,
  limits: BundleLimits,
  measureManifest = true,
): number {
  withinLimit(payload, limits, 'items', manifest.records.length + manifest.none.length);
  withinLimit(payload, limits, 'resources', sizes.size);
  let bytes = measureManifest ? manifestBytesOf(manifest) : 0;
  withinLimit(payload, limits, 'manifestBytes', bytes);
  for (const size of sizes.values()) {
    withinLimit(payload, limits, 'resourceBytes', size);
    bytes += size;
  }
  withinLimit(payload, limits, 'bundleBytes', bytes);
  return bytes;
}

/**
 * Everything but the resources' bytes, given their sizes by id: the
 * envelope, the limits, each record's shape, and that records and
 * resources name each other exactly.
 */
function assertManifest(
  payload: Payload,
  value: Record<string, unknown>,
  sizes: ReadonlyMap<string, number>,
  limits: BundleLimits,
  submitted?: SyncChange['resources'],
): void {
  const { records, none } = assertFields(payload, value);
  let bytes = transferBytes(
    payload,
    payload === 'answer'
      ? {
          format: value.format,
          version: value.version,
          base: value.base,
          submissionId: value.submissionId,
          records,
          none,
        }
      : { records, none },
    sizes,
    limits,
  );

  const named = new Set<string>();
  for (const [index, record] of records.entries()) {
    assertRecord(payload, record, index, sizes, named);
  }
  if (payload === 'answer') {
    answerRowsOf({ records, none });
    withinLimit(payload, limits, 'resources', named.size);
    if (submitted) {
      // Verify the fully resolved size, counting each referenced buffer once.
      for (const id of named) {
        if (sizes.has(id)) continue;
        const held = submitted[id as ResourceId];
        if (!held) invalid(payload, `missing resource ${id} in this submission`);
        withinLimit(payload, limits, 'resourceBytes', held.byteLength);
        bytes += held.byteLength;
      }
      withinLimit(payload, limits, 'bundleBytes', bytes);
    }
  }
  assertNamedResources(payload, sizes, named);
}

function assertFields(payload: Payload, value: Record<string, unknown>) {
  const fields = PAYLOAD_FIELDS[payload];
  for (const field of Object.keys(value)) {
    if (!fields.includes(field)) {
      invalid(payload, `it has an unknown field '${field}'`);
    }
  }
  assertBase(payload, value.base);
  const { records } = value;
  if (!Array.isArray(records)) invalid(payload, 'records is not a list');
  const none = payload === 'answer' ? value.none : [];
  if (!Array.isArray(none)) invalid(payload, 'none is not a list');

  return { records, none };
}

function assertNamedResources(
  payload: Payload,
  sizes: ReadonlyMap<string, number>,
  named: ReadonlySet<string>,
): void {
  for (const id of sizes.keys()) {
    if (!RESOURCE_ID_PATTERN.test(id))
      invalid(payload, `${JSON.stringify(id)} is not a resource id`);
    if (!named.has(id)) invalid(payload, `resource ${id} is named by no record`);
  }
}

const BASE_FIELDS = ['sha256', 'sizeBytes', 'layerSha256'];

function assertBase(payload: Payload, base: unknown): void {
  if (
    !isRecord(base) ||
    Object.keys(base).some((field) => !BASE_FIELDS.includes(field)) ||
    typeof base.sha256 !== 'string' ||
    !SHA256_PATTERN.test(base.sha256) ||
    !Number.isSafeInteger(base.sizeBytes) ||
    (base.sizeBytes as number) < 0 ||
    // The saved layer the file was opened with: left out, or a hash.
    ('layerSha256' in base &&
      (typeof base.layerSha256 !== 'string' || !SHA256_PATTERN.test(base.layerSha256)))
  ) {
    invalid(payload, 'its base is not a file version: { sha256, sizeBytes, layerSha256? }');
  }
}

/**
 * A record's shape: the fields of a record, a key, a revision of a number
 * and a session, data that is an annotation or `null`, an owner on a
 * delete only, and resources by role that the payload holds.
 */
function assertRecord(
  payload: Payload,
  record: unknown,
  index: number,
  sizes: ReadonlyMap<string, number>,
  named: Set<string>,
): void {
  const where = `record ${index}`;
  if (!isRecord(record)) invalid(payload, `${where} is not an object`);
  for (const field of Object.keys(record)) {
    if (!(RECORD_FIELDS as readonly string[]).includes(field)) {
      invalid(payload, `${where} has an unknown field '${field}'`);
    }
  }
  if (record.type !== 'annotation') {
    invalid(payload, `${where} is of an unknown type ${JSON.stringify(record.type)}`);
  }
  if (!isSyncKey(record.key)) invalid(payload, `${where} has no key`);
  const rev = record.rev;
  if (
    !isRecord(rev) ||
    Object.keys(rev).some((field) => field !== 'n' && field !== 'session') ||
    typeof rev.n !== 'number' ||
    typeof rev.session !== 'string'
  ) {
    invalid(payload, `${where} has no revision: { n, session }`);
  }
  if (payload === 'answer' && !isValidSyncRevision(rev))
    invalid(payload, `${where} has an invalid revision`);
  const data = record.data;
  if (data !== null && (!isRecord(data) || typeof data.subtype !== 'string')) {
    invalid(payload, `${where} has data that is no annotation`);
  }
  if ('owner' in record) {
    if (data !== null) invalid(payload, `${where} has an owner, which only a delete has`);
    if (!isSyncOwner(record.owner)) {
      invalid(payload, `${where} has an owner that is not { author, userId, createdBy, groupId }`);
    }
  }
  if (!isRecord(record.resources)) invalid(payload, `${where} has no resources`);
  for (const [role, id] of Object.entries(record.resources)) {
    if (!(ANNOTATION_RESOURCE_ROLE_NAMES as readonly string[]).includes(role)) {
      invalid(payload, `${where} names an unknown resource role '${role}'`);
    }
    if (typeof id !== 'string' || !RESOURCE_ID_PATTERN.test(id)) {
      invalid(payload, `${where} names ${JSON.stringify(id)}, which is not a resource id`);
    }
    if (payload !== 'answer' && !sizes.has(id))
      invalid(payload, `${where} names ${id}, which the ${payload} doesn't hold`);
    named.add(id);
  }
  if (payload === 'answer') assertSyncRecordResources(data, record.resources, payload, where);
}

/** The server must be able to return each submitted record as a confirmed row. */
export function assertSyncRecordResources(
  data: unknown,
  resources: Readonly<Record<string, unknown>>,
  payload: Payload,
  where: string,
): void {
  if (!data) {
    if (Object.keys(resources).length) invalid(payload, `${where} is a deletion with resources`);
    return;
  }
  const subtype = (data as { subtype: AnnotationSubtype }).subtype;
  if (!ANNOTATION_SUBTYPES.includes(subtype) || subtype === 'unsupported' || subtype === 'widget')
    invalid(payload, `${where} has an unsupported kind`);
  assertAnnotationResources(subtype, resources, 'create');
}

/** Decode each resource and check it against its id. */
async function decode(
  payload: Payload,
  encoded: Readonly<Record<string, string>>,
): Promise<Record<ResourceId, Uint8Array>> {
  const resources: Record<ResourceId, Uint8Array> = {};
  for (const [id, base64] of Object.entries(encoded)) {
    let bytes: Uint8Array;
    try {
      bytes = fromBase64(base64);
    } catch (error) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `sync ${payload}: resource ${id} is not base64`,
        {
          cause: error,
        },
      );
    }
    if ((await resourceIdOf(bytes)) !== id) {
      invalid(payload, `resource ${id} doesn't match its id`);
    }
    resources[id as ResourceId] = bytes;
  }
  return resources;
}

function encode(resources: Readonly<Record<string, Uint8Array>>): Record<string, string> {
  const encoded: Record<string, string> = {};
  for (const [id, bytes] of Object.entries(resources)) encoded[id] = toBase64(bytes);
  return encoded;
}

function sizesOf(
  payload: Payload,
  resources: Readonly<Record<string, Uint8Array>>,
): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const [id, bytes] of Object.entries(resources ?? {})) {
    if (!(bytes instanceof Uint8Array)) invalid(payload, `resource ${id} is not bytes`);
    sizes.set(id, bytes.length);
  }
  return sizes;
}

/** Refuse `value` past the limit named `limit`, as a bundle past it is refused. */
function withinLimit(
  payload: Payload,
  limits: BundleLimits,
  limit: keyof BundleLimits,
  value: number,
): void {
  const max = limits[limit];
  if (value <= max) return;
  throw new EngineError(
    EngineErrorCode.PayloadTooLarge,
    `the sync ${payload} is past its ${limit} limit: ${value} > ${max}`,
    { details: { limit, max, value } },
  );
}

function invalid(payload: Payload, message: string): never {
  throw new EngineError(EngineErrorCode.InvalidArg, `sync ${payload}: ${message}`);
}
