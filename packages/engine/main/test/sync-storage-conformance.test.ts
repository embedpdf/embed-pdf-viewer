import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  runSyncStorageConformance,
  type ConformanceTestRunner,
} from '@embedpdf/engine-core/conformance';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { fileSyncStorage } from './helpers/fileSyncStorage';

const dirs: string[] = [];
afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

runSyncStorageConformance(
  {
    describe,
    test,
    expect: expect as unknown as ConformanceTestRunner['expect'],
    beforeAll,
    afterAll,
  },
  {
    label: 'Node file',
    async makeStorage() {
      const dir = await mkdtemp(join(tmpdir(), 'embedpdf-store-'));
      dirs.push(dir);
      return fileSyncStorage(dir);
    },
  },
);
