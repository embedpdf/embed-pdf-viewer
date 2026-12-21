/**
 * What an app's bundle holds of this package, bundled the way an app's bundler splits it:
 *
 * - an app that names its own certificates holds none of it;
 * - an app that reads only the EU's lists holds nothing of the server entry, nor of Adobe's;
 * - the XML reading and the list checks load on the first check, in a chunk of their own, and
 *   so does the code that reads Adobe's files.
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
  // The app's own chunk: a chunk an import() splits off has an entry point too.
  const entry = Object.keys(outputs).find((path) => outputs[path]!.entryPoint === '<stdin>')!;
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

  test('reading the EU’s lists holds nothing of Adobe’s', async () => {
    const { metafile } = await bundle(`
      import { euTrustedLists } from './src/eu';
      export const trust = euTrustedLists({ fetch: async () => new Uint8Array() });
    `);
    expect(allInputs(metafile).filter((input) => own(input) && /src\/adobe/.test(input))).toEqual(
      [],
    );
  }, 60_000);

  test('answering from the EU’s lists in snapshots loads nothing of Adobe’s', async () => {
    const { metafile, entry } = await bundle(`
      import { trustList } from './src';
      export const trust = trustList(async (list) => (await fetch('/trust/' + list)).json());
    `);
    const eager = eagerInputs(metafile, entry).filter(own);
    expect(eager.length).toBeGreaterThan(0);
    expect(eager.filter((input) => /src\/adobe/.test(input))).toEqual([]);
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

  test('loads the code that reads Adobe’s files on the first check, not with the page', async () => {
    const { metafile, entry } = await bundle(`
      import { adobeTrustLists } from './src/adobe';
      export const trust = adobeTrustLists({
        fetch: async () => new Uint8Array(),
        engine: () => import('@embedpdf/engine').then((module) => module.createLocalEngine()),
      });
    `);
    const eager = eagerInputs(metafile, entry);
    const late = /trust-lists\/src\/(xml\/|adobe\/(check|identities|client|publishers)\.ts)/;
    expect(eager.filter((input) => late.test(input))).toEqual([]);
    // The engine and its WebAssembly: what the signature package itself uses of the engine's
    // types and helpers is the app's already.
    expect(eager.filter((input) => /packages\/engine\/(main|runtime)\//.test(input))).toEqual([]);
    const lazy = allInputs(metafile).filter((input) => !eager.includes(input));
    expect(lazy.filter((input) => late.test(input)).length).toBeGreaterThanOrEqual(5);
  }, 120_000);
});
