import { describe, expect, test } from 'vitest';

import {
  countingRecords,
  misorderedRecord,
  REGULATION_APPLIES_FROM,
  unreadRecords,
} from '../src/eu-rules';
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
    'withdrawn',
    'granted',
    'somethingnew',
  ])('does not count when its status is %s', (status) => {
    expect(periods(service(record('2012-01-01', status)))).toEqual([]);
  });

  test.each(['undersupervision', 'accredited', 'supervisionincessation'])(
    'counts when its status is %s',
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
    // Granted and for signatures: from the moment on only, as granted is no status before it.
    expect(periods(service(record('2012-01-01', 'granted', { for: ['ForeSignatures'] })))).toEqual([
      ['signatures', [{ from: CUTOFF, until: null }]],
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

  test.each(['undersupervision', 'supervisionincessation', 'accredited'])(
    'a timestamp service counts for timestamps when its status is %s, up to that moment',
    (status) => {
      expect(periods(service(record('2012-01-01', status, { type: 'TSA/QTST' })))).toEqual([
        ['timestamps', [{ from: '2012-01-01T00:00:00.000Z', until: CUTOFF }]],
      ]);
    },
  );

  test.each(['supervisionceased', 'accreditationceased', 'withdrawn', 'granted'])(
    'a timestamp service does not count when its status is %s',
    (status) => {
      // Granted counts from the moment on, never before it.
      expect(periods(service(record('2012-01-01', status, { type: 'TSA/QTST' })))).toEqual(
        status === 'granted' ? [['timestamps', [{ from: CUTOFF, until: null }]]] : [],
      );
    },
  );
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

  test.each(['undersupervision', 'accredited', 'withdrawn'])(
    'a timestamp service does not count for timestamps when %s',
    (status) => {
      expect(periods(service(record('2017-01-01', status, { type: 'TSA/QTST' })))).toEqual([]);
    },
  );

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

describe('a history out of order', () => {
  const recordsOf = (...records: TrustServiceStatusRecord[]): TrustServiceRecord => ({
    provider: { names: [], tradeNames: [] },
    records,
  });

  test('gives no period at all, and is never sorted', () => {
    const value = recordsOf(
      record('2017-01-01', 'granted', { for: ['ForeSignatures'] }),
      record('2018-01-01', 'granted', { for: ['ForeSignatures'] }),
    );
    expect(periods(value)).toEqual([]);
    expect(misorderedRecord(value)?.from).toBe('2018-01-01T00:00:00.000Z');
  });

  test('two history records with the same start give no period at all', () => {
    const value = recordsOf(
      record('2019-01-01', 'granted', { for: ['ForeSignatures'] }),
      record('2018-01-01', 'granted', { for: ['ForeSignatures'] }),
      record('2018-01-01', 'withdrawn'),
    );
    expect(periods(value)).toEqual([]);
    expect(misorderedRecord(value)?.status).toBe(`${STATUS}withdrawn`);
  });

  test('the newest history record may start when the current entry does, and is never in force', () => {
    const value = recordsOf(
      record('2018-01-01', 'granted', { for: ['ForeSignatures'] }),
      record('2018-01-01', 'granted', { for: ['ForeSeals'] }),
      record('2010-01-01', 'undersupervision'),
    );
    expect(misorderedRecord(value)).toBeNull();
    expect(periods(value)).toEqual([
      ['signatures', [{ from: '2018-01-01T00:00:00.000Z', until: null }]],
      ['signatures', [{ from: '2010-01-01T00:00:00.000Z', until: CUTOFF }]],
    ]);
  });

  test('newest first is in order', () => {
    const value = service(
      record('2017-01-01', 'granted', { for: ['ForeSignatures'] }),
      record('2018-01-01', 'withdrawn'),
    );
    expect(misorderedRecord(value)).toBeNull();
    expect(periods(value)).toEqual([
      ['signatures', [{ from: '2017-01-01T00:00:00.000Z', until: '2018-01-01T00:00:00.000Z' }]],
    ]);
  });
});
