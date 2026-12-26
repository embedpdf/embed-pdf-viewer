/**
 * The engine's native package for the platform the matrix runs on.
 *
 * A bundler that builds for a server follows the engine's Node entry to this package and its
 * `.node` file, which most bundlers can't bundle. A row with `"native": true` in its
 * `matrix.json` entry tests that. Without the file there is nothing to follow, and the row
 * would pass whatever the engine does.
 */
import { createRequire } from 'node:module';
import { packageNameForTarget, resolveRuntimeTarget } from '@embedpdf/engine-runtime';

// Resolves from the engine's runtime, which is the package that depends on the native ones.
const runtimeRequire = createRequire(import.meta.resolve('@embedpdf/engine-runtime'));

/** Its name. Throws when the platform has none, or when its files are not in the workspace. */
export function nativePackage() {
  const target = resolveRuntimeTarget();
  if (!target) throw new Error('the engine has no native package for this platform');
  const name = packageNameForTarget(target);
  try {
    runtimeRequire.resolve(name);
  } catch {
    throw new Error(
      `${name} has no files here. Fetch them first: ` +
        `pnpm --filter @embedpdf/engine-runtime fetch:payload ${target}`,
    );
  }
  return name;
}
