import type { SyncKey } from './types';
import { decodeAnnotKey, encodeAnnotKey } from '../identity/AnnotationRef';
import { isValidPageObjectNumber } from '../identity/PageObjectNumber';
import { toPageRef, type PageRef } from '../identity/PageRef';

/**
 * The one string form of a key, what an app indexes its rows by:
 *
 *   `{ kind: 'named', page: 3, name: 'abc' }`             -> `'named:3:abc'`
 *   `{ kind: 'base', ref: { page: 3, objectNumber: 42 } }` -> `'base:3:obj:42'`
 *   `{ kind: 'base', ref: { page: 3, baseIndex: 2 } }`     -> `'base:3:base:2'`
 *
 * The page is its object number. A name is the rest of the string, so it
 * may hold any character, a colon included. A `base` key's ref is written
 * as `encodeAnnotKey` writes it. Throws `RangeError` for a key no file can
 * hold.
 */
export function encodeSyncKey(key: SyncKey): string {
  if (key.kind === 'named') {
    if (typeof key.name !== 'string') throw new RangeError('encodeSyncKey: a name is a string');
    return `named:${pageNumberOf(key.page)}:${key.name}`;
  }
  return `base:${pageNumberOf(key.ref.page)}:${encodeAnnotKey(key.ref)}`;
}

/** The key `text` is the string form of, or `null` when it is none. */
export function decodeSyncKey(text: string): SyncKey | null {
  const kindEnd = text.indexOf(':');
  const pageEnd = text.indexOf(':', kindEnd + 1);
  if (kindEnd < 0 || pageEnd < 0) return null;
  const page = pageOf(text.slice(kindEnd + 1, pageEnd));
  if (!page) return null;
  const rest = text.slice(pageEnd + 1);
  switch (text.slice(0, kindEnd)) {
    case 'named':
      return { kind: 'named', page, name: rest };
    case 'base': {
      const ref = decodeAnnotKey(page, rest);
      return ref ? { kind: 'base', ref } : null;
    }
    default:
      return null;
  }
}

/** The page a key's annotation is on. */
export function pageOfSyncKey(key: SyncKey): PageRef {
  return key.kind === 'named' ? key.page : key.ref.page;
}

/** Whether `value` is a key: the shape a parsed record must have before anything reads it. */
export function isSyncKey(value: unknown): value is SyncKey {
  if (typeof value !== 'object' || value === null) return false;
  const key = value as Record<string, unknown>;
  try {
    if (key.kind === 'named') {
      return (
        Object.keys(key).every((field) => ['kind', 'page', 'name'].includes(field)) &&
        typeof key.name === 'string' &&
        isPageRef(key.page)
      );
    }
    if (
      key.kind !== 'base' ||
      !Object.keys(key).every((field) => ['kind', 'ref'].includes(field))
    ) {
      return false;
    }
    const ref = key.ref as Record<string, unknown> | null;
    if (typeof ref !== 'object' || ref === null || !isPageRef(ref.page)) return false;
    if (ref.kind !== 'objectNumber' && ref.kind !== 'baseIndex') return false;
    const numberField = ref.kind;
    if (!Object.keys(ref).every((field) => ['kind', 'page', numberField].includes(field))) {
      return false;
    }
    return decodeSyncKey(encodeSyncKey(key as SyncKey)) !== null;
  } catch {
    return false;
  }
}

function isPageRef(value: unknown): value is PageRef {
  if (typeof value !== 'object' || value === null) return false;
  const page = value as Record<string, unknown>;
  return (
    Object.keys(page).every((field) => field === 'kind' || field === 'objectNumber') &&
    page.kind === 'objectNumber' &&
    isValidPageObjectNumber(page.objectNumber)
  );
}

function pageNumberOf(page: PageRef): number {
  if (!isValidPageObjectNumber(page?.objectNumber)) {
    throw new RangeError(
      `encodeSyncKey: a page's object number is a positive integer, got ${page?.objectNumber}`,
    );
  }
  return page.objectNumber;
}

function pageOf(text: string): PageRef | null {
  const objectNumber = Number.parseInt(text, 10);
  return isValidPageObjectNumber(objectNumber) && String(objectNumber) === text
    ? toPageRef(objectNumber)
    : null;
}
