/**
 * Where a server fetches each list from. The list of lists is at the address the Commission
 * publishes, or where a checked one says it now is; a country's list at the address a checked
 * list of lists gives for it; a pivot file at an address the list of lists names, in the list of
 * lists' own directory only. Adobe's files are at the addresses Acrobat fetches them from.
 */
import { pivotAddress } from '../eu/check';
import { TSL } from '../eu/read-list';
import { LIST_OF_LISTS, territoryPointers, type AdobeTrustListName } from '../names';
import type { TrustListRecord } from '../snapshot';
import { childrenNamed, parseXml, textOf } from '../xml/parse';
import { RelayRefusal } from './fetch-public';

/** The list of lists, as the Commission publishes it. */
export const LIST_OF_LISTS_ADDRESS = 'https://ec.europa.eu/tools/lotl/eu-lotl.xml';

/** The directory an address is in, up to its last `/`: where the pivot files are, next to the list of lists. */
export function directoryOf(address: string): string {
  return address.slice(0, address.lastIndexOf('/') + 1);
}

/** Adobe's files, where Adobe publishes them. */
export const ADOBE_ADDRESSES: Readonly<Record<AdobeTrustListName, string>> = {
  'adobe/approved': 'https://trustlist.adobe.com/tl12.acrobatsecuritysettings',
  'adobe/eu': 'https://trustlist.adobe.com/eutl12.acrobatsecuritysettings',
};

/** The address of `territory`'s list, from a checked list of lists. */
export function territoryAddress(
  listOfLists: Pick<TrustListRecord, 'pointers'>,
  territory: string,
): string {
  const [pointer, ...more] = territoryPointers(listOfLists, territory);
  if (!pointer || more.length > 0) {
    throw new RelayRefusal(
      404,
      'not-listed',
      `the list of lists names ${pointer ? 'two lists' : 'no list'} for ${territory}`,
    );
  }
  return pointer.address;
}

/**
 * The address of pivot file `sequence` among `uris`, the scheme addresses of a list of lists, in
 * `directory`, the list of lists' own. They may be read from one not checked yet: the pivot
 * files are what it is checked through, and each is checked itself.
 */
export function pivotFileAddress(
  uris: readonly string[],
  sequence: number,
  directory = directoryOf(LIST_OF_LISTS_ADDRESS),
): string {
  const address = pivotAddress(uris, sequence);
  if (!address?.startsWith(directory)) {
    throw new RelayRefusal(
      404,
      'not-listed',
      `the list of lists names no pivot file ${sequence} in its own directory`,
    );
  }
  return address;
}

/** The scheme addresses of a list of lists, read without checking it. */
export function schemeUrisOf(bytes: Uint8Array): string[] {
  try {
    const root = parseXml(bytes, { commentsAroundRoot: true }).root;
    const information = childrenNamed(root, TSL, 'SchemeInformation')[0];
    const holder = information && childrenNamed(information, TSL, 'SchemeInformationURI')[0];
    return holder ? childrenNamed(holder, TSL, 'URI').map((uri) => (textOf(uri) ?? '').trim()) : [];
  } catch {
    return [];
  }
}

/** The sequence number a list gives itself, read without checking it, or null. */
export function sequenceOf(bytes: Uint8Array): number | null {
  try {
    const root = parseXml(bytes, { commentsAroundRoot: true }).root;
    if (root.namespace !== TSL || root.localName !== 'TrustServiceStatusList') return null;
    const information = childrenNamed(root, TSL, 'SchemeInformation')[0];
    const number = information && childrenNamed(information, TSL, 'TSLSequenceNumber')[0];
    const text = number ? textOf(number)?.trim() : null;
    return text && /^[1-9]\d{0,8}$/.test(text) ? Number(text) : null;
  } catch {
    return null;
  }
}
