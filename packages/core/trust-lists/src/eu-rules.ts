/**
 * Which records of a service on an EU trusted list vouch, for what, and when (ETSI TS 119 615,
 * clauses 4.4.4 and 4.6.4). One anchor for each dated record that counts, for the period from
 * its status's start to the next record's.
 */
import type { TrustUse } from '@embedpdf/core-signature';

import type { TrustServiceRecord, TrustServiceStatusRecord } from './snapshot';

const SERVICE_TYPE = 'http://uri.etsi.org/TrstSvc/Svctype/';
const STATUS = 'http://uri.etsi.org/TrstSvc/TrustedList/Svcstatus/';
const SERVICE_INFORMATION = 'http://uri.etsi.org/TrstSvc/TrustedList/SvcInfoExt/';

export const QUALIFIED_CERTIFICATES = `${SERVICE_TYPE}CA/QC`;
export const QUALIFIED_TIMESTAMPS = `${SERVICE_TYPE}TSA/QTST`;
export const GRANTED = `${STATUS}granted`;
export const FOR_SIGNATURES = `${SERVICE_INFORMATION}ForeSignatures`;
export const FOR_SEALS = `${SERVICE_INFORMATION}ForeSeals`;

/**
 * The moment the rules of Regulation (EU) No 910/2014 took over from those of Directive
 * 1999/93/EC: July 1 2016, in Brussels. A record in force before it names no purpose.
 */
export const REGULATION_APPLIES_FROM = '2016-06-30T22:00:00.000Z';

/**
 * The statuses under the Directive that count: under supervision, in cessation of supervision,
 * and accredited. Any other, one that says supervision or accreditation ended, a later status or
 * one this code doesn't know, doesn't.
 */
const COUNTED_BEFORE_REGULATION = new Set(
  ['undersupervision', 'supervisionincessation', 'accredited'].map(
    (status) => `${STATUS}${status}`,
  ),
);

/**
 * The statuses under the Directive that say supervision or accreditation ended: those the
 * procedure for qualified status names as not qualified before the moment.
 */
export const ENDED = new Set(
  ['supervisionceased', 'supervisionrevoked', 'accreditationceased', 'accreditationrevoked'].map(
    (status) => `${STATUS}${status}`,
  ),
);

export interface Period {
  from: string;
  until: string | null;
}

/** A record that vouches: for what, and in which periods. */
export interface CountingRecord {
  /** The record's place in the service's records: 0 is the current entry. */
  index: number;
  record: TrustServiceStatusRecord;
  use: TrustUse;
  periods: Period[];
}

/**
 * The records of `service` that vouch. A record with a restriction this version doesn't read
 * vouches for nobody: {@link unreadRecords} names it.
 */
export function countingRecords(service: TrustServiceRecord): CountingRecord[] {
  if (misorderedRecord(service)) return [];
  const counting: CountingRecord[] = [];
  service.records.forEach((record, index) => {
    if (record.notUnderstood.length > 0) return;
    // The list gives the current entry first, then its history, newest first.
    const until = index === 0 ? null : service.records[index - 1]!.from;
    // A history record that starts when the current entry does is never in force.
    if (until !== null && record.from >= until) return;
    if (record.type === QUALIFIED_CERTIFICATES) {
      const forSigning =
        record.additionalInformation.includes(FOR_SIGNATURES) ||
        record.additionalInformation.includes(FOR_SEALS);
      const periods = recordPeriods(record, until, record.status === GRANTED && forSigning);
      if (periods.length > 0) counting.push({ index, record, use: 'signatures', periods });
    } else if (record.type === QUALIFIED_TIMESTAMPS) {
      const periods = recordPeriods(record, until, record.status === GRANTED);
      if (periods.length > 0) counting.push({ index, record, use: 'timestamps', periods });
    }
  });
  return counting;
}

/**
 * When a record vouches, from its start up to `until`: before the Regulation applied, when its
 * status is one the Directive's rules count; after, when `countsAfter` says so. A qualified
 * certificate service counts after it when granted and for signatures or for seals, a
 * qualified timestamp service when granted. A record in force on both sides of that moment
 * counts for each side by that side's rule.
 */
function recordPeriods(
  record: TrustServiceStatusRecord,
  until: string | null,
  countsAfter: boolean,
): Period[] {
  const periods: Period[] = [];
  const cutoff = REGULATION_APPLIES_FROM;
  if (record.from < cutoff && COUNTED_BEFORE_REGULATION.has(record.status)) {
    periods.push({ from: record.from, until: until !== null && until < cutoff ? until : cutoff });
  }
  if ((until === null || until > cutoff) && countsAfter) {
    periods.push({ from: record.from > cutoff ? record.from : cutoff, until });
  }
  return periods;
}

/**
 * The first record of `service` out of order, or null. The list gives the current entry first,
 * then its history, newest first: a record that starts after the one above it, or a history
 * record that starts when the history record above it does, is out of order, and the service
 * vouches for nobody; its records are never sorted (ETSI TS 119 615, clause 4.3.4). The newest
 * history record may start when the current entry does: the current entry is then the one in
 * force, and that history record never is.
 */
export function misorderedRecord(service: TrustServiceRecord): TrustServiceStatusRecord | null {
  for (let index = 1; index < service.records.length; index++) {
    const record = service.records[index]!;
    const above = service.records[index - 1]!.from;
    if (record.from > above || (record.from === above && index > 1)) return record;
  }
  return null;
}

/** Whether `service` has a record of the kind that could vouch for `use`. */
export function couldVouchFor(service: TrustServiceRecord, use: TrustUse): boolean {
  const type = use === 'signatures' ? QUALIFIED_CERTIFICATES : QUALIFIED_TIMESTAMPS;
  return service.records.some((record) => record.type === type);
}

/**
 * The records of `service` that would vouch for `use` if this version read every restriction
 * they carry: each gives a gap when the service could matter to a check.
 */
export function unreadRecords(
  service: TrustServiceRecord,
  use: TrustUse,
): TrustServiceStatusRecord[] {
  const type = use === 'signatures' ? QUALIFIED_CERTIFICATES : QUALIFIED_TIMESTAMPS;
  return service.records.filter(
    (record) => record.notUnderstood.length > 0 && record.type === type,
  );
}
