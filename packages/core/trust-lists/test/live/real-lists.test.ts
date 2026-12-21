/**
 * The real lists, read with this package and with the reference. Skipped unless asked for:
 *
 * - `TRUST_LISTS_LIVE=1` fetches every list from its publisher, as the daily job does;
 * - `TRUST_LISTS_DIR=<dir>` reads copies kept in a folder (`lotl.xml`, `tl-DE.xml`,
 *   `pivot-378.xml`), which are never committed: no national list's terms allow it.
 *
 * It fails the day a list stops verifying, with our check or with the reference, and the day
 * the list of lists names an Official Journal notice this release doesn't know: the sign that
 * the Commission has published new certificates, and the package needs a release that pins
 * them.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

import { readEuTrustedLists } from '../../src/eu';
import { OLDER_JOURNALS, PINNED_JOURNAL } from '../../src/eu/publishers';
import { publisherFetch } from '../../src/server';
import { RelayRefusal } from '../../src/server/fetch-public';
import { referenceVerifies } from '../helpers/reference';

const live = process.env.TRUST_LISTS_LIVE === '1';
const folder = process.env.TRUST_LISTS_DIR;

/** Gets a list by its name from the folder of copies. */
const fromFolder = (dir: string) => async (list: string) => {
  const name =
    list === 'eu/list-of-lists'
      ? 'lotl'
      : list.replace(/^eu\//, list.startsWith('eu/pivot-') ? '' : 'tl-');
  return new Uint8Array(await readFile(path.join(dir, `${name}.xml`)));
};

describe.skipIf(!live && !folder)('the real lists', () => {
  test(
    'every one verifies with our check and with the reference, and no notice is new',
    async () => {
      const fetched = new Map<string, Uint8Array>();
      const source = live ? publisherFetch() : fromFolder(folder!);
      const fetch = async (list: string) => {
        const bytes = await source(list).catch((error: unknown) => {
          // Retry a dropped connection once. A publisher's refusal is final.
          if (live && error instanceof RelayRefusal && error.reason === 'no-answer')
            return source(list);
          throw error;
        });
        fetched.set(list, bytes);
        return bytes;
      };
      const snapshot = await readEuTrustedLists({ fetch });

      // One unreachable publisher must not prevent independent checks of the other lists.
      const listOfLists = snapshot.lists.find((list) => list.list === 'eu/list-of-lists');
      if (!listOfLists) throw new Error(JSON.stringify(snapshot.failed));
      const named = listOfLists.pointers.filter((pointer) => pointer.list !== 'eu/list-of-lists');
      expect.soft(snapshot.failed).toEqual([]);
      expect
        .soft([...snapshot.lists, ...snapshot.failed].map((list) => list.list).sort())
        .toEqual(['eu/list-of-lists', ...named.map((pointer) => pointer.list)].sort());

      const reference: Record<string, boolean> = {};
      for (const [list, bytes] of fetched) reference[list] = await referenceVerifies(bytes);
      expect
        .soft(reference)
        .toEqual(Object.fromEntries([...fetched.keys()].map((list) => [list, true])));

      const notices = listOfLists.schemeInformationUris.filter((uri) =>
        /^https?:\/\/eur-lex\.europa\.eu\//.test(uri),
      );
      expect(
        notices.filter((uri) => uri !== PINNED_JOURNAL && !OLDER_JOURNALS.includes(uri)),
      ).toEqual([]);
      expect(notices).toContain(PINNED_JOURNAL);
    },
    10 * 60 * 1000,
  );
});
