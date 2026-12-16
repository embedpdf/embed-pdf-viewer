import { sql, type Kysely } from 'kysely';
import { expect } from 'vitest';

import {
  migrate,
  migrateDown,
  RevokedJtisGuard,
  type DbSchema,
  type MigrationSource,
} from '../../src/index';

export async function checkTenantRevocationsMigration(
  db: Kysely<DbSchema>,
  migrations: ReadonlyArray<MigrationSource>,
): Promise<void> {
  const source = {
    kind: 'inline' as const,
    migrations: migrations.filter((row) => row.version <= '055'),
  };
  await migrate(db, {
    source: { kind: 'inline', migrations: migrations.filter((row) => row.version < '055') },
  });
  const expiresAt = Date.now() + 120_000;
  await sql`
    INSERT INTO revoked_jtis (jti, tenant_id, revoked_at, expires_at) VALUES
      ('shared', 'one', 1, 2), ('single', 'one', 1, ${expiresAt}), ('system', NULL, 1, ${expiresAt})
  `.execute(db);
  await sql`
    INSERT INTO security_events (tenant_id, kind, jti, scope_json, actor, via, expires_at, created_at) VALUES
      ('one', 'token.revoked', 'shared', '[]', 'admin', 'tenant-jwt', ${expiresAt}, 1),
      ('two', 'token.revoked', 'shared', '[]', 'admin', 'tenant-jwt', ${expiresAt - 1000}, 2),
      ('three', 'token.issued', 'shared', '[]', 'admin', 'tenant-jwt', ${expiresAt}, 3)
  `.execute(db);

  await migrate(db, { source });
  const guard = new RevokedJtisGuard({ db });
  expect(await guard.gcExpired()).toBe(0);
  expect(await guard.isRevoked('shared', 'one')).toBe(true);
  expect(await guard.isRevoked('shared', 'two')).toBe(true);
  expect(await guard.isRevoked('shared', 'three')).toBe(false);
  expect(await guard.isRevoked('single', 'one')).toBe(true);
  expect(await guard.isRevoked('single', 'two')).toBe(false);
  expect(await guard.isRevoked('system', 'one')).toBe(true);
  expect(await guard.isRevoked('system', 'two')).toBe(true);
  await expect(guard.revoke({ tenantId: '', jti: 'system', expiresAt })).rejects.toThrow(
    /tenantId/,
  );

  await migrateDown(db, { source, steps: 1 });
  expect(
    await db
      .selectFrom('revoked_jtis')
      .select(['jti', 'tenant_id', 'expires_at'])
      .orderBy('jti')
      .execute(),
  ).toEqual([
    { jti: 'shared', tenant_id: null, expires_at: expiresAt },
    { jti: 'single', tenant_id: 'one', expires_at: expiresAt },
    { jti: 'system', tenant_id: null, expires_at: expiresAt },
  ]);
}
