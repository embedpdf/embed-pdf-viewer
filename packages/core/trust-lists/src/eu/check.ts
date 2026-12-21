/**
 * Checking the European Union's lists as its procedure says (ETSI TS 119 615, clause 4.1): the
 * list of lists against the certificates the Official Journal printed, following the pivot files
 * when the Commission has moved to a newer set since, and each national list against the
 * certificates the list of lists gives for it.
 */
import { fromBase64, sha256Of } from '../bytes';
import { validityProblem } from '../certificates';
import { LIST_OF_LISTS, pivotList, territoryPointers } from '../names';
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
 * Where the publishers of the list of lists start, and who they are: the pinned notice and its
 * certificates, until a list of lists that checked has led past it to a newer set. A set is
 * only ever replaced by a newer one.
 */
export interface PublisherSet {
  /** The scheme address the set starts at: a notice in the Official Journal, or a pivot file. */
  uri: string;
  /** The certificates allowed to sign the list of lists from there (DER). */
  signers: readonly Uint8Array[];
}

/** The set the package pins, with the certificates an app adds. */
export function pinnedPublisherSet(publishers: readonly Uint8Array[]): PublisherSet {
  return { uri: PINNED_JOURNAL, signers: [...PINNED_PUBLISHERS.map(fromBase64), ...publishers] };
}

/**
 * Check `bytes` as the list of lists: signed by a pinned certificate or one of `publishers`, or
 * through the pivot files the list names before the pinned notice, and by a certificate it names
 * for itself. `fetch` gets a pivot file by its name. Rejects with {@link ListRefused}.
 */
export async function checkListOfLists(
  bytes: Uint8Array,
  options: { publishers: readonly Uint8Array[]; fetch: ListFetch; refreshedAt: string },
): Promise<TrustListRecord> {
  const { record } = await authenticateListOfLists(bytes, {
    set: pinnedPublisherSet(options.publishers),
    fetch: options.fetch,
    refreshedAt: options.refreshedAt,
  });
  return record;
}

/**
 * Check `bytes` as the list of lists from `set` (ETSI TS 119 615, clause 4.1.4), and give the
 * set it leads to: the newest notice or pivot file it names before `set`'s own address, with the
 * certificates that pivot file names, or `set` itself. A list that doesn't name `set`'s address
 * goes back to an older set, and is refused (PRO-4.1.4-03); one that names pivot files before it
 * is checked only through them (PRO-4.1.4-11): each is signed by the set the one before it
 * names, and names its signer in its own set. Which files they are is read before the list is
 * checked: each is checked itself before it counts.
 */
export async function authenticateListOfLists(
  bytes: Uint8Array,
  options: { set: PublisherSet; fetch: ListFetch; refreshedAt: string },
): Promise<{ record: TrustListRecord; set: PublisherSet }> {
  const expected = (list: string, signers: readonly Uint8Array[]) => ({
    list,
    type: LIST_OF_LISTS_TYPE,
    territory: 'EU',
    signers,
  });
  const uris = schemeInformationUris(bytes);
  if (uris === null) {
    // Not a list at all: reading it says why.
    await readList(bytes, expected(LIST_OF_LISTS, options.set.signers), options.refreshedAt);
    throw new ListRefused('not-understood', 'the document is not a trusted list');
  }
  const start = uris.indexOf(options.set.uri);
  if (start < 0) {
    throw new ListRefused(
      'not-authentic',
      `the list of lists doesn't name ${options.set.uri}, where its publishers start`,
    );
  }
  const pivots = pivotsBefore(uris, start);
  if (pivots.length > MAX_PIVOTS) {
    throw new ListRefused(
      'not-understood',
      `the list names ${pivots.length} newer sets of publishers`,
    );
  }
  let signers: readonly Uint8Array[] = options.set.signers;
  const pivotSets = new Map<number, readonly Uint8Array[]>();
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
    pivotSets.set(sequence, signers);
  }
  const record = await readList(bytes, expected(LIST_OF_LISTS, signers), options.refreshedAt);
  await ownSet(record, 'the list of lists');
  signedByValid(record, 'the list of lists');
  return { record, set: setAfter(uris, start, options.set, pivotSets) };
}

