/**
 * The names lists are asked for by. A page asks its route for a list by name and never by
 * address, so the route decides where it goes.
 */
import type { TrustListPointer, TrustListRecord } from './snapshot';

export const LIST_OF_LISTS = 'eu/list-of-lists';

/** Adobe's two files: the Adobe Approved Trust List, and Adobe's copy of the EU's lists. */
export const ADOBE_LISTS = ['adobe/approved', 'adobe/eu'] as const;

/** The name of one of Adobe's files. */
export type AdobeTrustListName = (typeof ADOBE_LISTS)[number];

export function isAdobeList(list: string): list is AdobeTrustListName {
  return (ADOBE_LISTS as readonly string[]).includes(list);
}

/** The name of a territory's list, as the lists write the territory: `'eu/DE'`, `'eu/EL'`. */
export function territoryList(territory: string): string {
  return `eu/${territory}`;
}

/** The name of a file the list of lists names as an older list's (`'eu/pivot-378'`). */
export function pivotList(sequence: number): string {
  return `eu/pivot-${sequence}`;
}

/** The name of the small file that holds a list's SHA-256 (hex). */
export function digestList(list: string): string {
  return `${list}.sha256`;
}

/** What a name asks for, or null for a name that isn't one. */
export function parseListName(
  name: string,
):
  | { kind: 'list-of-lists'; list: string; digest: boolean }
  | { kind: 'territory'; list: string; territory: string; digest: boolean }
  | { kind: 'pivot'; list: string; sequence: number; digest: boolean }
  | { kind: 'adobe'; list: AdobeTrustListName; digest: boolean }
  | null {
  const adobe = /^(adobe\/(?:approved|eu))(\.sha256)?$/.exec(name);
  if (adobe) {
    return { kind: 'adobe', list: adobe[1] as AdobeTrustListName, digest: adobe[2] !== undefined };
  }
  const match = /^eu\/(list-of-lists|[A-Z]{2}|pivot-([1-9]\d{0,8}))(\.sha256)?$/.exec(name);
  if (!match) return null;
  const digest = match[3] !== undefined;
  const list = `eu/${match[1]}`;
  if (match[1] === 'list-of-lists') return { kind: 'list-of-lists', list, digest };
  if (match[2] !== undefined) return { kind: 'pivot', list, sequence: Number(match[2]), digest };
  return { kind: 'territory', list, territory: match[1]!, digest };
}

/**
 * The territory whose list names a certificate with this country: the lists write Greece as
 * `EL` and the United Kingdom as `UK`, where certificates write `GR` and `GB`.
 */
export function territoryOf(country: string): string {
  const upper = country.toUpperCase();
  if (upper === 'GR') return 'EL';
  if (upper === 'GB') return 'UK';
  return upper;
}

/**
 * The pointers `listOfLists` gives for `territory`'s list. One is the list a check uses; none,
 * that it lists nothing for the country; two or more leave the country's list unknown, and only
 * that country is a gap.
 */
export function territoryPointers(
  listOfLists: Pick<TrustListRecord, 'pointers'>,
  territory: string,
): TrustListPointer[] {
  return listOfLists.pointers.filter(
    (candidate) => candidate.territory === territory && candidate.list !== LIST_OF_LISTS,
  );
}
