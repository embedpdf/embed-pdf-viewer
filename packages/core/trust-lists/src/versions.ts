/** Which version of each list a check is answered from. */
import type { HeldList } from './port';

/**
 * The version of each list a check is answered from, kept for as long as the check lives: every
 * request of one check gets the version its first request got, also when a refresh lands in
 * between. The next check loads the newer one.
 */
export function versionsByCheck(): (
  check: object,
  list: string,
  load: () => Promise<HeldList>,
) => Promise<HeldList> {
  const versions = new WeakMap<object, Map<string, Promise<HeldList>>>();
  return (check, list, load) => {
    let held = versions.get(check);
    if (!held) {
      held = new Map();
      versions.set(check, held);
    }
    let version = held.get(list);
    if (!version) {
      version = load();
      held.set(list, version);
    }
    return version;
  };
}
