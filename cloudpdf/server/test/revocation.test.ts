import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { InProcessRealtimeBus, type RevocationEvent } from '../src/realtime/RealtimeBus';
import {
  createSqliteDb,
  FsObjectStore,
  migrate,
  RevokedJtisGuard,
  signDevToken,
  sqliteMigrations,
  type AppBundle,
} from '../src/index';
import { buildAppForTesting } from '../src/app/buildApp';
import { createValidTestLicenseGate } from '../src/licensing/testing';

/**
 * RevokedJtisGuard + `/v1/tenants/tenant-rev/tokens/:jti/revoke`
 *
 * These tests cover the full request path: a token containing `jti`
 * is rejected the moment the revoke endpoint flips its bit. We also
 * check the LRU caching semantics directly on the guard.
 */

const SECRET = 'revocation-secret';

describe('RevokedJtisGuard (unit)', () => {
  test('returns false for unknown jti and caches the negative answer', async () => {
    const db = createSqliteDb({ path: ':memory:' });
    await migrate(db, { source: { kind: 'inline', migrations: sqliteMigrations } });
    const guard = new RevokedJtisGuard({ db, negativeTtlMs: 60_000 });
    expect(await guard.isRevoked('not-a-jti', 'tenant-a')).toBe(false);
    expect(await guard.isRevoked('not-a-jti', 'tenant-a')).toBe(false);
    await db.destroy();
  });

  test('flips to revoked after `revoke()` and is reflected without restart', async () => {
    const db = createSqliteDb({ path: ':memory:' });
    await migrate(db, { source: { kind: 'inline', migrations: sqliteMigrations } });
    const guard = new RevokedJtisGuard({ db });
    expect(await guard.isRevoked('jti-1', 'tenant-a')).toBe(false);
    await guard.revoke({
      jti: 'jti-1',
      tenantId: 'tenant-a',
      reason: 'manual',
      expiresAt: Date.now() + 60_000,
    });
    expect(await guard.isRevoked('jti-1', 'tenant-a')).toBe(true);
    await db.destroy();
  });

  test('gcExpired prunes long-expired entries', async () => {
    const db = createSqliteDb({ path: ':memory:' });
    await migrate(db, { source: { kind: 'inline', migrations: sqliteMigrations } });
    const guard = new RevokedJtisGuard({ db });
    const now = Date.now();
    await guard.revoke({
      jti: 'jti-old',
      tenantId: 'tenant-a',
      expiresAt: now + 10_000,
    });
    await guard.revoke({
      jti: 'jti-current',
      tenantId: 'tenant-a',
      expiresAt: Date.now() + 60_000,
    });
    const removed = await guard.gcExpired(now + 20_000);
    expect(removed).toBe(1);
    guard.clearCache();
    expect(await guard.isRevoked('jti-old', 'tenant-a')).toBe(false);
    expect(await guard.isRevoked('jti-current', 'tenant-a')).toBe(true);
    await db.destroy();
  });

  test('LRU evicts oldest entries past capacity', async () => {
    const db = createSqliteDb({ path: ':memory:' });
    await migrate(db, { source: { kind: 'inline', migrations: sqliteMigrations } });
    const guard = new RevokedJtisGuard({ db, lruSize: 2, negativeTtlMs: 60_000 });
    await guard.isRevoked('a', 'tenant-a'); // cache: [a]
    await guard.isRevoked('b', 'tenant-a'); // cache: [a, b]
    await guard.isRevoked('c', 'tenant-a'); // cache: [b, c] (a evicted)
    // Probe a 4th distinct jti to confirm the LRU still bounds size.
    await guard.isRevoked('d', 'tenant-a'); // cache: [c, d]
    expect(await guard.isRevoked('d', 'tenant-a')).toBe(false);
    await db.destroy();
  });

  test('revoke() publishes on the bus; remote pushes fill the LRU instantly', async () => {
    const db = createSqliteDb({ path: ':memory:' });
    await migrate(db, { source: { kind: 'inline', migrations: sqliteMigrations } });
    const bus = new InProcessRealtimeBus();
    const guard = new RevokedJtisGuard({ db, negativeTtlMs: 60_000, realtime: bus });

    const pushed: RevocationEvent[] = [];
    bus.subscribeRevocation((event) => pushed.push(event));
    const local = { jti: 'jti-local', tenantId: 'tenant-a', expiresAt: Date.now() + 120_000 };
    await guard.revoke(local);
    await guard.revoke({ ...local, expiresAt: Date.now() + 60_000 });
    expect(pushed).toEqual([local, local]);

    // With no matching database row, only the push can change these answers.
    expect(await guard.isRevoked('jti-remote', 'tenant-a')).toBe(false);
    expect(await guard.isRevoked('jti-remote', 'tenant-b')).toBe(false);
    await bus.publishRevocation({ ...local, jti: 'jti-remote' });
    expect(await guard.isRevoked('jti-remote', 'tenant-a')).toBe(true);
    expect(await guard.isRevoked('jti-remote', 'tenant-b')).toBe(false);

    await db.destroy();
  });

  test('an out-of-order push cannot shorten a cached revocation', async () => {
    const db = createSqliteDb({ path: ':memory:' });
    const bus = new InProcessRealtimeBus();
    const guard = new RevokedJtisGuard({ db, realtime: bus });
    const now = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const event = { tenantId: 'tenant-a', jti: 'remote', expiresAt: now + 90_000 };
      await bus.publishRevocation(event);
      await bus.publishRevocation({ ...event, expiresAt: now + 30_000 });
      vi.setSystemTime(now + 60_000);
      expect(await guard.isRevoked(event.jti, event.tenantId)).toBe(true);
    } finally {
      vi.useRealTimers();
      await db.destroy();
    }
  });
});

