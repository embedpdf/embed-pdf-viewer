import { describe, expect, it } from 'vitest';

import { blankPdf } from './blank-pdf';
import { moveItem, outputFileName, sortByName } from './files';
import { looksLikePdf } from '../shared/files';

describe('the merge', () => {
  it('builds on a file that reads as a PDF', () => {
    expect(looksLikePdf(blankPdf())).toBe(true);
  });

  it('saves under one .pdf, without characters a file system refuses', () => {
    expect(outputFileName('merged')).toBe('merged.pdf');
    expect(outputFileName('Q3 report.pdf')).toBe('Q3 report.pdf');
    expect(outputFileName('a/b:c*?')).toBe('a b c.pdf');
    expect(outputFileName('tab\there')).toBe('tab here.pdf');
    expect(outputFileName('   ')).toBe('merged.pdf');
    expect(outputFileName('')).toBe('merged.pdf');
  });
});

describe('order', () => {
  it('sorts numbered files the way people number them', () => {
    const files = ['scan 10.pdf', 'Scan 2.pdf', 'scan 1.pdf'].map((name) => ({ name }));
    expect(sortByName(files).map((file) => file.name)).toEqual([
      'scan 1.pdf',
      'Scan 2.pdf',
      'scan 10.pdf',
    ]);
  });

  it('moves one item and keeps the rest in order', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveItem(['a', 'b'], 1, 9)).toEqual(['a', 'b']);
  });
});
