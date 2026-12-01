import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  runFormRepeatConformance,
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

runFormRepeatConformance(runner, {
  label: 'engine-local (inline transport, wasm runtime)',
  makeEngine: () => createLocalEngine({ runtime: { prefer: 'wasm' } }),
  // Each test opens its own copy: the tests write to their documents.
  open: (engine, pdf) =>
    engine.open({ kind: 'bytes', id: `form-repeat-${++opened}`, bytes: pdf }, { scope: ['*'] }),
});
