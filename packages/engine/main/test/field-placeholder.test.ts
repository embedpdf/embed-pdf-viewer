import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  FIELD_PLACEHOLDER_PDF,
  runFieldPlaceholderConformance,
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
runFieldPlaceholderConformance(runner, {
  label: 'engine-local (inline transport, wasm runtime)',
  makeEngine: () => createLocalEngine({ runtime: { prefer: 'wasm' } }),
  open: (engine, scope, identity, bytes = FIELD_PLACEHOLDER_PDF) =>
    engine.open(
      { kind: 'bytes', id: `field-placeholder-${opened++}`, bytes: bytes.slice() },
      { scope: [...scope], identity },
    ),
});
