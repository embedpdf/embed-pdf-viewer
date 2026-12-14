import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import type { Kysely } from 'kysely';
import {
  createSqliteDb,
  migrate,
  sqliteMigrations,
  FsObjectStore,
  signDevToken,
  StorageKeys,
  type AppBundle,
  type DbSchema,
} from '../src/index';
import { buildAppForTesting } from '../src/app/buildApp';
import { createValidTestLicenseGate } from '../src/licensing/testing';

/**
 * A request never writes to `Object.prototype`, and a value found there never
 * reads as one of the request's own facts: a render query with a `__proto__`
 * key is refused, and the guards read `apiAuth`, `tenant` and the rest as
 * fields of the request itself.
 */

const STUB_ENTRY = new URL('./_helpers/stub-worker-entry.cjs', import.meta.url);
const SECRET = 'prototype-chain-secret';
const API_TOKEN = 'prototype-chain-root-token';
const VISITOR_TENANT = 'acme';
const OTHER_TENANT = 'globex';
const VISITOR_DOC = 'docpublic01';
const OTHER_DOC = 'docsecret01';

/** Every name a test here puts, or tries to put, on `Object.prototype`. */
const PLANTED = ['apiAuth', 'tenant', 'downloadLink', 'docPassword', 'editRequest', 'polluted'];
const prototype = Object.prototype as Record<string, unknown>;

interface Fixture {
  bundle: AppBundle;
  db: Kysely<DbSchema>;
  baseUrl: string;
  storageRoot: string;
  cacheRoot: string;
}

let fx: Fixture;

async function seedDocument(tenant: string, docId: string): Promise<void> {
  const bytes = new Uint8Array(4096);
  bytes[0] = 3; // the stub worker's page count
  bytes.set(randomBytes(4095), 1);
  const sha = createHash('sha256').update(bytes).digest('hex');
  await new FsObjectStore({ root: fx.storageRoot }).put(StorageKeys.basePdf(tenant, docId), bytes, {
    contentLength: bytes.byteLength,
  });
  await fx.db
    .insertInto('tenants')
    .values({ id: tenant, name: tenant })
    .onConflict((oc) => oc.column('id').doNothing())
    .execute();
  const now = Date.now();
  await fx.db
    .insertInto('documents')
    .values({
      id: docId,
      tenant_id: tenant,
      state: 'ready',
      base_sha: sha,
      storage_size_bytes: bytes.byteLength,
      metadata_json: null,
      idempotency_key: null,
      failure_reason: null,
      created_at: now,
      updated_at: now,
      created_by: null,
    })
    .execute();
}

beforeAll(async () => {
  const storageRoot = await mkdtemp(join(tmpdir(), 'prototype-chain-store-'));
  const cacheRoot = await mkdtemp(join(tmpdir(), 'prototype-chain-cache-'));
  const db = createSqliteDb({ path: ':memory:' });
  await migrate(db, { source: { kind: 'inline', migrations: sqliteMigrations } });
  const bundle = await buildAppForTesting({
    licenseGate: createValidTestLicenseGate(),
    verifier: { mode: 'hs256', secret: SECRET },
    apiAuthTokens: [API_TOKEN],
    workerEntry: STUB_ENTRY,
    poolSize: 1,
    db,
    objectStore: new FsObjectStore({ root: storageRoot }),
    autoProvisionTenant: true,
    sweepIntervalMs: 0,
    cacheRoot,
    cacheMaxBytes: 1024 * 1024,
    corsOrigins: '*',
  });
  const baseUrl = await bundle.app.listen({ host: '127.0.0.1', port: 0 });
  fx = { bundle, db, baseUrl, storageRoot, cacheRoot };
  await seedDocument(VISITOR_TENANT, VISITOR_DOC);
  await seedDocument(OTHER_TENANT, OTHER_DOC);
});

afterEach(() => {
  for (const name of PLANTED) delete prototype[name];
});

afterAll(async () => {
  if (!fx) return;
  await fx.bundle.shutdown();
  await fx.db.destroy();
  await rm(fx.storageRoot, { recursive: true, force: true });
  await rm(fx.cacheRoot, { recursive: true, force: true });
});

const get = (path: string, token: string): Promise<Response> =>
  fetch(`${fx.baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}` } });

/** What the share link gives: reading the document, its annotations and its fields. */
const VISITOR_SCOPE = ['doc.open', 'doc.render', 'doc.annotate.read', 'doc.forms.read'];

