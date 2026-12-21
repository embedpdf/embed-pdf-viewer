import { describe, expect, test } from 'vitest';

import { countingRecords, REGULATION_APPLIES_FROM, unreadRecords } from '../src/eu-rules';
import type { TrustServiceRecord, TrustServiceStatusRecord } from '../src/snapshot';

const TYPE = 'http://uri.etsi.org/TrstSvc/Svctype/';
const STATUS = 'http://uri.etsi.org/TrstSvc/TrustedList/Svcstatus/';
const INFO = 'http://uri.etsi.org/TrstSvc/TrustedList/SvcInfoExt/';
const CUTOFF = REGULATION_APPLIES_FROM;

/** A dated record; `for` names the purposes the list gives it. */
function record(
  from: string,
  status: string,
  options: { type?: string; for?: string[]; notUnderstood?: string[] } = {},
): TrustServiceStatusRecord {
  return {
    type: `${TYPE}${options.type ?? 'CA/QC'}`,
    names: [{ lang: 'en', value: 'A service' }],
    status: `${STATUS}${status}`,
    from: new Date(from).toISOString(),
    identity: { certificates: [], subjectNames: [], keyIdentifiers: [] },
    additionalInformation: (options.for ?? []).map((purpose) => `${INFO}${purpose}`),
    qualifications: [],
    expiredCertsRevocationInfo: null,
    notUnderstood: options.notUnderstood ?? [],
  };
}

/** A service with its records given oldest first, as people read them. */
const service = (...records: TrustServiceStatusRecord[]): TrustServiceRecord => ({
  provider: { names: [{ lang: 'en', value: 'A provider' }], tradeNames: [] },
  records: [...records].reverse(),
});

const periods = (value: TrustServiceRecord) =>
  countingRecords(value).map((counting) => [counting.use, counting.periods]);

describe('a record in force before July 1 2016', () => {
  test('counts for signatures without naming a purpose, up to that moment', () => {
    expect(
      periods(
        service(
          record('2010-01-01', 'undersupervision'),
          record('2016-07-01', 'granted', { for: ['ForeSignatures'] }),
        ),
      ),
    ).toEqual([
      ['signatures', [{ from: '2016-07-01T00:00:00.000Z', until: null }]],
      // Up to the moment, not to the next record: two hours in between count by neither.
      ['signatures', [{ from: '2010-01-01T00:00:00.000Z', until: CUTOFF }]],
    ]);
  });

  test.each([
    'supervisionceased',
    'supervisionrevoked',
    'accreditationceased',
    'accreditationrevoked',
  ])('does not count when its status is %s', (status) => {
    expect(periods(service(record('2012-01-01', status)))).toEqual([]);
  });

  test.each(['undersupervision', 'accredited', 'supervisionincessation', 'granted', 'withdrawn'])(
    'counts with any other status, such as %s',
    (status) => {
      expect(
        periods(service(record('2012-01-01', status), record('2015-01-01', 'supervisionceased'))),
      ).toEqual([
        ['signatures', [{ from: '2012-01-01T00:00:00.000Z', until: '2015-01-01T00:00:00.000Z' }]],
      ]);
    },
  );

  test('still in force after that moment counts after it only by the rule after it', () => {
    // No purpose named: it counts up to the moment, and not after.
    expect(periods(service(record('2012-01-01', 'accredited')))).toEqual([
      ['signatures', [{ from: '2012-01-01T00:00:00.000Z', until: CUTOFF }]],
    ]);
    // Granted and for signatures: one period across the moment.
    expect(periods(service(record('2012-01-01', 'granted', { for: ['ForeSignatures'] })))).toEqual([
      ['signatures', [{ from: '2012-01-01T00:00:00.000Z', until: null }]],
    ]);
  });

  test('a minute before the moment counts; a minute after, the rule after it applies', () => {
    const before = new Date(Date.parse(CUTOFF) - 60_000).toISOString();
    const after = new Date(Date.parse(CUTOFF) + 60_000).toISOString();
    expect(periods(service(record(before, 'accredited')))).toEqual([
      ['signatures', [{ from: before, until: CUTOFF }]],
    ]);
    expect(periods(service(record(after, 'accredited')))).toEqual([]);
  });

  test('a timestamp service before that moment counts only when granted', () => {
    expect(periods(service(record('2012-01-01', 'accredited', { type: 'TSA/QTST' })))).toEqual([]);
  });
});

describe('a record in force after July 1 2016', () => {
  test('counts for signatures when it is granted and for signatures or for seals', () => {
    expect(periods(service(record('2017-01-01', 'granted', { for: ['ForeSeals'] })))).toEqual([
      ['signatures', [{ from: '2017-01-01T00:00:00.000Z', until: null }]],
    ]);
  });

  test('only for websites does not count', () => {
    expect(
      periods(service(record('2017-01-01', 'granted', { for: ['ForWebSiteAuthentication'] }))),
    ).toEqual([]);
  });

  test('naming no purpose does not count, also for a certificate issued before', () => {
    expect(periods(service(record('2017-01-01', 'granted')))).toEqual([]);
  });

  test('withdrawn does not count, and ends the record before it', () => {
    expect(
      periods(
        service(
          record('2017-01-01', 'granted', { for: ['ForeSignatures'] }),
          record('2020-01-01', 'withdrawn', { for: ['ForeSignatures'] }),
        ),
      ),
    ).toEqual([
      ['signatures', [{ from: '2017-01-01T00:00:00.000Z', until: '2020-01-01T00:00:00.000Z' }]],
    ]);
  });

  test('a timestamp service counts for timestamps when granted', () => {
    expect(periods(service(record('2017-01-01', 'granted', { type: 'TSA/QTST' })))).toEqual([
      ['timestamps', [{ from: '2017-01-01T00:00:00.000Z', until: null }]],
    ]);
  });

  test('a service of another type gives nothing', () => {
    expect(
      periods(
        service(record('2017-01-01', 'granted', { type: 'CA/PKC', for: ['ForeSignatures'] })),
      ),
    ).toEqual([]);
  });
});

describe('a record with a restriction this version does not read', () => {
  test('vouches for nobody, and is named so a check can say so', () => {
    const value = service(
      record('2017-01-01', 'granted', { for: ['ForeSignatures'], notUnderstood: ['Unknown'] }),
    );
    expect(periods(value)).toEqual([]);
    expect(unreadRecords(value, 'signatures')).toHaveLength(1);
    expect(unreadRecords(value, 'timestamps')).toHaveLength(0);
  });
});

describe('records out of order', () => {
  test('a record that starts after the one after it gives no period', () => {
    const value: TrustServiceRecord = {
      provider: { names: [], tradeNames: [] },
      records: [
        record('2017-01-01', 'granted', { for: ['ForeSignatures'] }),
        record('2018-01-01', 'granted', { for: ['ForeSignatures'] }),
      ],
    };
    expect(periods(value)).toEqual([
      ['signatures', [{ from: '2017-01-01T00:00:00.000Z', until: null }]],
    ]);
  });
});
