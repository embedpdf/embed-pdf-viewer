/**
 * The user's stamp libraries live in the browser (IndexedDB): restored once
 * per workspace, written on every change, for as long as the viewer lives —
 * a signature made while the stamps sidebar is closed is persisted exactly
 * like a stamp imported while it is open. The app's own libraries
 * (`plugins.stamp.libraries`) come in right after the stored ones. Neither
 * they nor the built-in library are ever stored: they come from the app again
 * next time, the built-in one in the locale of that moment, brought in lazily
 * by the panels that need it (`ensureDefaultLibrary`).
 *
 * A browser can refuse a page its storage: a page in a sandboxed frame, or a
 * person who blocks it. The other libraries come in all the same, and the
 * user's last as long as the page.
 *
 * Mounted once in the Shell, workspace-scoped (the stamp plugin is).
 */
import { useEffect } from 'react';
import {
  indexedDbByteStore,
  persistStampLibraries,
  restoreStampLibraries,
  useStamp,
  type ByteStore,
  type StampCapability,
} from '@embedpdf/react/stamp';
import { useStampSettings } from '../config-context';
import { ensureAppLibraries } from '../config/app-stamps';
import { DEFAULT_LIBRARY_ID } from '../config/default-stamps';

const store =
  typeof indexedDB === 'undefined'
    ? null
    : indexedDbByteStore('embedpdf-stamps', { storeName: 'libraries' });

const reads = new WeakMap<StampCapability, Promise<boolean>>();
/** The workspaces whose refused store was reported, so a retry doesn't say it again. */
const reported = new WeakSet<StampCapability>();

/**
 * Bring the stored libraries back — once per workspace, whoever asks first.
 * Never rejects, since what comes in after them doesn't depend on them.
 * Resolves to whether the store could be read; a read that failed is tried
 * again by the next call.
 */
export const restoreStampLibrariesOnce = (stamp: StampCapability): Promise<boolean> => {
  if (!store) return Promise.resolve(false);
  let read = reads.get(stamp);
  if (!read) {
    read = restoreStampLibraries(stamp, store).then(
      () => true,
      (error: unknown) => {
        reads.delete(stamp);
        if (!reported.has(stamp)) {
          reported.add(stamp);
          console.warn(
            '[embedpdf] the browser did not give access to its stored stamp libraries. While it ' +
              'does not, the ones made on this page last until it closes:',
            error,
          );
        }
        return false;
      },
    );
    reads.set(stamp, read);
  }
  return read;
};

/**
 * `store`, written only once it was read. A library that is stored but was not
 * brought back is missing here, and one made now can have its id ("My stamps"
 * always has the same), so a write would replace the stored one. Reading first
 * brings the stored one in, under an id of its own when its own is taken.
 */
const onceRead = (store: ByteStore, stamp: StampCapability): ByteStore => ({
  list: () => store.list(),
  put: async (id, bytes) => {
    if (await restoreStampLibrariesOnce(stamp)) await store.put(id, bytes);
  },
  delete: async (id) => {
    if (await restoreStampLibrariesOnce(stamp)) await store.delete(id);
  },
});

export function StampLibraryStore() {
  const stamp = useStamp();
  const { libraries } = useStampSettings();
  useEffect(() => {
    restoreStampLibrariesOnce(stamp)
      .then(() => ensureAppLibraries(stamp, libraries ?? []))
      .catch((error: unknown) => console.error('[embedpdf] stamp libraries failed:', error));
    const except = [DEFAULT_LIBRARY_ID, ...(libraries ?? []).map((library) => library.id)];
    return store ? persistStampLibraries(stamp, onceRead(store, stamp), { except }) : undefined;
    // `libraries` is read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);
  return null;
}
