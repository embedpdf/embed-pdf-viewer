import { describe, expect, it } from 'vitest';

import {
  compareSyncRevisions,
  FILE_REVISION,
  isLaterRevision,
  isValidSyncRevision,
  laterRevision,
  nextSyncRevision,
} from '../../src/sync/revision';

describe('compareSyncRevisions', () => {
  it('orders by n, then by session in UTF-16 code units', () => {
    expect(compareSyncRevisions({ n: 2, session: 'a' }, { n: 1, session: 'z' })).toBeGreaterThan(0);
    expect(compareSyncRevisions({ n: 1, session: 'b' }, { n: 1, session: 'a' })).toBeGreaterThan(0);
    // Upper case sorts before lower case, as code units do, whatever the locale.
    expect(compareSyncRevisions({ n: 1, session: 'B' }, { n: 1, session: 'a' })).toBeLessThan(0);
    expect(compareSyncRevisions({ n: 1, session: 'a' }, { n: 1, session: 'a' })).toBe(0);
  });

  it('puts the file before every record', () => {
    expect(isLaterRevision({ n: 1, session: 's' }, FILE_REVISION)).toBe(true);
  });
});

describe('isLaterRevision and laterRevision', () => {
  it('take anything as later than nothing', () => {
    expect(isLaterRevision({ n: 1, session: 's' }, null)).toBe(true);
    expect(laterRevision(null, null)).toBeNull();
    expect(laterRevision(null, { n: 1, session: 's' })).toEqual({ n: 1, session: 's' });
    expect(laterRevision({ n: 2, session: 's' }, { n: 1, session: 't' })).toEqual({
      n: 2,
      session: 's',
    });
  });
});

describe('isValidSyncRevision', () => {
  it('accepts a positive whole number JavaScript holds exactly, with a session', () => {
    expect(isValidSyncRevision({ n: 1, session: 's' })).toBe(true);
    expect(isValidSyncRevision({ n: Number.MAX_SAFE_INTEGER, session: 's' })).toBe(true);
  });

  it('refuses any other number, or no session', () => {
    for (const rev of [
      { n: 0, session: 's' },
      { n: -1, session: 's' },
      { n: 1.5, session: 's' },
      { n: Number.MAX_SAFE_INTEGER + 1, session: 's' },
      { n: Number.POSITIVE_INFINITY, session: 's' },
      { n: Number.NaN, session: 's' },
      { n: '1', session: 's' },
      { n: 1, session: '' },
      { n: 1 },
      null,
      'n',
    ]) {
      expect(isValidSyncRevision(rev)).toBe(false);
    }
  });
});

describe('nextSyncRevision', () => {
  it('is one more than the highest seen, under the writing session', () => {
    expect(nextSyncRevision(0, 's')).toEqual({ n: 1, session: 's' });
    expect(nextSyncRevision(41, 's')).toEqual({ n: 42, session: 's' });
  });

  it('stays at the highest number JavaScript holds exactly', () => {
    expect(nextSyncRevision(Number.MAX_SAFE_INTEGER, 's').n).toBe(Number.MAX_SAFE_INTEGER);
  });
});
