import { describe, expect, it } from 'vitest';

import {
  everyPages,
  formatParts,
  pagesLeftOut,
  partFileNames,
  partOfEachPage,
  partsFromStarts,
  seamAt,
  toggleSeam,
  whole,
  zipFileName,
} from './parts';

const range = (first: number, last: number) => ({ first, last });

describe('the quick ways to split', () => {
  it('makes a part every few pages, the last one shorter', () => {
    expect(everyPages(5, 2)).toEqual([range(0, 1), range(2, 3), range(4, 4)]);
    expect(everyPages(3, 1)).toEqual([range(0, 0), range(1, 1), range(2, 2)]);
    expect(everyPages(3, 10)).toEqual([range(0, 2)]);
    expect(everyPages(3, 0)).toEqual(everyPages(3, 1));
  });

  it('starts a part at each bookmark, with the pages before the first as their own', () => {
    expect(partsFromStarts([2, 5], 8)).toEqual([range(0, 1), range(2, 4), range(5, 7)]);
    expect(partsFromStarts([5, 0, 5], 8)).toEqual([range(0, 4), range(5, 7)]);
    expect(partsFromStarts([9, -1], 8)).toEqual([range(0, 7)]);
  });
});

describe('where two pages meet', () => {
  const parts = [range(0, 2), range(3, 4), range(7, 9)];

  it('says whether a cut can go there, is there, or neither', () => {
    expect(seamAt(parts, 0)).toBe('joined');
    expect(seamAt(parts, 2)).toBe('cut');
    expect(seamAt(parts, 4)).toBe('none'); // pages 6 and 7 are left out
    expect(seamAt(parts, 5)).toBe('none');
    expect(seamAt(parts, 9)).toBe('none');
  });

  it('cuts a part in two, and joins two parts that meet', () => {
    expect(toggleSeam(whole(4), 1)).toEqual([range(0, 1), range(2, 3)]);
    expect(toggleSeam(parts, 2)).toEqual([range(0, 4), range(7, 9)]);
    expect(toggleSeam(parts, 8)).toEqual([range(0, 2), range(3, 4), range(7, 8), range(9, 9)]);
    expect(toggleSeam(toggleSeam(whole(4), 1), 1)).toEqual(whole(4));
  });

  it('leaves the parts alone where nothing can change', () => {
    expect(toggleSeam(parts, 5)).toEqual(parts);
  });
});

describe('pages and parts', () => {
  it('finds the part of each page, and the pages left out', () => {
    const parts = [range(0, 1), range(3, 3), range(1, 2)];
    expect([...partOfEachPage(parts, 5)]).toEqual([0, 0, 2, 1, -1]);
    expect(pagesLeftOut(parts, 5)).toBe(1);
    expect(pagesLeftOut(whole(5), 5)).toBe(0);
  });

  it('writes the parts the way they are typed', () => {
    expect(formatParts([range(0, 2), range(3, 3), range(4, 11)])).toBe('1-3, 4, 5-12');
  });
});

describe('names', () => {
  it('names each part after the file and its pages', () => {
    expect(partFileNames('report.pdf', [range(0, 2), range(3, 3)])).toEqual([
      'report-1-3.pdf',
      'report-4.pdf',
    ]);
  });

  it('names a part after its bookmark, made safe for a file name', () => {
    expect(
      partFileNames(
        'thesis.PDF',
        [range(0, 1), range(2, 5), range(6, 7)],
        [null, 'Chapter 1: Methods / data', ' '],
      ),
    ).toEqual(['thesis-1-2.pdf', 'thesis - Chapter 1 Methods data.pdf', 'thesis-7-8.pdf']);
  });

  it('uses each name once', () => {
    expect(partFileNames('a.pdf', [range(0, 0), range(0, 0)])).toEqual(['a-1.pdf', 'a-1 (2).pdf']);
    expect(partFileNames('a.pdf', [range(0, 0), range(1, 1)], ['Intro', 'intro'])).toEqual([
      'a - Intro.pdf',
      'a - intro (2).pdf',
    ]);
  });

  it('names the zip after the file', () => {
    expect(zipFileName('Q3 report.pdf')).toBe('Q3 report-split.zip');
  });
});