/** A share link's visitor: a grant's id traded for a doc token, with no account. */
async function visitorToken(): Promise<string> {
  const owner = signDevToken(SECRET, {
    sub: 'owner',
    tenant_id: VISITOR_TENANT,
    scope: ['grants.manage', ...VISITOR_SCOPE],
  });
  const created = await fetch(`${fx.baseUrl}/v1/tenants/${VISITOR_TENANT}/grants`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${owner}`, 'content-type': 'application/json' },
    body: JSON.stringify({ docId: VISITOR_DOC, scope: VISITOR_SCOPE }),
  });
  expect(created.status).toBe(200);
  const { grant } = (await created.json()) as { grant: { id: string } };
  const session = await fetch(`${fx.baseUrl}/v1/grant-sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://anywhere.example' },
    body: JSON.stringify({ grant: grant.id }),
  });
  expect(session.status).toBe(200);
  return ((await session.json()) as { token: string }).token;
}

/** What a doc token must never open: the deployment's tenants, another tenant's documents. */
async function adminStatuses(token: string): Promise<number[]> {
  const responses = await Promise.all([
    get('/v1/tenants', token),
    get(`/v1/tenants/${OTHER_TENANT}/documents`, token),
    get(`/v1/tenants/${OTHER_TENANT}/documents/${OTHER_DOC}/download`, token),
  ]);
  return responses.map((res) => res.status);
}

/** Ask for a token that holds everything in the other tenant. */
async function mintStatus(token: string): Promise<number> {
  const res = await fetch(`${fx.baseUrl}/v1/tenants/${OTHER_TENANT}/tokens`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'tenant', sub: 'visitor', scope: ['*'], expiresInSeconds: 60 }),
  });
  return res.status;
}

const RENDER = `/v1/docs/${VISITOR_DOC}/render/pages/obj:1/data`;
const LAYER = `/v1/docs/${VISITOR_DOC}/layers/default`;

describe('a request and the prototype chain', () => {
  test.each([
    ['a page picture', `${RENDER}?viewport.kind=width&viewport.width=320&__proto__.apiAuth=1`],
    ['a page picture, nested', `${RENDER}?viewport.kind=width&viewport.__proto__.polluted=1`],
    ['a page picture, by constructor', `${RENDER}?constructor.prototype.polluted=1`],
    ['annotation appearances', `${LAYER}/annotations/pages/obj:1/appearances?__proto__.apiAuth=1`],
    ['field appearances', `${LAYER}/form/pages/obj:1/appearances?__proto__.apiAuth=1`],
  ])('a query that names the prototype chain is refused: %s', async (_name, path) => {
    const visitor = await visitorToken();

    const res = await get(path, visitor);

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('InvalidArg');
    expect(body.error.message).toContain('must not contain the segment');
    for (const name of PLANTED) expect(({} as Record<string, unknown>)[name]).toBeUndefined();
    expect(await adminStatuses(visitor)).toEqual([403, 403, 403]);
  });

  test("a query with conflicting paths is the caller's mistake", async () => {
    const visitor = await visitorToken();
    const res = await get(`${RENDER}?viewport=width&viewport.kind=width`, visitor);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('InvalidArg');
  });

  test('a render with an ordinary query still answers', async () => {
    const visitor = await visitorToken();
    const res = await get(`${RENDER}?viewport.kind=width&viewport.width=320`, visitor);
    expect(res.status).toBe(200);
  });

  test.each([
    ['apiAuth', '1'],
    ['apiAuth', true],
    [
      'tenant',
      { id: OTHER_TENANT, sub: 'planted', claims: { tenant_id: OTHER_TENANT, scope: ['*'] } },
    ],
  ])('a planted Object.prototype.%s gives a doc token nothing', async (name, value) => {
    const visitor = await visitorToken();
    // The token route's schema builds its lookup table on first use, and
    // cannot build it while a key sits on `Object.prototype`: use it once
    // first, so the planted request reaches the guard.
    expect(await mintStatus(visitor)).toBe(403);
    prototype[name] = value;

    expect(await adminStatuses(visitor)).toEqual([403, 403, 403]);
    expect(await mintStatus(visitor)).toBe(403);
  });

  test("a planted Object.prototype.apiAuth gives another tenant's token nothing", async () => {
    const stranger = signDevToken(SECRET, {
      sub: 'backend',
      tenant_id: VISITOR_TENANT,
      scope: ['*'],
    });
    prototype['apiAuth'] = true;

    const [tenants, documents] = await Promise.all([
      get('/v1/tenants', stranger),
      get(`/v1/tenants/${OTHER_TENANT}/documents`, stranger),
    ]);

    expect(tenants.status).toBe(403);
    expect(documents.status).toBe(403);
  });

  test('the API token still opens every tenant', async () => {
    expect(await adminStatuses(API_TOKEN)).toEqual([200, 200, 200]);
  });
});
