import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  assertNativeInstalled,
  installedFromPacks,
  installFromPacks,
  workspaceDependencies,
} from '../dev-server.mjs';

describe('a matrix app installed from packs', () => {
  const manifest = {
    name: 'app',
    dependencies: { '@embedpdf/bundler-probe': 'workspace:*', rxjs: '^7.8.0' },
    devDependencies: { '@embedpdf/engine-runtime-wasm32': 'workspace:*', vite: '^6.0.0' },
    optionalDependencies: { '@embedpdf/engine-runtime-darwin-arm64': 'workspace:*' },
  };

  it('needs its workspace dependencies packed, and leaves the optional ones to npm', () => {
    assert.deepEqual(workspaceDependencies(manifest), [
      '@embedpdf/bundler-probe',
      '@embedpdf/engine-runtime-wasm32',
    ]);
  });

  it('names each workspace dependency by its pack, and gives every pack to the whole tree', () => {
    const packs = new Map([
      ['@embedpdf/bundler-probe', '/packs/probe.tgz'],
      ['@embedpdf/engine-runtime-wasm32', '/packs/wasm32.tgz'],
      // Reached through the probe, not named by the app.
      ['@embedpdf/engine', '/packs/engine.tgz'],
    ]);
    const installed = installedFromPacks(manifest, packs);

    assert.deepEqual(installed.dependencies, {
      '@embedpdf/bundler-probe': 'file:/packs/probe.tgz',
      rxjs: '^7.8.0',
    });
    assert.deepEqual(installed.devDependencies, {
      '@embedpdf/engine-runtime-wasm32': 'file:/packs/wasm32.tgz',
      vite: '^6.0.0',
    });
    assert.deepEqual(installed.overrides, {
      '@embedpdf/bundler-probe': 'file:/packs/probe.tgz',
      '@embedpdf/engine-runtime-wasm32': 'file:/packs/wasm32.tgz',
      '@embedpdf/engine': 'file:/packs/engine.tgz',
    });
    // The workspace's own file is not what was changed.
    assert.equal(manifest.dependencies['@embedpdf/bundler-probe'], 'workspace:*');
  });
});

describe('an installed copy of a matrix app', () => {
  const native = '@embedpdf/engine-runtime-linux-x64';
  let root;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dev-server-test-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  /** Writes the package `name` into `dir`'s `node_modules`, and returns its folder. */
  const install = (dir, name) => {
    const folder = join(dir, 'node_modules', name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'package.json'), JSON.stringify({ name, main: 'index.js' }));
    writeFileSync(join(folder, 'index.js'), '');
    return folder;
  };

  it('has the native package, wherever npm put it', () => {
    const hoisted = join(root, 'hoisted');
    for (const name of ['bundler-probe', 'engine', 'engine-runtime'])
      install(hoisted, `@embedpdf/${name}`);
    install(hoisted, native);
    assertNativeInstalled(hoisted, native);

    const nested = join(root, 'nested');
    const runtime = ['bundler-probe', 'engine', 'engine-runtime'].reduce(
      (dir, name) => install(dir, `@embedpdf/${name}`),
      nested,
    );
    assert.throws(() => assertNativeInstalled(nested, native), {
      message: `npm did not install ${native}`,
    });
    install(runtime, native);
    assertNativeInstalled(nested, native);
  });

  it('leaves no folder behind when the install fails', () => {
    const app = join(root, 'app');
    mkdirSync(app);
    writeFileSync(
      join(app, 'package.json'),
      JSON.stringify({ dependencies: { '@embedpdf/bundler-probe': 'workspace:*' } }),
    );
    const temporary = join(root, 'tmp');
    mkdirSync(temporary);
    const packer = {
      pack: () => {
        // The copy is there by now.
        assert.equal(readdirSync(temporary).length, 1);
        throw new Error('no pack');
      },
    };

    const { TMPDIR } = process.env;
    process.env.TMPDIR = temporary;
    try {
      assert.throws(() => installFromPacks(app, packer), { message: 'no pack' });
    } finally {
      if (TMPDIR === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = TMPDIR;
    }
    assert.deepEqual(readdirSync(temporary), []);
  });
});
