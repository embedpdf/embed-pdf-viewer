import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { signDevToken } from '@cloudpdf/server';
import {
  runFormRepeatConformance,
  type ConformanceTestRunner,
} from '@embedpdf/engine-core/conformance';
import { cloudEngine } from '../src/index';
import {
  buildDbSeededFixture,
  seedDocument,
  teardownDbSeededFixture,
  type DbSeededFixture,
} from './_helpers/db-seeded-app';

/**
 * A field on more pages on the cloud engine, against `@cloudpdf/server` on the
 * native runtime: the same conformance suite as the local engine.
 */

const runner: ConformanceTestRunner = {
  describe,
  test,
  beforeAll,
  afterAll,
  expect: expect as unknown as ConformanceTestRunner['expect'],
};

const TENANT_ID = 'cloud-form-repeat-conformance-tenant';
let fx: DbSeededFixture | undefined;
let docs = 0;

beforeAll(async () => {
  fx = await buildDbSeededFixture({ secret: 'cloud-form-repeat-conformance-secret' });
});

afterAll(async () => {
  await teardownDbSeededFixture(fx);
});

function fixture(): DbSeededFixture {
  if (!fx) throw new Error('fixture not initialised');
  return fx;
}

runFormRepeatConformance(runner, {
  label: 'cloud engine (HTTP -> @cloudpdf/server, native runtime)',
  makeEngine: () => cloudEngine({ baseUrl: fixture().baseUrl }),
  open: async (engine, pdf) => {
    const docId = `form-repeat-${++docs}`;
    await seedDocument(fixture(), TENANT_ID, docId, pdf);
    // A token of its own, as each viewer has: the object-number budget is per token.
    return engine.open({
      kind: 'token',
      token: signDevToken(fixture().secret, {
        sub: 'cloud-test',
        tenant_id: TENANT_ID,
        doc_id: docId,
        scope: ['*'],
        jti: docId,
      }),
    });
  },
});
