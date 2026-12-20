/**
 * The name rows of the signature inspector: the certificate's name first, called the signer's
 * only when the signature is valid, and the certificate holder's in every other case; the name
 * the file states under it, when it differs; that name alone when no certificate can be read;
 * and for a document timestamp, its authority's by the same rule.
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

/** A verdict whose certificate is named `signerName`: of a valid signature unless said otherwise. */
const verdictOf = (signerName: string | null, summary: Verdict['summary'] = 'valid'): Verdict => ({
  signerName,
  summary,
});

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
    const verdicts = [
      // A signed byte changed.
      { ...trusted, integrity: 'invalid', summary: 'invalid' },
      // The certificate was withdrawn.
      { ...trusted, revocation: 'revoked', summary: 'invalid' },
      // The signed bytes could not be established.
      { ...trusted, integrity: 'indeterminate', summary: 'indeterminate' },
      // The document changed in a way the signature forbids.
      { ...trusted, modifications: { verdict: 'forbidden' }, summary: 'invalid' },
    ] as const;
    for (const verdict of verdicts) {
      expect(nameRowsOf(stating('Ada Lovelace'), verdict)).toEqual([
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
