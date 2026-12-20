/**
 * The name rows of the signature inspector: the certificate's name first, called the signer's
 * only when the signature matches the certificate and the certificate is trusted, and the
 * certificate holder's otherwise; the name the file states under it, when it differs; that
 * name alone when no certificate can be read; and for a document timestamp, its authority.
 */
import { describe, expect, it } from 'vitest';

import { nameRowsOf } from '../../../chrome/src/ui/signature-names';

type Signature = Parameters<typeof nameRowsOf>[0];
type Verdict = NonNullable<Parameters<typeof nameRowsOf>[1]>;

/** A signature whose file states `name` as its signer. */
const stating = (name: string | null, kind: Signature['kind'] = 'signature'): Signature => ({
  kind,
  signer: { name, reason: null, location: null, contactInfo: null, signedAt: null },
});

/** A verdict whose certificate is named `signerName`, trusted and matching unless said otherwise. */
const verdictOf = (signerName: string | null, facts: Partial<Verdict> = {}): Verdict => ({
  signerName,
  trust: 'trusted',
  cryptography: 'valid',
  ...facts,
});

describe('nameRowsOf', () => {
  it('names a trusted signer by the certificate, as who signed', () => {
    expect(nameRowsOf(stating('Acme Ltd'), verdictOf('Acme Ltd'))).toEqual([
      { kind: 'signed-by', name: 'Acme Ltd' },
    ]);
  });

  it('adds the name the file states under it, when it differs', () => {
    expect(nameRowsOf(stating('Ada Lovelace'), verdictOf('Acme Ltd'))).toEqual([
      { kind: 'signed-by', name: 'Acme Ltd' },
      { kind: 'stated-in-pdf', name: 'Ada Lovelace' },
    ]);
  });

  it('calls the name the certificate holder’s when the signer is not trusted', () => {
    const untrusted = verdictOf('Acme Ltd', { trust: 'untrusted' });
    expect(nameRowsOf(stating('Acme Ltd'), untrusted)).toEqual([
      { kind: 'certificate-holder', name: 'Acme Ltd' },
    ]);
    expect(nameRowsOf(stating('Ada Lovelace'), untrusted)).toEqual([
      { kind: 'certificate-holder', name: 'Acme Ltd' },
      { kind: 'stated-in-pdf', name: 'Ada Lovelace' },
    ]);
  });

  it('calls it the certificate holder’s when trust could not be checked', () => {
    expect(
      nameRowsOf(stating('Ada Lovelace'), verdictOf('Acme Ltd', { trust: 'unknown' })),
    ).toEqual([
      { kind: 'certificate-holder', name: 'Acme Ltd' },
      { kind: 'stated-in-pdf', name: 'Ada Lovelace' },
    ]);
  });

  it('calls it the certificate holder’s when the signature does not match the certificate', () => {
    // A trusted certificate anybody can copy into a signature its key never made.
    for (const cryptography of ['invalid', 'unsupported'] as const) {
      expect(nameRowsOf(stating(null), verdictOf('Acme Ltd', { cryptography }))).toEqual([
        { kind: 'certificate-holder', name: 'Acme Ltd' },
      ]);
    }
  });

  it('shows only the name the file states when no certificate can be read', () => {
    const unreadable = verdictOf(null, { trust: 'unknown', cryptography: 'unsupported' });
    expect(nameRowsOf(stating('Ada Lovelace'), unreadable)).toEqual([
      { kind: 'stated-in-pdf', name: 'Ada Lovelace' },
    ]);
    // Before the first check there is no certificate name either.
    expect(nameRowsOf(stating('Ada Lovelace'), null)).toEqual([
      { kind: 'stated-in-pdf', name: 'Ada Lovelace' },
    ]);
  });

  it('shows no name when there is none: no certificate name, and none stated', () => {
    expect(nameRowsOf(stating(null), verdictOf(null))).toEqual([]);
    expect(nameRowsOf(stating('  '), null)).toEqual([]);
    expect(nameRowsOf(stating(null), verdictOf('Acme Ltd'))).toEqual([
      { kind: 'signed-by', name: 'Acme Ltd' },
    ]);
  });

  it('names a document timestamp by its authority, and nothing else', () => {
    const timestamp = stating('Ada Lovelace', 'timestamp');
    expect(nameRowsOf(timestamp, verdictOf('Acme Timestamps'))).toEqual([
      { kind: 'timestamp-authority', name: 'Acme Timestamps' },
    ]);
    // Trusted or not, it is the authority's name.
    expect(nameRowsOf(timestamp, verdictOf('Acme Timestamps', { trust: 'unknown' }))).toEqual([
      { kind: 'timestamp-authority', name: 'Acme Timestamps' },
    ]);
    expect(nameRowsOf(timestamp, verdictOf(null))).toEqual([]);
    expect(nameRowsOf(timestamp, null)).toEqual([]);
  });

  it('reads two names as the same whatever their case, spacing and composition', () => {
    const certificate = verdictOf('ACME  Ltd');
    expect(nameRowsOf(stating(' Acme Ltd '), certificate)).toHaveLength(1);
    // "é" as one character, and as "e" with a combining accent.
    expect(nameRowsOf(stating('Renée'), verdictOf('Renée'))).toHaveLength(1);
    expect(nameRowsOf(stating('Acme Limited'), certificate)).toEqual([
      { kind: 'signed-by', name: 'ACME  Ltd' },
      { kind: 'stated-in-pdf', name: 'Acme Limited' },
    ]);
  });
});
