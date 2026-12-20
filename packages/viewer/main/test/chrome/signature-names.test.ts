/**
 * The name rows of the signature inspector: the certificate's name first, called the signer's
 * only when the signature is valid, and the certificate holder's in every other case; the name
 * the file states under it, when it differs; that name alone when no certificate can be read;
 * and for a document timestamp, its authority's by the same rule. Valid means both answers of
 * the verdict: what a save would write (`summary`) and what the loaded file says
 * (`persistedSummary`). The name under the time of a signature's own timestamp follows the rule
 * with the one answer it has: it is said only when that timestamp is valid.
 */
import { describe, expect, it } from 'vitest';

import { nameRowsOf, timestampAuthorityOf } from '../../../chrome/src/ui/signature-names';

type Signature = Parameters<typeof nameRowsOf>[0];
type Verdict = NonNullable<Parameters<typeof nameRowsOf>[1]>;
type Timestamp = NonNullable<Parameters<typeof timestampAuthorityOf>[1]>;

/** A signature whose file states `name` as its signer. */
const stating = (name: string | null, kind: Signature['kind'] = 'signature'): Signature => ({
  kind,
  signer: { name, reason: null, location: null, contactInfo: null, signedAt: null },
});

/**
 * A verdict whose certificate is named `signerName`: of a valid signature unless said otherwise.
 * `summary` is what a save would write, and `persistedSummary` what the loaded file says (the
 * same unless said otherwise).
 */
const verdictOf = (
  signerName: string | null,
  summary: Verdict['summary'] = 'valid',
  persistedSummary: Verdict['summary'] = summary,
): Verdict => ({ signerName, summary, persistedSummary });

/** A timestamp whose authority's certificate is named `authorityName`: valid unless said otherwise. */
const stampedBy = (
  authorityName: string | null,
  summary: Timestamp['summary'] = 'valid',
): Timestamp => ({ authorityName, summary });