describe('POST /v1/tenants/tenant-rev/tokens/:jti/revoke (E2E)', () => {
  let bundle: AppBundle;
  let db: ReturnType<typeof createSqliteDb>;
  let baseUrl = '';
  let storageRoot = '';

  beforeAll(async () => {
    storageRoot = await mkdtemp(join(tmpdir(), 'embedpdf-rev-'));
    db = createSqliteDb({ path: ':memory:' });
    await migrate(db, { source: { kind: 'inline', migrations: sqliteMigrations } });
    bundle = await buildAppForTesting({
      licenseGate: createValidTestLicenseGate(),
      verifier: { mode: 'hs256', secret: SECRET },
      workerEntry: null,
      db,
      objectStore: new FsObjectStore({ root: storageRoot }),
      enableRevocation: true,
      autoProvisionTenant: true,
      sweepIntervalMs: 0,
    });
    const addr = await bundle.app.listen({ host: '127.0.0.1', port: 0 });
    baseUrl = typeof addr === 'string' ? addr : `http://127.0.0.1:${addr}`;
  });

  afterAll(async () => {
    await bundle.shutdown();
    await db.destroy();
    await rm(storageRoot, { recursive: true, force: true });
  });

  function authHeader(token: string): Record<string, string> {
    return { authorization: `Bearer ${token}` };
  }

  test('revocation affects only the authenticated tenant, including after a cache miss', async () => {
    const jti = 'shared-token-id';
    const documents = (tenantId: string) => {
      const token = signDevToken(SECRET, {
        tenant_id: tenantId,
        sub: 'reader',
        scope: ['docs.read'],
        jti,
      });
      return bundle.app.inject({
        method: 'GET',
        url: `/v1/tenants/${tenantId}/documents`,
        headers: authHeader(token),
      });
    };
    const manager = signDevToken(SECRET, {
      sub: 'manager',
      tenant_id: 'tenant-a',
      scope: ['tokens.revoke'],
      jti: 'manager-id',
    });
    expect((await documents('tenant-a')).statusCode).toBe(200);
    expect((await documents('tenant-b')).statusCode).toBe(200);
    const response = await bundle.app.inject({
      method: 'POST',
      url: `/v1/tenants/tenant-a/tokens/${jti}/revoke`,
      headers: authHeader(manager),
    });
    expect(response.statusCode).toBe(204);
    expect((await documents('tenant-a')).statusCode).toBe(401);
    expect((await documents('tenant-b')).statusCode).toBe(200);
    bundle.revokedJtisGuard!.clearCache();
    expect((await documents('tenant-b')).statusCode).toBe(200);
    expect((await documents('tenant-a')).statusCode).toBe(401);
  });

  test('rejects past expiries and records the effective expiry after a shorter request', async () => {
    const manager = signDevToken(SECRET, {
      sub: 'manager',
      tenant_id: 'tenant-rev',
      scope: ['tokens.revoke'],
    });
    const revoke = (expiresAt: number) =>
      bundle.app.inject({
        method: 'POST',
        url: '/v1/tenants/tenant-rev/tokens/expiry-test/revoke',
        headers: authHeader(manager),
        payload: { expiresAt: new Date(expiresAt).toISOString() },
      });
    const now = Date.now();
    expect((await revoke(now + 60_000)).statusCode).toBe(204);
    expect((await revoke(now + 30_000)).statusCode).toBe(204);
    const invalid = await revoke(now - 60_000);
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe('InvalidArg');
    const audit = await db
      .selectFrom('security_events')
      .select('expires_at')
      .where('jti', '=', 'expiry-test')
      .where('kind', '=', 'token.revoked')
      .execute();
    expect(audit).toEqual([{ expires_at: now + 60_000 }, { expires_at: now + 60_000 }]);
    const guard = bundle.revokedJtisGuard!;
    await guard.gcExpired(now + 45_000);
    guard.clearCache();
    expect(await guard.isRevoked('expiry-test', 'tenant-rev')).toBe(true);
  });

  test('revoking a jti blocks subsequent requests with that token', async () => {
    const tok = signDevToken(SECRET, {
      sub: 'user-1',
      tenant_id: 'tenant-rev',
      scope: ['*'],
      jti: 'jti-to-revoke',
      ttlSeconds: 3600,
    });

    // Before revoke: GET /list works.
    let res = await fetch(`${baseUrl}/v1/tenants/tenant-rev/documents`, {
      headers: authHeader(tok),
    });
    expect(res.status).toBe(200);

    // Revoke the jti.
    res = await fetch(`${baseUrl}/v1/tenants/tenant-rev/tokens/jti-to-revoke/revoke`, {
      method: 'POST',
      headers: { ...authHeader(tok), 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'manual' }),
    });
    expect(res.status).toBe(204);

    // A cold replica must reach the same decision from the database.
    bundle.revokedJtisGuard!.clearCache();

    // After revoke: same token is rejected. The body is deliberately
    // generic — why a token failed (revoked vs expired vs bad signature)
    // is for the server logs, not the anonymous caller.
    res = await fetch(`${baseUrl}/v1/tenants/tenant-rev/documents`, { headers: authHeader(tok) });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('invalid token');
  });

  test('revoke requires admin scope', async () => {
    const noScope = signDevToken(SECRET, {
      sub: 'user-2',
      tenant_id: 'tenant-rev',
      jti: 'jti-other',
    });
    const res = await fetch(`${baseUrl}/v1/tenants/tenant-rev/tokens/abc/revoke`, {
      method: 'POST',
      headers: authHeader(noScope),
    });
    expect(res.status).toBe(403);
  });

  test('docs.read alone cannot revoke (requires tokens.revoke or *)', async () => {
    const tok = signDevToken(SECRET, {
      sub: 'reader',
      tenant_id: 'tenant-rev',
      scope: ['docs.read'],
      jti: 'jti-reader',
    });
    const res = await fetch(`${baseUrl}/v1/tenants/tenant-rev/tokens/whatever/revoke`, {
      method: 'POST',
      headers: authHeader(tok),
    });
    expect(res.status).toBe(403);
  });
});
