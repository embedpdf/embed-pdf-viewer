import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  runSigningFlowConformance,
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
runSigningFlowConformance(runner, {
  label: 'engine-local (inline transport, wasm runtime)',
  makeEngine: () => createLocalEngine({ runtime: { prefer: 'wasm' } }),
  open: (engine, scope, identity, bytes) =>
    engine.open(
      { kind: 'bytes', id: `signing-flow-${opened++}`, bytes: bytes.slice() },
      { scope: [...scope], identity },
    ),
});