describe('nameRowsOf', () => {
  it('names the signer of a valid signature by the certificate, as who signed', () => {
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
    const untrusted = verdictOf('Acme Ltd', 'valid-untrusted');
    expect(nameRowsOf(stating('Acme Ltd'), untrusted)).toEqual([
      { kind: 'certificate-holder', name: 'Acme Ltd' },
    ]);
    expect(nameRowsOf(stating('Ada Lovelace'), untrusted)).toEqual([
      { kind: 'certificate-holder', name: 'Acme Ltd' },
      { kind: 'stated-in-pdf', name: 'Ada Lovelace' },
    ]);
  });

  it('calls it the certificate holder’s when the signature could not be checked', () => {
    expect(nameRowsOf(stating('Ada Lovelace'), verdictOf('Acme Ltd', 'indeterminate'))).toEqual([
      { kind: 'certificate-holder', name: 'Acme Ltd' },
      { kind: 'stated-in-pdf', name: 'Ada Lovelace' },
    ]);
  });

  it('calls it the certificate holder’s when the signature is invalid', () => {
    expect(nameRowsOf(stating('Ada Lovelace'), verdictOf('Acme Ltd', 'invalid'))).toEqual([
      { kind: 'certificate-holder', name: 'Acme Ltd' },
      { kind: 'stated-in-pdf', name: 'Ada Lovelace' },
    ]);
  });

  it('calls it the certificate holder’s when a trusted signer’s signature is not valid', () => {
    // A signer the app trusts, whose signature matches the certificate: trust alone never
    // makes the name who signed. Each verdict is what the engine says of one such signature.
    const trusted = { signerName: 'Acme Ltd', trust: 'trusted', cryptography: 'valid' } as const;
    const invalid = { summary: 'invalid', persistedSummary: 'invalid' } as const;
    const undecided = { summary: 'indeterminate', persistedSummary: 'indeterminate' } as const;
    const verdicts = [
      // A signed byte changed.
      { ...trusted, integrity: 'invalid', ...invalid },
      // The certificate was withdrawn.
      { ...trusted, revocation: 'revoked', ...invalid },
      // The signed bytes could not be established.
      { ...trusted, integrity: 'indeterminate', ...undecided },
      // The document changed in a way the signature forbids.
      { ...trusted, modifications: { verdict: 'forbidden' }, ...invalid },
    ] as const;
    for (const verdict of verdicts) {
      expect(nameRowsOf(stating('Ada Lovelace'), verdict)).toEqual([
        { kind: 'certificate-holder', name: 'Acme Ltd' },
        { kind: 'stated-in-pdf', name: 'Ada Lovelace' },
      ]);
    }
  });

  it('calls it the certificate holder’s while an unsaved edit would invalidate the signature', () => {
    // The loaded file is valid, and a save would write a file that is not.
    expect(nameRowsOf(stating('Ada Lovelace'), verdictOf('Acme Ltd', 'invalid', 'valid'))).toEqual([
      { kind: 'certificate-holder', name: 'Acme Ltd' },
      { kind: 'stated-in-pdf', name: 'Ada Lovelace' },
    ]);
  });

  it('calls it the certificate holder’s when the loaded file is not valid, whatever a save would write', () => {
    // An unsaved edit took back what made the file invalid, or what left it undecided or
    // untrusted: a save would write a valid file, and the file that is there is not one.
    for (const persisted of ['invalid', 'indeterminate', 'valid-untrusted'] as const) {
      expect(
        nameRowsOf(stating('Ada Lovelace'), verdictOf('Acme Ltd', 'valid', persisted)),
      ).toEqual([
        { kind: 'certificate-holder', name: 'Acme Ltd' },
        { kind: 'stated-in-pdf', name: 'Ada Lovelace' },
      ]);
    }
  });

  it('shows only the name the file states when no certificate can be read', () => {
    const unreadable = verdictOf(null, 'indeterminate');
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

  describe('a document timestamp', () => {
    const timestamp = stating('Ada Lovelace', 'timestamp');

    it('is named by its authority when it is valid, and by nothing else', () => {
      expect(nameRowsOf(timestamp, verdictOf('Acme Timestamps'))).toEqual([
        { kind: 'timestamp-authority', name: 'Acme Timestamps' },
      ]);
    });

    it('names only the certificate holder when its authority is not trusted', () => {
      // Anyone can make a certificate that carries an authority's name.
      expect(nameRowsOf(timestamp, verdictOf('Acme Timestamps', 'valid-untrusted'))).toEqual([
        { kind: 'certificate-holder', name: 'Acme Timestamps' },
      ]);
    });

    it('names only the certificate holder when it fails its check, or could not be checked', () => {
      for (const summary of ['invalid', 'indeterminate'] as const) {
        expect(nameRowsOf(timestamp, verdictOf('Acme Timestamps', summary))).toEqual([
          { kind: 'certificate-holder', name: 'Acme Timestamps' },
        ]);
      }
    });

    it('names only the certificate holder unless both answers are valid', () => {
      for (const [summary, persisted] of [
        ['invalid', 'valid'],
        ['valid', 'invalid'],
        ['valid', 'indeterminate'],
      ] as const) {
        expect(nameRowsOf(timestamp, verdictOf('Acme Timestamps', summary, persisted))).toEqual([
          { kind: 'certificate-holder', name: 'Acme Timestamps' },
        ]);
      }
    });

    it('has no name row when its certificate has no name, or before the first check', () => {
      expect(nameRowsOf(timestamp, verdictOf(null))).toEqual([]);
      expect(nameRowsOf(timestamp, null)).toEqual([]);
    });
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

describe('timestampAuthorityOf', () => {
  const signature = stating('Ada Lovelace');

  it('names the authority of a signature’s timestamp when that timestamp is valid', () => {
    expect(timestampAuthorityOf(signature, stampedBy('Acme Timestamps'))).toBe('Acme Timestamps');
  });

  it('names nobody when the authority is not trusted', () => {
    // Anyone can make a certificate that carries an authority's name.
    const untrusted = stampedBy('Acme Timestamps', 'valid-untrusted');
    expect(timestampAuthorityOf(signature, untrusted)).toBeNull();
  });

  it('names nobody when the timestamp fails its check, or could not be checked', () => {
    for (const summary of ['invalid', 'indeterminate'] as const) {
      expect(timestampAuthorityOf(signature, stampedBy('Acme Timestamps', summary))).toBeNull();
    }
  });

  it('names nobody when a trusted authority’s certificate was withdrawn', () => {
    // What the engine says of a trusted authority whose certificate was withdrawn.
    const withdrawn = {
      authorityName: 'Acme Timestamps',
      trust: 'trusted',
      cryptography: 'valid',
      revocation: 'revoked',
      summary: 'invalid',
    } as const;
    expect(timestampAuthorityOf(signature, withdrawn)).toBeNull();
  });

  it('names nobody without a timestamp, or when the authority’s certificate has no name', () => {
    expect(timestampAuthorityOf(signature, null)).toBeNull();
    expect(timestampAuthorityOf(signature, stampedBy(null))).toBeNull();
  });

  it('names nobody under a document timestamp’s time: its first row has the name', () => {
    const timestamp = stating(null, 'timestamp');
    expect(timestampAuthorityOf(timestamp, stampedBy('Acme Timestamps'))).toBeNull();
    expect(nameRowsOf(timestamp, verdictOf('Acme Timestamps'))).toEqual([
      { kind: 'timestamp-authority', name: 'Acme Timestamps' },
    ]);
  });
});