/**
 * The set a checked list of lists leads to (PRO-4.1.4-17): at the newest pivot file it names
 * before `start`, with that file's certificates; at a newer notice, with the certificates of the
 * pivot file after it, or the same ones when none comes before `start`; else the same set.
 */
function setAfter(
  uris: readonly string[],
  start: number,
  set: PublisherSet,
  pivotSets: ReadonlyMap<number, readonly Uint8Array[]>,
): PublisherSet {
  const pivotOf = (uri: string) => {
    const match = PIVOT.exec(uri);
    return match ? pivotSets.get(Number(match[1])) : undefined;
  };
  for (let i = 0; i < start; i++) {
    const uri = uris[i]!;
    const signers = pivotOf(uri);
    if (signers) return { uri, signers };
    if (isNotice(uri)) {
      const following = uris.slice(i + 1, start).find((candidate) => pivotOf(candidate));
      return { uri, signers: following ? pivotOf(following)! : set.signers };
    }
  }
  return set;
}

/** A notice's address, as the procedure tells it from a file's: https, with a path not ending in .xml. */
function isNotice(uri: string): boolean {
  if (!URL.canParse(uri)) return false;
  const url = new URL(uri);
  return url.protocol === 'https:' && url.pathname.length > 1 && !url.pathname.endsWith('.xml');
}

/**
 * Refuses a list in use, the list of lists or a country's, whose signer isn't valid now. A pivot
 * file isn't one: it only names a set, so a set's signer that has expired since still leads to
 * the next. This is stricter than ETSI TS 119 615, which checks a list's signature without the
 * certificate's validity.
 */
function signedByValid(record: TrustListRecord, what: string): void {
  const problem = validityProblem(record.publisher);
  if (problem)
    throw new ListRefused('not-authentic', `the certificate that signed ${what} ${problem}`);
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
  const uris = schemeInformationUris(bytes) ?? [];
  const pinned = uris.indexOf(PINNED_JOURNAL);
  return pinned < 0 ? [] : pivotsBefore(uris, pinned);
}

/** The numbers of the pivot files among the first `end` of `uris`, oldest first. */
function pivotsBefore(uris: readonly string[], end: number): number[] {
  const pivots: number[] = [];
  for (const uri of uris.slice(0, end)) {
    const match = PIVOT.exec(uri);
    if (match) pivots.unshift(Number(match[1]));
  }
  return pivots;
}

/**
 * The scheme's addresses a list of lists names, read without checking it. Null for a document
 * that can't be read as a trusted list.
 */
function schemeInformationUris(bytes: Uint8Array): string[] | null {
  try {
    const root = parseXml(bytes, { commentsAroundRoot: true }).root;
    if (root.namespace !== TSL || root.localName !== 'TrustServiceStatusList') return null;
    const information = childrenNamed(root, TSL, 'SchemeInformation')[0];
    const holder = information && childrenNamed(information, TSL, 'SchemeInformationURI')[0];
    if (!holder) return [];
    return childrenNamed(holder, TSL, 'URI').map((uri) => (textOf(uri) ?? '').trim());
  } catch {
    return null;
  }
}

/** The address of pivot file `sequence` in a list of lists' scheme addresses, or null. */
export function pivotAddress(uris: readonly string[], sequence: number): string | null {
  return uris.find((uri) => PIVOT.exec(uri)?.[1] === String(sequence)) ?? null;
}

/**
 * Check `bytes` as `territory`'s list, signed by one of the certificates `listOfLists` gives
 * for it. Rejects with {@link ListRefused}; a territory the list of lists doesn't name is
 * refused as `not-authentic`, and one it names twice as `not-understood`.
 */
export async function checkNationalList(
  bytes: Uint8Array,
  listOfLists: Pick<TrustListRecord, 'pointers'>,
  territory: string,
  refreshedAt: string,
): Promise<TrustListRecord> {
  const [pointer, ...more] = territoryPointers(listOfLists, territory);
  if (!pointer) {
    throw new ListRefused('not-authentic', `the list of lists names no list for ${territory}`);
  }
  if (more.length > 0) {
    throw new ListRefused('not-understood', `the list of lists names two lists for ${territory}`);
  }
  const record = await readList(
    bytes,
    { list: pointer.list, type: pointer.type, territory, signers: pointer.signers.map(fromBase64) },
    refreshedAt,
  );
  signedByValid(record, `${territory}'s list`);
  return record;
}
