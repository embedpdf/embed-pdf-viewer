/**
 * Checking the European Union's lists as its procedure says (ETSI TS 119 615, clause 4.1): the
 * list of lists against the certificates the Official Journal printed, following the pivot files
 * when the Commission has moved to a newer set since, and each national list against the
 * certificates the list of lists gives for it.
 */
import { fromBase64, sha256Of } from '../bytes';
import { LIST_OF_LISTS, pivotList } from '../names';
import type { TrustListRecord } from '../snapshot';
import { parseXml, childrenNamed, textOf } from '../xml/parse';
import { ListRefused } from '../xml/signature';
import { PINNED_JOURNAL, PINNED_PUBLISHERS } from './publishers';
import { LIST_OF_LISTS_TYPE, readList, TSL } from './read-list';

/** The most pivot files followed from the pinned set to the newest. */
export const MAX_PIVOTS = 16;

/** The address of a pivot file, and its number. */
const PIVOT = /\/eu-lotl-pivot-([1-9]\d{0,8})\.xml$/;

/** Gets a list's bytes by its name. */
export type ListFetch = (list: string) => Promise<Uint8Array>;

/**
 * Check `bytes` as the list of lists: signed by a pinned certificate or one of `publishers`, or
 * through the pivot files the list names before the pinned notice, and by a certificate it names
 * for itself. `fetch` gets a pivot file by its name. Rejects with {@link ListRefused}.
 */
export async function checkListOfLists(
  bytes: Uint8Array,
  options: { publishers: readonly Uint8Array[]; fetch: ListFetch; refreshedAt: string },
): Promise<TrustListRecord> {
  const pinned = [...PINNED_PUBLISHERS.map(fromBase64), ...options.publishers];
  const expected = (list: string, signers: readonly Uint8Array[]) => ({
    list,
    type: LIST_OF_LISTS_TYPE,
    territory: 'EU',
    signers,
  });
  // A list signed by a set newer than the pinned one names the pivot files that lead there
  // before the pinned notice, and is checked only through them (ETSI TS 119 615, PRO-4.1.4-11):
  // each is signed by the set the one before it names, and names its signer in its own set.
  // Which files they are is read before the list is checked: each is checked itself before it
  // counts.
  const pivots = newerPivots(bytes);
  if (pivots.length > MAX_PIVOTS) {
    throw new ListRefused(
      'not-understood',
      `the list names ${pivots.length} newer sets of publishers`,
    );
  }
  let signers: readonly Uint8Array[] = pinned;
  for (const sequence of pivots) {
    const list = pivotList(sequence);
    let pivotBytes: Uint8Array;
    try {
      pivotBytes = await options.fetch(list);
    } catch (error) {
      throw new ListRefused(
        'not-authentic',
        `the list is signed by a newer set of publishers, and ${list} that leads to it can't be fetched: ${(error as Error).message}`,
      );
    }
    const pivot = await readList(pivotBytes, expected(list, signers), options.refreshedAt);
    if (pivot.sequence !== sequence) {
      throw new ListRefused('not-authentic', `${list} says it is number ${pivot.sequence}`);
    }
    signers = (await ownSet(pivot, list)).map(fromBase64);
  }
  const record = await readList(bytes, expected(LIST_OF_LISTS, signers), options.refreshedAt);
  await ownSet(record, 'the list of lists');
  return record;
}

/**
 * The certificates a list of lists names for itself (base64), which must hold the one that
 * signed it (PRO-4.1.4-10 for the list of lists, PRO-4.1.4-11 g for a pivot file).
 */
async function ownSet(record: TrustListRecord, what: string): Promise<readonly string[]> {
  const own = record.pointers.find((pointer) => pointer.list === LIST_OF_LISTS);
  if (!own || own.signers.length === 0) {
    throw new ListRefused('not-understood', `${what} names no publishers for the list of lists`);
  }
  const digests = await Promise.all(own.signers.map((signer) => sha256Of(fromBase64(signer))));
  if (!digests.includes(record.publisher.sha256)) {
    throw new ListRefused(
      'not-authentic',
      `the certificate that signed ${what} is not among the publishers it names for itself`,
    );
  }
  return own.signers;
}

/**
 * The numbers of the pivot files a list of lists names before the pinned notice, oldest first.
 * The list gives its scheme's addresses newest first, so these are the sets newer than the one
 * the package pins. None when the pinned notice isn't named at all.
 */
export function newerPivots(bytes: Uint8Array): number[] {
  const uris = schemeInformationUris(bytes);
  const pinned = uris.indexOf(PINNED_JOURNAL);
  if (pinned < 0) return [];
  const pivots: number[] = [];
  for (const uri of uris.slice(0, pinned)) {
    const match = PIVOT.exec(uri);
    if (match) pivots.unshift(Number(match[1]));
  }
  return pivots;
}

/** The scheme's addresses a list of lists names, read without checking it. */
function schemeInformationUris(bytes: Uint8Array): string[] {
  try {
    const root = parseXml(bytes, { commentsAroundRoot: true }).root;
    const information = childrenNamed(root, TSL, 'SchemeInformation')[0];
    const holder = information && childrenNamed(information, TSL, 'SchemeInformationURI')[0];
    if (!holder) return [];
    return childrenNamed(holder, TSL, 'URI').map((uri) => (textOf(uri) ?? '').trim());
  } catch {
    return [];
  }
}

/** The address of pivot file `sequence` in a list of lists' scheme addresses, or null. */
export function pivotAddress(uris: readonly string[], sequence: number): string | null {
  return uris.find((uri) => PIVOT.exec(uri)?.[1] === String(sequence)) ?? null;
}

/**
 * Check `bytes` as `territory`'s list, signed by one of the certificates `listOfLists` gives
 * for it. Rejects with {@link ListRefused}; a territory the list of lists doesn't name is
 * refused as `not-authentic`.
 */
export async function checkNationalList(
  bytes: Uint8Array,
  listOfLists: Pick<TrustListRecord, 'pointers'>,
  territory: string,
  refreshedAt: string,
): Promise<TrustListRecord> {
  const pointer = listOfLists.pointers.find(
    (candidate) => candidate.territory === territory && candidate.list !== LIST_OF_LISTS,
  );
  if (!pointer) {
    throw new ListRefused('not-authentic', `the list of lists names no list for ${territory}`);
  }
  return readList(
    bytes,
    { list: pointer.list, type: pointer.type, territory, signers: pointer.signers.map(fromBase64) },
    refreshedAt,
  );
}
