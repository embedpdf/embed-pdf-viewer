import { describe, expect, it } from 'vitest';

import { toPageRef } from '../../src/identity/PageRef';
import { decodeSyncKey, encodeSyncKey, isSyncKey, pageOfSyncKey } from '../../src/sync/key';
import type { SyncKey } from '../../src/sync/types';

const page = toPageRef(3);
const named: SyncKey = { kind: 'named', page, name: 'a:b c' };
const byObject: SyncKey = { kind: 'base', ref: { kind: 'objectNumber', page, objectNumber: 42 } };
const byIndex: SyncKey = { kind: 'base', ref: { kind: 'baseIndex', page, baseIndex: 2 } };

describe('encodeSyncKey', () => {
  it('gives each kind of key one string form, which decodes back to it', () => {
    expect(encodeSyncKey(named)).toBe('named:3:a:b c');
    expect(encodeSyncKey(byObject)).toBe('base:3:obj:42');
    expect(encodeSyncKey(byIndex)).toBe('base:3:base:2');
    for (const key of [named, byObject, byIndex]) {
      expect(decodeSyncKey(encodeSyncKey(key))).toEqual(key);
    }
  });

  it('gives the same string whatever order the JSON of a key has its fields in', () => {
    const reordered = JSON.parse(
      '{"name":"a:b c","page":{"objectNumber":3,"kind":"objectNumber"},"kind":"named"}',
    );
    expect(encodeSyncKey(reordered)).toBe(encodeSyncKey(named));
  });

  it('refuses a key on a page no file can hold', () => {
    expect(() => encodeSyncKey({ kind: 'named', page: toPageRef(0), name: 'x' })).toThrow(
      RangeError,
    );
  });
});

describe('decodeSyncKey', () => {
  it('is null for text that is no key', () => {
    for (const text of [
      '',
      'named',
      'named:3',
      'named:0:x',
      'named:03:x',
      'named:-3:x',
      'named:abc:x',
      'base:3:obj:abc',
      'base:3:other:1',
      'widget:3:x',
    ]) {
      expect(decodeSyncKey(text)).toBeNull();
    }
  });
});

describe('isSyncKey', () => {
  it('accepts keys, and nothing with a field a key has not', () => {
    expect(isSyncKey(named)).toBe(true);
    expect(isSyncKey(byObject)).toBe(true);
    expect(isSyncKey(byIndex)).toBe(true);
    expect(isSyncKey({ ...named, extra: 1 })).toBe(false);
    expect(isSyncKey({ ...byObject, ref: { ...byObject.ref, baseIndex: 1 } })).toBe(false);
    expect(isSyncKey({ kind: 'named', page, name: 7 })).toBe(false);
    expect(
      isSyncKey({ kind: 'named', page: { kind: 'objectNumber', objectNumber: 1.5 }, name: 'x' }),
    ).toBe(false);
    expect(isSyncKey({ kind: 'base', ref: { kind: 'name', page, name: 'x' } })).toBe(false);
    expect(isSyncKey({ kind: 'base', ref: null })).toBe(false);
    expect(isSyncKey('named:3:x')).toBe(false);
    expect(isSyncKey(null)).toBe(false);
  });
});

describe('pageOfSyncKey', () => {
  it('is the page of either kind of key', () => {
    expect(pageOfSyncKey(named)).toEqual(page);
    expect(pageOfSyncKey(byIndex)).toEqual(page);
  });
});
