import { describe, expect, it } from 'vitest';

import { PATTERNS } from './patterns';

const matchesOf = (pattern: string, text: string) => text.match(new RegExp(pattern, 'gu')) ?? [];

describe('the find patterns', () => {
  it('finds email addresses, without the full stop after one', () => {
    expect(matchesOf(PATTERNS.email, 'Mail jane.doe@example.com or j+x@mail.co.uk.')).toEqual([
      'jane.doe@example.com',
      'j+x@mail.co.uk',
    ]);
  });

  it.each([
    '+1 (555) 123-4567',
    '555-123-4567',
    '555.123.4567',
    '(555) 123 4567',
    '+31 6 12345678',
    '+44 20 7946 0958',
    '+49 30 901820',
    '020 123 4567',
    '06-12345678',
    '0612345678',
    '+31612345678',
  ])('finds the phone number %s whole', (phone) => {
    expect(matchesOf(PATTERNS.phone, `Call ${phone} today`)).toEqual([phone]);
  });

  it.each([
    '2026-12-08',
    '12/08/2026',
    '1 Dec 2026',
    '1,234,567',
    '$1,250.00',
    'INV-2026-0001',
    'ISO 32000-2',
    'version 3.5.0',
    'page 12 of 30',
  ])('leaves %s alone', (text) => {
    expect(matchesOf(PATTERNS.phone, text)).toEqual([]);
  });
});
