import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolvePaths, siteRequire } from './compile.mjs';

it('resolves the EU trust list import in viewer examples without a package build', () => {
  const ts = siteRequire('typescript');
  const entry = new URL('../../../packages/core/trust-lists/src/eu.ts', import.meta.url);
  const { resolvedModule } = ts.resolveModuleName(
    '@embedpdf/core-trust-lists/eu',
    '/examples/signatures.ts',
    { moduleResolution: ts.ModuleResolutionKind.Bundler, paths: resolvePaths() },
    ts.sys,
  );
  assert.equal(resolvedModule?.resolvedFileName, fileURLToPath(entry));
});

// A valid signature can still break on save. Check the displayed label in the examples
// themselves, including the templates that the TypeScript snippet check can't execute.
it('signature examples check for a save warning before displaying shownSummary', () => {
  const root = new URL('../', import.meta.url);
  const warningFirst =
    /invalidationPredicted\s*\?\s*['"]Invalid on save['"]\s*:\s*\(?[\w?.]+shownSummary/;
  const check = (file) =>
    assert.match(readFileSync(new URL(file, root), 'utf8'), warningFirst, file);
  check('headless/forms/signatures.mdx');
  for (const [example, component] of [
    ['snippets/forms/signature-list', null],
    ['samples/signature/basic', 'SignBar'],
    ['samples/signature/break-warning', 'WarningBar'],
    ['samples/form/signing-flow', 'Guide'],
  ]) {
    check(`${example}.angular.ts`);
    check(`${example}.react.tsx`);
    for (const framework of ['svelte', 'vue']) {
      const path = component ? `/${component}` : '';
      check(`${example}.${framework}${path}.${framework}`);
    }
  }
});
