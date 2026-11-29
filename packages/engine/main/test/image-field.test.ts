import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  IMAGE_FIELD_PDF,
  runImageFieldConformance,
  type ConformanceTestRunner,
} from '@embedpdf/engine-core/conformance';
import { createLocalEngine } from '../src/index';

const runner: ConformanceTestRunner = {
  describe,
  test,
  beforeAll,
  afterAll,
  expect: expect as unknown as ConformanceTestRunner['expect'],
};

let opened = 0;
runImageFieldConformance(runner, {
  label: 'engine-local (inline transport, wasm runtime)',
  makeEngine: () => createLocalEngine({ runtime: { prefer: 'wasm' } }),
  open: (engine, scope, identity, bytes = IMAGE_FIELD_PDF) =>
    engine.open(
      { kind: 'bytes', id: `image-field-${opened++}`, bytes: bytes.slice() },
      { scope: [...scope], identity },
    ),
});
