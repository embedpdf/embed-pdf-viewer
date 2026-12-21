/**
 * What an app's bundle holds of this package, bundled the way an app's bundler splits it:
 *
 * - an app that names its own certificates holds none of it;
 * - an app that reads only the EU's lists holds nothing of the server entry;
 * - the XML reading and the list checks load on the first check, in a chunk of their own.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build, type Metafile } from 'esbuild';
import { describe, expect, test } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const own = (input: string) => input.includes('packages/core/trust-lists/');

async function bundle(code: string): Promise<{ metafile: Metafile; entry: string }> {
  const result = await build({
    // Plain JavaScript: an import of a name that isn't exported fails, as in an app.
    stdin: { contents: code, resolveDir: root, loader: 'js' },
    // Inputs are named from the repository's root, so each says which package it is from.
    absWorkingDir: resolve(root, '..', '..', '..'),
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    outdir: resolve(root, 'bundle-graph'),
    write: false,
    metafile: true,
    logLevel: 'silent',
  });
  const { outputs } = result.metafile;
  const entry = Object.keys(outputs).find((path) => outputs[path]!.entryPoint !== undefined)!;
  return { metafile: result.metafile, entry };
}

/** The modules a chunk holds, and the chunks it imports statically, transitively. */
function eagerInputs({ outputs }: Metafile, chunk: string): string[] {
  const inputs: string[] = [];
  const seen = new Set<string>();
  const visit = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    inputs.push(...Object.keys(outputs[path]!.inputs));
    for (const imported of outputs[path]!.imports) {
      if (imported.kind === 'import-statement' && !imported.external) visit(imported.path);
    }
  };
  visit(chunk);
  return inputs;
}

const allInputs = ({ outputs }: Metafile) =>
  Object.values(outputs).flatMap((output) => Object.keys(output.inputs));

describe("an app's bundle", () => {
  test('naming its own certificates holds nothing of this package', async () => {
    const { metafile } = await bundle(`
      import { trustedCertificates, validateChain } from '@embedpdf/core-signature';
      export const check = (cms, mine) =>
        validateChain(cms, trustedCertificates(mine));
    `);
    expect(allInputs(metafile).filter(own)).toEqual([]);
  }, 60_000);

  test('reading the EU’s lists holds nothing of the server entry', async () => {
    const { metafile } = await bundle(`
      import { indexedDbTrustListCache } from './src';
      import { euTrustedLists } from './src/eu';
      export const trust = euTrustedLists({
        fetch: async (list) => new Uint8Array(await (await fetch('/api/trust-list/' + list)).arrayBuffer()),
      });
      export { indexedDbTrustListCache };
    `);
    const inputs = allInputs(metafile);
    expect(inputs.filter(own).length).toBeGreaterThan(0);
    expect(inputs.filter((input) => own(input) && /src\/server/.test(input))).toEqual([]);
    expect(inputs.filter((input) => /packages\/core\/signature\/src\/server/.test(input))).toEqual(
      [],
    );
  }, 60_000);

  test('loads the XML reading and the checks of a list on the first check, not with the page', async () => {
    const { metafile, entry } = await bundle(`
      import { euTrustedLists } from './src/eu';
      export const trust = euTrustedLists({ fetch: async () => new Uint8Array() });
    `);
    const eager = eagerInputs(metafile, entry).filter(own);
    const lazy = allInputs(metafile).filter((input) => own(input) && !eager.includes(input));
    const late = /src\/(xml\/|eu\/(check|read-list|client)\.ts)/;
    expect(eager.filter((input) => late.test(input))).toEqual([]);
    expect(lazy.filter((input) => late.test(input)).length).toBeGreaterThanOrEqual(5);
  }, 60_000);
});
