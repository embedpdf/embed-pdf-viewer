import { describe, expect, it } from 'vitest';

import { formatPageRanges, formatRange, parsePageRanges, readRanges } from './page-ranges';

describe('page ranges', () => {
  it('writes chosen pages the way people do', () => {
    expect(formatPageRanges([0, 1, 2, 7])).toBe('1-3, 8');
    expect(formatPageRanges([4])).toBe('5');
    expect(formatPageRanges([0, 2, 4])).toBe('1, 3, 5');
    expect(formatPageRanges([0, 1, 5, 6, 7], '–')).toBe('1–2, 6–8');
    expect(formatPageRanges([])).toBe('');
  });

  it('reads what people type, in page order and once each', () => {
    expect(parsePageRanges('1-3, 8', 12)).toEqual([0, 1, 2, 7]);
    expect(parsePageRanges(' 8 ,1 - 3 ', 12)).toEqual([0, 1, 2, 7]);
    expect(parsePageRanges('2–4; 3', 12)).toEqual([1, 2, 3]);
    expect(parsePageRanges('1 3 5', 12)).toEqual([0, 2, 4]);
    expect(parsePageRanges('', 12)).toEqual([]);
  });

  it('takes a backwards range, an open end and a range past the last page', () => {
    expect(parsePageRanges('5-3', 12)).toEqual([2, 3, 4]);
    expect(parsePageRanges('10-', 12)).toEqual([9, 10, 11]);
    expect(parsePageRanges('-2', 12)).toEqual([0, 1]);
    expect(parsePageRanges('11-40', 12)).toEqual([10, 11]);
  });

  it('refuses what is not pages of this file', () => {
    expect(parsePageRanges('first page', 12)).toBeNull();
    expect(parsePageRanges('0', 12)).toBeNull();
    expect(parsePageRanges('13', 12)).toBeNull();
    expect(parsePageRanges('20-30', 12)).toBeNull();
    expect(parsePageRanges('-', 12)).toBeNull();
    expect(parsePageRanges('1-2-3', 12)).toBeNull();
  });

  it('keeps each typed range apart, in the order typed', () => {
    expect(readRanges('1-3, 4-8, 9-12', 12)).toEqual([
      { first: 0, last: 2 },
      { first: 3, last: 7 },
      { first: 8, last: 11 },
    ]);
    expect(readRanges('8, 1-2, 2', 12)).toEqual([
      { first: 7, last: 7 },
      { first: 0, last: 1 },
      { first: 1, last: 1 },
    ]);
    expect(readRanges('5-3, 10-', 12)).toEqual([
      { first: 2, last: 4 },
      { first: 9, last: 11 },
    ]);
    expect(readRanges('', 12)).toEqual([]);
    expect(readRanges('2, x', 12)).toBeNull();
  });

  it('writes one range', () => {
    expect(formatRange({ first: 0, last: 2 })).toBe('1-3');
    expect(formatRange({ first: 4, last: 4 })).toBe('5');
    expect(formatRange({ first: 9, last: 11 }, '–')).toBe('10–12');
  });
});
