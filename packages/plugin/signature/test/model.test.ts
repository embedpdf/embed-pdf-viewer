import { describe, expect, it } from 'vitest';
import { reload } from '@embedpdf/core';
import type { DocumentVerdict, SignatureVerdict } from '@embedpdf/core-signature';
import type {
  DocumentEvent,
  EventOrigin,
  Signature,
  SignaturePrepared,
  SignatureSnapshot,
} from '@embedpdf/engine-core/runtime';

import {
  emptySignatureRecord,
  foldSignatureEvent,
  initialSignatureModel,
  newlyInvalidated,
  setBusy,
  setTarget,
  setVerdicts,
  type SignatureRecord,
} from '../src/model';

const origin: EventOrigin = {
  kind: 'local',
  sessionId: 'session',
  subject: null,
  at: new Date(0).toISOString(),
  serverSequence: null,
};
const field = { kind: 'objectNumber', objectNumber: 9 } as const;
/** A prepared signing; the fold reads only its id. */
const prepared = (signingId: string) => ({ signingId }) as SignaturePrepared;
const unsigned = { index: 0, field, fieldName: 'sig', signed: false } as unknown as Signature;
const snapshot = {
  chainValid: true,
  revisions: [],
  signatures: [unsigned],
  protection: {
    enforced: null,
    judged: null,
    certification: null,
    fieldLocks: [],
    policyVersion: 4,
  },
} as unknown as SignatureSnapshot;
const loaded: SignatureRecord = { snapshot, pending: null };

/**
 * A verdict by what a save would write (`summary`) and what the loaded file says (`persisted`),
 * with `invalidationPredicted` as `validateSignatures` fills it.
 */
const verdict = (index: number, summary: string, persisted = summary) =>
  ({
    signature: { index, field },
    summary,
    persistedSummary: persisted,
    invalidationPredicted: summary === 'invalid' && persisted !== 'invalid',
    modifications: { basis: summary === persisted ? 'persisted' : 'working-copy' },
  }) as unknown as SignatureVerdict;

describe('session transitions', () => {
  it('return the same state when nothing changes', () => {
    const state = initialSignatureModel();
    expect(setBusy(state, false)).toBe(state);
    expect(setTarget(state, null)).toBe(state);
    expect(setVerdicts(state, null, null)).toBe(state);
    // The whole document's verdict is part of what was published.
    const judged = [verdict(0, 'valid')];
    const published = setVerdicts(state, judged, null);
    expect(setVerdicts(published, judged, null)).toBe(published);
    const document = { summary: 'valid' } as unknown as DocumentVerdict;
    expect(setVerdicts(published, judged, document).documentVerdict).toBe(document);
    const targeted = setTarget(state, field);
    expect(targeted.target).toBe(field);
    // The same field by another ref object is no change.
    expect(setTarget(targeted, { kind: 'objectNumber', objectNumber: 9 })).toBe(targeted);
    expect(setBusy(state, true).busy).toBe(true);
  });

  it('newlyInvalidated names only the verdicts unsaved edits turned invalid', () => {
    const indexes = (verdicts: SignatureVerdict[]) => verdicts.map((item) => item.signature.index);
    const held = [verdict(0, 'valid'), verdict(1, 'invalid', 'valid')];
    const next = [verdict(0, 'invalid', 'valid'), verdict(1, 'invalid', 'valid')];
    // Once per edge: the second one was invalid for the same reason before.
    expect(indexes(newlyInvalidated(held, next))).toEqual([0]);
    expect(newlyInvalidated(null, [verdict(0, 'invalid')])).toEqual([]);
    // A signer nobody vouches for holds in the file too; one never judged before counts.
    expect(indexes(newlyInvalidated(null, [verdict(0, 'invalid', 'valid-untrusted')]))).toEqual([
      0,
    ]);
  });

  it('newlyInvalidated leaves out a signature that is invalid in the loaded file', () => {
    // Judged with unsaved edits, and invalid before them: a changed signed byte, a forbidden
    // change saved in the file, a withdrawn certificate. The edits are not why.
    const withEdits = {
      ...verdict(0, 'invalid'),
      modifications: { verdict: 'permitted', basis: 'working-copy' },
    } as unknown as SignatureVerdict;
    expect(newlyInvalidated(null, [withEdits])).toEqual([]);
    expect(newlyInvalidated([verdict(0, 'valid')], [withEdits])).toEqual([]);
    expect(newlyInvalidated([verdict(0, 'indeterminate')], [withEdits])).toEqual([]);
  });
});

describe('foldSignatureEvent', () => {
  it('parks a signing on prepare and releases it on abort', () => {
    const parked = foldSignatureEvent(loaded, {
      type: 'signatures.prepared',
      ...prepared('one'),
      field,
      origin,
    }) as SignatureRecord;
    expect(parked.pending).toEqual({ signingId: 'one', field });
    expect(parked.snapshot).toBe(snapshot);
    const released = foldSignatureEvent(parked, {
      type: 'signatures.cancelled',
      signingId: 'one',
      origin,
    });
    expect((released as SignatureRecord).pending).toBeNull();
    // Nothing parked: a cancel changes nothing.
    expect(
      foldSignatureEvent(loaded, { type: 'signatures.cancelled', signingId: 'one', origin }),
    ).toBe(loaded);
  });

  it('applies a completed signing: the sealed field, the protection, no parked signing', () => {
    const sealed = { ...unsigned, signed: true } as Signature;
    const protection = { ...snapshot.protection, judged: 'annotate' };
    const next = foldSignatureEvent({ snapshot, pending: { signingId: 'one', field } }, {
      type: 'signatures.completed',
      signingId: 'one',
      origin,
      status: 'completed',
      signature: sealed,
      protection,
    } as unknown as DocumentEvent) as SignatureRecord;
    expect(next.pending).toBeNull();
    expect(next.snapshot?.signatures).toEqual([sealed]);
    expect(next.snapshot?.protection).toEqual(protection);
  });

  it('reloads when the set of fields changes, and ignores other events', () => {
    const created = foldSignatureEvent(emptySignatureRecord(), {
      type: 'forms.created',
      origin,
    } as unknown as DocumentEvent);
    expect(created).toEqual(reload());
    expect(created).not.toEqual(reload({ pages: [] }));
    const edited = { type: 'annotations.created', origin } as unknown as DocumentEvent;
    expect(foldSignatureEvent(loaded, edited)).toBe(loaded);
  });
});
