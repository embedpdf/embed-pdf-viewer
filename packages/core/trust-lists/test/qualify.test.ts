/**
 * Qualified status by the EU's procedure (ETSI TS 119 615, clauses 4.3 to 4.7), from test lists
 * in the real shape: every cell of Tables 1 to 7, the qualifier sets no record may give, both
 * sides of July 1 2016, the two times, and how a certificate matches a service.
 */
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  createTestCertificateAuthority,
  createTestTimestampAuthority,
  type AuthorityQualificationAnswer,
  type QualificationRequest,
  type QualifiedStatus,
  type SignerQualificationAnswer,
  type TestCertificateAuthority,
  type TestQcStatements,
  type TrustPort,
} from '@embedpdf/core-signature';

import { trustList } from '../src';
import { oidIn, selects, unreadIdentifiers } from '../src/criteria';
import { euTrustedLists, readEuTrustedLists } from '../src/eu';
import { LIST_OF_LISTS_TYPE, NATIONAL_LIST_TYPE } from '../src/eu/read-list';
import {
  createTestListSigner,
  createTestTrustList,
  testTrustListOf,
  writeTestList,
  type TestCriteria,
  type TestQualification,
  type TestTrustedService,
  type TestTrustedServiceRecord,
} from '../src/eu/test-list';
import { qualifiedFactsOf, type QualifiedFacts } from '../src/qualified-facts';
import type { TrustListSnapshot, TrustServiceCriteria } from '../src/snapshot';

type Kind = 'signatures' | 'seals' | 'websites';
const FOR_KIND = {
  signatures: 'forSignatures',
  seals: 'forSeals',
  websites: 'forWebsites',
} as const;
const TYPE_QUALIFIER = {
  signatures: 'QCForESig',
  seals: 'QCForESeal',
  websites: 'QCForWSA',
} as const;
const STATUS = { Q: 'qualified', N: 'not-qualified', I: 'unknown' } as const;

let authority: TestCertificateAuthority;

beforeAll(async () => {
  authority = await createTestCertificateAuthority({
    country: 'EE',
    organization: 'Test provider',
  });
});

const qualified = (overrides: Partial<TestTrustedService> = {}): TestTrustedService => ({
  country: 'EE',
  provider: 'Test provider',
  name: 'Qualified certificates',
  type: 'CA/QC',
  certificate: authority.certificate,
  ...overrides,
});

/** A record from 2016-07-01 for `kinds`, saying `qualifications`. */
const record = (
  kinds: readonly Kind[],
  qualifications: readonly TestQualification[] = [],
  overrides: Partial<TestTrustedServiceRecord> = {},
): TestTrustedServiceRecord => ({
  from: '2016-07-01T00:00:00Z',
  for: kinds,
  qualifications,
  ...overrides,
});

async function portOver(services: TestTrustedService[]): Promise<TrustPort> {
  const lists = await createTestTrustList({ services });
  return euTrustedLists({ fetch: lists.fetch, publishers: lists.publishers });
}

async function askSigner(
  port: TrustPort,
  certificate: Uint8Array,
  request: Partial<QualificationRequest> = {},
): Promise<SignerQualificationAnswer> {
  const answer = await port.qualification!({
    use: 'signatures',
    at: new Date().toISOString(),
    atKind: 'now',
    check: {},
    certificate,
    candidates: [],
    stampedAt: null,
    ...request,
  });
  if (answer.use !== 'signatures') throw new Error('a timestamp answer for a signer');
  return answer;
}

const signer = (qcStatements: TestQcStatements, policies?: string[]) =>
  authority.issueSigner({
    algorithm: 'ECDSA',
    qcStatements,
    ...(policies ? { policies } : {}),
  });

// ---------------------------------------------------------------------------------------------
// Tables 1 to 3 (clause 4.4.4), every cell as the standard prints it

/** The rows: what the certificate states. Row 1 stands for two cases, each tested. */
const ROWS: readonly [string, TestQcStatements][] = [
  ['QcCompliance', { compliance: true }],
  ['QcCompliance + QcType 1', { compliance: true, types: ['signatures'] }],
  ['QcCompliance + QcType 2', { compliance: true, types: ['seals'] }],
  ['QcCompliance + QcType 3', { compliance: true, types: ['websites'] }],
  ['QcCompliance + QcType 1 & 2', { compliance: true, types: ['signatures', 'seals'] }],
  ['QcCompliance + QcType 1 & 3', { compliance: true, types: ['signatures', 'websites'] }],
  ['QcCompliance + QcType 2 & 3', { compliance: true, types: ['seals', 'websites'] }],
  [
    'QcCompliance + QcType 1 & 2 & 3',
    { compliance: true, types: ['signatures', 'seals', 'websites'] },
  ],
  ['no QcCompliance and no QcType', {}],
  ['no QcCompliance + QcType 1', { types: ['signatures'] }],
  ['no QcCompliance + QcType 2', { types: ['seals'] }],
  ['no QcCompliance + QcType 3', { types: ['websites'] }],
  ['no QcCompliance + QcType 1 & 2', { types: ['signatures', 'seals'] }],
  ['no QcCompliance + QcType 1 & 3', { types: ['signatures', 'websites'] }],
  ['no QcCompliance + QcType 2 & 3', { types: ['seals', 'websites'] }],
  ['no QcCompliance + QcType 1 & 2 & 3', { types: ['signatures', 'seals', 'websites'] }],
];

/**
 * The cells, a row of each table on a line, in the standard's columns: none of the three
 * qualifiers, `NotQualified` (with or without the type qualifier), `QCStatement`, the type
 * qualifier, `QCStatement` with the type qualifier. Q qualified, N not, I can't be told. Row 1
 * of the standard is the first two lines.
 */
const TABLES: Readonly<Record<Kind, readonly string[]>> = {
  // Table 1: QC-For-eSig determination.
  signatures: [
    'Q N Q Q Q',
    'Q N Q Q Q',
    'N N N Q Q',
    'N N N Q Q',
    'I N I Q Q',
    'I N I Q Q',
    'N N N Q Q',
    'I N I Q Q',
    'N N I N Q',
    'N N Q N Q',
    'N N N N Q',
    'N N N N Q',
    'N N I N Q',
    'N N I N Q',
    'N N N N Q',
    'N N I N Q',
  ],
  // Table 2: QC-For-eSeal determination.
  seals: [
    'N N N Q Q',
    'N N N Q Q',
    'Q N Q Q Q',
    'N N N Q Q',
    'I N I Q Q',
    'N N N Q Q',
    'I N I Q Q',
    'I N I Q Q',
    'N N I N Q',
    'N N N N Q',
    'N N Q N Q',
    'N N N N Q',
    'N N I N Q',
    'N N N N Q',
    'N N I N Q',
    'N N I N Q',
  ],
  // Table 3: QC-For-WebSiteAuthentication determination.
  websites: [
    'N N N Q Q',
    'N N N Q Q',
    'N N N Q Q',
    'Q N Q Q Q',
    'N N N Q Q',
    'I N I Q Q',
    'I N I Q Q',
    'I N I Q Q',
    'N N I N Q',
    'N N N N Q',
    'N N N N Q',
    'N N Q N Q',
    'N N N N Q',
    'N N I N Q',
    'N N I N Q',
    'N N I N Q',
  ],
};

/** The columns' qualifiers, with `NotQualified` tested with and without the type qualifier. */
const columns = (kind: Kind): readonly { name: string; qualifiers: string[]; cell: number }[] => [
  { name: 'none', qualifiers: [], cell: 0 },
  { name: 'NotQualified', qualifiers: ['NotQualified'], cell: 1 },
  {
    name: `NotQualified + ${TYPE_QUALIFIER[kind]}`,
    qualifiers: ['NotQualified', TYPE_QUALIFIER[kind]],
    cell: 1,
  },
  { name: 'QCStatement', qualifiers: ['QCStatement'], cell: 2 },
  { name: TYPE_QUALIFIER[kind], qualifiers: [TYPE_QUALIFIER[kind]], cell: 3 },
  {
    name: `QCStatement + ${TYPE_QUALIFIER[kind]}`,
    qualifiers: ['QCStatement', TYPE_QUALIFIER[kind]],
    cell: 4,
  },
];

describe('Tables 1 to 3: the certificate and the qualifiers, for each kind', () => {
  const certificates: Uint8Array[] = [];
  beforeAll(async () => {
    for (const [, statements] of ROWS) certificates.push((await signer(statements)).certificate);
  });

  for (const kind of ['signatures', 'seals', 'websites'] as const) {
    for (const column of columns(kind)) {
      test(`${kind}, the record saying ${column.name}`, async () => {
        const port = await portOver([
          qualified({
            records: [
              record(
                [kind],
                column.qualifiers.length > 0 ? [{ qualifiers: column.qualifiers }] : [],
              ),
            ],
          }),
        ]);
        const got: string[] = [];
        const expected: string[] = [];
        for (const [index, [row]] of ROWS.entries()) {
          const answer = await askSigner(port, certificates[index]!);
          const cell = TABLES[kind][index]!.split(' ')[column.cell] as keyof typeof STATUS;
          got.push(`${row}: ${answer.certificate[FOR_KIND[kind]]}`);
          expected.push(`${row}: ${STATUS[cell]}`);
        }
        expect(got).toEqual(expected);
      });
    }
  }
});

// ---------------------------------------------------------------------------------------------
// What the procedure adds to the tables

describe('qualifiers no record may give together', () => {
  const contradictions: readonly [Kind, string[]][] = [
    ['signatures', ['QCForESeal']],
    ['signatures', ['QCForWSA']],
    ['signatures', ['NotQualified', 'QCStatement']],
    ['signatures', ['QCForLegalPerson']],
    ['seals', ['QCForESig']],
    ['seals', ['QCForWSA']],
    ['seals', ['NotQualified', 'QCStatement']],
    ['websites', ['QCForESig']],
    ['websites', ['QCForESeal']],
    ['websites', ['NotQualified', 'QCStatement']],
  ];
  for (const [kind, qualifiers] of contradictions) {
    test(`${kind}: ${qualifiers.join(' with ')}`, async () => {
      const certificate = (await signer({ compliance: true, types: [kind] })).certificate;
      const port = await portOver([qualified({ records: [record([kind], [{ qualifiers }])] })]);
      const answer = await askSigner(port, certificate);
      expect(answer.certificate[FOR_KIND[kind]]).toBe('unknown');
      if (kind !== 'websites') expect(answer.problem).toBe('list-inconsistent');
    });
  }

  test('a legal person is no contradiction for a seal', async () => {
    const certificate = (await signer({ compliance: true, types: ['seals'] })).certificate;
    const port = await portOver([
      qualified({ records: [record(['seals'], [{ qualifiers: ['QCForLegalPerson'] }])] }),
    ]);
    expect((await askSigner(port, certificate)).certificate.forSeals).toBe('qualified');
  });
});

describe('Table 4: one kind at most', () => {
  test('qualified for two kinds at once: undecided for both', async () => {
    const certificate = (await signer({ compliance: true })).certificate;
    const port = await portOver([
      qualified({
        name: 'For signatures',
        records: [record(['signatures'], [{ qualifiers: ['QCForESig'] }])],
      }),
      qualified({
        name: 'For seals',
        records: [record(['seals'], [{ qualifiers: ['QCForESeal'] }])],
      }),
    ]);
    const answer = await askSigner(port, certificate);
    expect(answer).toMatchObject({
      certificate: { forSignatures: 'unknown', forSeals: 'unknown', forWebsites: 'not-qualified' },
      device: null,
      problem: 'kinds-conflict',
    });
  });

  test('qualified for one, undecided for another: the qualified one stands, with a warning', async () => {
    const certificate = (
      await signer({ compliance: true, types: ['signatures', 'seals'], qscd: true })
    ).certificate;
    const port = await portOver([
      qualified({
        name: 'For signatures',
        records: [record(['signatures'], [{ qualifiers: ['QCForESig'] }])],
      }),
      qualified({
        name: 'For seals',
        records: [record(['seals'], [{ qualifiers: ['QCStatement'] }])],
      }),
    ]);
    const answer = await askSigner(port, certificate);
    expect(answer).toMatchObject({
      certificate: { forSignatures: 'qualified', forSeals: 'unknown' },
      problem: null,
    });
    expect(answer.warnings).toEqual(expect.arrayContaining(['kind-unknown', 'several-types']));
  });

  test("a type this version can't read: undecided, unless the record names the kind", async () => {
    const UNKNOWN_TYPE = '0.4.0.1862.1.6.9';
    const both = (await signer({ compliance: true, types: ['signatures', UNKNOWN_TYPE] }))
      .certificate;
    const alone = (await signer({ compliance: true, types: [UNKNOWN_TYPE] })).certificate;
    const plain = await portOver([qualified({ records: [record(['signatures', 'seals'])] })]);
    for (const certificate of [both, alone]) {
      expect(await askSigner(plain, certificate)).toMatchObject({
        certificate: { forSignatures: 'unknown', forSeals: 'unknown' },
        problem: 'certificate-inconsistent',
      });
    }
    const named = await portOver([
      qualified({ records: [record(['signatures'], [{ qualifiers: ['QCForESig'] }])] }),
    ]);
    expect((await askSigner(named, both)).certificate.forSignatures).toBe('qualified');
  });

  test('one kind in the certificate: no warning', async () => {
    const certificate = (await signer({ compliance: true, types: ['signatures'] })).certificate;
    const port = await portOver([qualified({ records: [record(['signatures', 'seals'])] })]);
    const answer = await askSigner(port, certificate);
    expect(answer.certificate).toMatchObject({
      forSignatures: 'qualified',
      forSeals: 'not-qualified',
    });
    expect(answer.warnings).toEqual([]);
  });
});

describe('Table 7: the device, under the Regulation', () => {
  // Rows: the certificate states QcSSCD, or doesn't. Columns: QCWithQSCD or
  // QCQSCDManagedOnBehalf; QCQSCDStatusAsInCert or no indication; QCNoQSCD.
  const TABLE_7 = { stated: 'Y Y N', notStated: 'Y N N' };
  const columnsOf: readonly [string[], number][] = [
    [['QCWithQSCD'], 0],
    [['QCQSCDManagedOnBehalf'], 0],
    [['QCQSCDStatusAsInCert'], 1],
    [[], 1],
    [['QCNoQSCD'], 2],
    // The Directive's qualifier beside the Regulation's that says the same.
    [['QCWithSSCD', 'QCWithQSCD'], 0],
    [['QCNoSSCD', 'QCNoQSCD'], 2],
  ];
  const DEVICE = { Y: 'qualified', N: 'not-qualified' } as const;

  for (const [qualifiers, column] of columnsOf) {
    test(`the record saying ${qualifiers.join(' with ') || 'nothing'}`, async () => {
      const port = await portOver([
        qualified({ records: [record(['signatures'], [{ qualifiers }])] }),
      ]);
      for (const [row, qscd] of [
        ['stated', true],
        ['notStated', false],
      ] as const) {
        const certificate = (await signer({ compliance: true, types: ['signatures'], qscd }))
          .certificate;
        const answer = await askSigner(port, certificate);
        const cell = TABLE_7[row].split(' ')[column] as keyof typeof DEVICE;
        expect([row, answer.device]).toEqual([row, DEVICE[cell]]);
      }
    });
  }

  const contradictions = [
    ['QCWithSSCD'],
    ['QCNoSSCD'],
    ['QCWithQSCD', 'QCNoQSCD'],
    ['QCQSCDManagedOnBehalf', 'QCNoQSCD'],
    ['QCQSCDStatusAsInCert', 'QCWithQSCD'],
    ['QCQSCDStatusAsInCert', 'QCNoQSCD'],
    ['QCQSCDStatusAsInCert', 'QCQSCDManagedOnBehalf'],
  ];
  for (const qualifiers of contradictions) {
    test(`undecided: ${qualifiers.join(' with ')}`, async () => {
      const port = await portOver([
        qualified({ records: [record(['signatures'], [{ qualifiers }])] }),
      ]);
      const certificate = (await signer({ compliance: true, types: ['signatures'], qscd: true }))
        .certificate;
      expect(await askSigner(port, certificate)).toMatchObject({
        certificate: { forSignatures: 'qualified' },
        device: 'unknown',
        problem: 'list-inconsistent',
      });
    });
  }

  test("a seal's device, from the records for seals", async () => {
    const port = await portOver([
      qualified({
        name: 'For signatures',
        records: [record(['signatures'], [{ qualifiers: ['QCNoQSCD'] }])],
      }),
      qualified({
        name: 'For seals',
        records: [record(['seals'], [{ qualifiers: ['QCWithQSCD'] }])],
      }),
    ]);
    const certificate = (await signer({ compliance: true, types: ['seals'] })).certificate;
    expect(await askSigner(port, certificate)).toMatchObject({
      certificate: { forSeals: 'qualified', forSignatures: 'not-qualified' },
      device: 'qualified',
    });
  });

  test('qualified only for websites: no device', async () => {
    const port = await portOver([qualified({ records: [record(['websites'])] })]);
    const certificate = (await signer({ compliance: true, types: ['websites'] })).certificate;
    expect(await askSigner(port, certificate)).toMatchObject({
      certificate: { forWebsites: 'qualified', forSignatures: 'not-qualified' },
      device: null,
      problem: 'not-granted',
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Before July 1 2016: the Directive (Table 5, Table 6)

describe('before July 1 2016', () => {
  const BEFORE = '2016-05-01T00:00:00.000Z';
  const AFTER = '2016-09-01T00:00:00.000Z';
  const QCP = '0.4.0.1456.1.2';
  const QCP_PLUS = '0.4.0.1456.1.1';
  let early: TestCertificateAuthority;
  beforeAll(async () => {
    // Its certificates start on 2016-02-29 and end on 2017-03-01.
    early = await createTestCertificateAuthority({
      country: 'EE',
      organization: 'Test provider',
      now: () => new Date('2016-03-01T00:00:00Z'),
    });
  });
  const earlySigner = (qcStatements: TestQcStatements, policies?: string[]) =>
    early.issueSigner({ algorithm: 'ECDSA', qcStatements, ...(policies ? { policies } : {}) });
  const underSupervision = (
    qualifications: readonly TestQualification[] = [],
  ): TestTrustedServiceRecord => ({
    from: '2010-01-01T00:00:00Z',
    status: 'undersupervision',
    for: [],
    qualifications,
  });
  const earlyService = (records: TestTrustedServiceRecord[]) =>
    qualified({ certificate: early.certificate, records });

  // Rows: what the certificate states. Columns: neither qualifier, NotQualified, QCStatement.
  const TABLE_5: readonly [string, TestQcStatements, string[], string][] = [
    ['QcCompliance', { compliance: true }, [], 'Q N Q'],
    ['QCP', {}, [QCP], 'Q N Q'],
    ['QCP+', {}, [QCP_PLUS], 'Q N Q'],
    ['QcCompliance with QCP+', { compliance: true }, [QCP_PLUS], 'Q N Q'],
    ['none', {}, [], 'N N Q'],
  ];

  for (const [column, qualifiers] of [
    [0, []],
    [1, ['NotQualified']],
    [2, ['QCStatement']],
  ] as const) {
    test(`Table 5, the record saying ${qualifiers.join('') || 'nothing'}`, async () => {
      const port = await portOver([
        earlyService([
          underSupervision(qualifiers.length ? [{ qualifiers: [...qualifiers] }] : []),
        ]),
      ]);
      for (const [row, statements, policies, cells] of TABLE_5) {
        const certificate = (await earlySigner(statements, policies)).certificate;
        const answer = await askSigner(port, certificate, { at: BEFORE });
        const cell = cells.split(' ')[column] as keyof typeof STATUS;
        expect([row, answer.certificate.forSignatures]).toEqual([row, STATUS[cell]]);
        // The Directive knew no qualified seals or website certificates.
        expect(answer.certificate.forSeals).toBe('not-qualified');
        expect(answer.certificate.forWebsites).toBe('not-qualified');
      }
    });
  }

  test("a type the Directive didn't know, or both qualifiers: undecided", async () => {
    const certificate = (await earlySigner({ compliance: true })).certificate;
    for (const qualifiers of [['QCForESeal'], ['QCForWSA'], ['NotQualified', 'QCStatement']]) {
      const port = await portOver([earlyService([underSupervision([{ qualifiers }])])]);
      expect(await askSigner(port, certificate, { at: BEFORE })).toMatchObject({
        certificate: { forSignatures: 'unknown' },
        problem: 'list-inconsistent',
      });
    }
  });

  test('supervision or accreditation that ended: not qualified', async () => {
    const certificate = (await earlySigner({ compliance: true })).certificate;
    for (const status of [
      'supervisionceased',
      'supervisionrevoked',
      'accreditationceased',
      'accreditationrevoked',
    ]) {
      const port = await portOver([
        earlyService([{ from: '2010-01-01T00:00:00Z', status, for: [] }]),
      ]);
      expect([
        status,
        (await askSigner(port, certificate, { at: BEFORE })).certificate.forSignatures,
      ]).toEqual([status, 'not-qualified']);
    }
    // Accredited, or in cessation, still is.
    for (const status of ['accredited', 'supervisionincessation']) {
      const port = await portOver([
        earlyService([{ from: '2010-01-01T00:00:00Z', status, for: [] }]),
      ]);
      expect([
        status,
        (await askSigner(port, certificate, { at: BEFORE })).certificate.forSignatures,
      ]).toEqual([status, 'qualified']);
    }
  });

  test('judged after: the record in force then must be granted for signatures', async () => {
    const certificate = (await earlySigner({ compliance: true, qscd: true })).certificate;
    const granted = await portOver([earlyService([underSupervision(), record(['signatures'])])]);
    expect(await askSigner(granted, certificate, { at: AFTER })).toMatchObject({
      certificate: {
        forSignatures: 'qualified',
        whenJudged: { at: AFTER, forSignatures: 'qualified' },
        whenIssued: { forSignatures: 'qualified' },
      },
      device: 'qualified',
    });

    // Only for seals then, or withdrawn: not qualified when judged, qualified when issued.
    for (const later of [record(['seals']), record(['signatures'], [], { status: 'withdrawn' })]) {
      const port = await portOver([earlyService([underSupervision(), later])]);
      expect(await askSigner(port, certificate, { at: AFTER })).toMatchObject({
        certificate: {
          forSignatures: 'unknown',
          whenJudged: { forSignatures: 'not-qualified' },
          whenIssued: { forSignatures: 'qualified' },
        },
        problem: 'times-disagree',
      });
    }
  });

  test("judged after, the Directive's rules still judge it: its policy QCP counts", async () => {
    // Under the Regulation's rules, a certificate without QcCompliance would not be qualified.
    const certificate = (await earlySigner({}, [QCP])).certificate;
    const port = await portOver([earlyService([underSupervision(), record(['signatures'])])]);
    expect((await askSigner(port, certificate, { at: AFTER })).certificate).toMatchObject({
      forSignatures: 'qualified',
      whenJudged: { forSignatures: 'qualified' },
    });
  });

  test("judged after, the device counts every matching record's qualifiers", async () => {
    // Without QcSSCD, only the record that isn't for signatures says the key is in a device.
    const certificate = (await earlySigner({ compliance: true })).certificate;
    const port = await portOver([
      earlyService([underSupervision(), record(['signatures'])]),
      qualified({
        name: 'Devices',
        certificate: early.certificate,
        records: [underSupervision(), record([], [{ qualifiers: ['QCWithQSCD'] }])],
      }),
    ]);
    expect(await askSigner(port, certificate, { at: AFTER })).toMatchObject({
      certificate: { forSignatures: 'qualified' },
      device: 'qualified',
    });
  });

  test("a certificate issued since: the Regulation's rules, both times", async () => {
    const certificate = (await signer({ compliance: true, types: ['seals'] })).certificate;
    const port = await portOver([qualified({ records: [record(['seals'])] })]);
    expect((await askSigner(port, certificate)).certificate).toMatchObject({
      forSeals: 'qualified',
      forSignatures: 'not-qualified',
    });
  });

  test('Table 6: the device under the Directive', async () => {
    // Rows: QcSSCD or QCP+ stated, or neither. Columns: QCWithSSCD; QCSSCDStatusAsInCert or no
    // indication; QCNoSSCD.
    const TABLE_6 = { stated: 'Y Y N', notStated: 'Y N N' };
    const DEVICE = { Y: 'qualified', N: 'not-qualified' } as const;
    const stated = [
      (await earlySigner({ compliance: true, qscd: true })).certificate,
      (await earlySigner({ compliance: true }, [QCP_PLUS])).certificate,
    ];
    const notStated = (await earlySigner({ compliance: true }, [QCP])).certificate;
    for (const [qualifiers, column] of [
      [['QCWithSSCD'], 0],
      [['QCSSCDStatusAsInCert'], 1],
      [[], 1],
      [['QCNoSSCD'], 2],
    ] as const) {
      const port = await portOver([
        earlyService([
          underSupervision(qualifiers.length ? [{ qualifiers: [...qualifiers] }] : []),
        ]),
      ]);
      for (const certificate of stated) {
        const cell = TABLE_6.stated.split(' ')[column] as keyof typeof DEVICE;
        expect([qualifiers, (await askSigner(port, certificate, { at: BEFORE })).device]).toEqual([
          qualifiers,
          DEVICE[cell],
        ]);
      }
      const cell = TABLE_6.notStated.split(' ')[column] as keyof typeof DEVICE;
      expect([qualifiers, (await askSigner(port, notStated, { at: BEFORE })).device]).toEqual([
        qualifiers,
        DEVICE[cell],
      ]);
    }
    for (const qualifiers of [
      ['QCWithSSCD', 'QCNoSSCD'],
      ['QCSSCDStatusAsInCert', 'QCWithSSCD'],
      ['QCSSCDStatusAsInCert', 'QCNoSSCD'],
    ]) {
      const port = await portOver([earlyService([underSupervision([{ qualifiers }])])]);
      expect(await askSigner(port, stated[0]!, { at: BEFORE })).toMatchObject({
        device: 'unknown',
        problem: 'list-inconsistent',
      });
    }
  });
});

describe('the two times', () => {
  test('withdrawn since the certificate was issued: undecided', async () => {
    const certificate = (await signer({ compliance: true, types: ['signatures'] })).certificate;
    const since = new Date(Date.now() - 12 * 3600 * 1000).toISOString();
    const port = await portOver([
      qualified({
        records: [
          record(['signatures']),
          record(['signatures'], [], { from: since, status: 'withdrawn' }),
        ],
      }),
    ]);
    const answer = await askSigner(port, certificate);
    expect(answer).toMatchObject({
      certificate: {
        forSignatures: 'unknown',
        whenJudged: { forSignatures: 'not-qualified' },
        whenIssued: { forSignatures: 'qualified' },
      },
      problem: 'times-disagree',
    });
    // Judged before the withdrawal, both agree.
    const before = new Date(Date.now() - 18 * 3600 * 1000).toISOString();
    expect((await askSigner(port, certificate, { at: before })).certificate.forSignatures).toBe(
      'qualified',
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Which services a certificate matches (clause 4.3)

describe('which services a certificate matches', () => {
  const plain = () => signer({ compliance: true, types: ['signatures'] });

  test('a service whose certificate ends its path, with the record in force then', async () => {
    const certificate = (await plain()).certificate;
    const port = await portOver([qualified({ records: [record(['signatures'])] })]);
    const answer = await askSigner(port, certificate);
    expect(answer.certificate.forSignatures).toBe('qualified');
    expect(answer.certificate.services).toMatchObject([
      {
        kind: 'eu-trusted-list',
        country: 'EE',
        provider: 'Test provider',
        service: 'Qualified certificates',
      },
    ]);
    // Before its first record, nothing is in force.
    const early = await portOver([
      qualified({ records: [record(['signatures'], [], { from: '2099-01-01T00:00:00Z' })] }),
    ]);
    expect(await askSigner(early, certificate)).toMatchObject({
      certificate: { forSignatures: 'not-qualified', services: [] },
      problem: 'not-listed',
    });
  });

  test("another authority's certificate, or another country's list: not listed", async () => {
    const certificate = (await plain()).certificate;
    const other = await createTestCertificateAuthority({ country: 'EE' });
    const port = await portOver([qualified({ certificate: other.certificate })]);
    expect(await askSigner(port, certificate)).toMatchObject({
      certificate: { forSignatures: 'not-qualified' },
      problem: 'not-listed',
    });
    // An authority with the same name and another key: no path from its certificate.
    const twin = await createTestCertificateAuthority({
      country: 'EE',
      organization: 'Test provider',
    });
    const twinPort = await portOver([qualified({ certificate: twin.certificate })]);
    expect(await askSigner(twinPort, certificate)).toMatchObject({ problem: 'not-listed' });
    const latvian = await createTestCertificateAuthority({ country: 'LV' });
    const signed = (await latvian.issueSigner({ algorithm: 'ECDSA' })).certificate;
    expect(await askSigner(port, signed)).toMatchObject({ problem: 'not-listed' });
    const nowhere = await createTestCertificateAuthority({});
    expect(
      await askSigner(port, (await nowhere.issueSigner({ algorithm: 'ECDSA' })).certificate),
    ).toMatchObject({ problem: 'not-listed' });
  });

  test("a service whose certificate has the certificate's own name and key", async () => {
    const own = await plain();
    const port = await portOver([
      qualified({ certificate: own.certificate, records: [record(['signatures'])] }),
    ]);
    expect((await askSigner(port, own.certificate)).certificate.forSignatures).toBe('qualified');
  });

  test('an authority the file leaves out, that the list gives: the record above it still counts', async () => {
    const root = await createTestCertificateAuthority({
      commonName: 'Root',
      country: 'EE',
      organization: 'Test provider',
    });
    const issuing = await root.issueAuthority({ country: 'EE', organization: 'Test provider' });
    const certificate = (
      await issuing.issueSigner({
        algorithm: 'ECDSA',
        qcStatements: { compliance: true, types: ['signatures'], qscd: true },
      })
    ).certificate;
    const rootRecords = {
      'says NotQualified': [record(['signatures'], [{ qualifiers: ['NotQualified'] }])],
      'is withdrawn': [record(['signatures'], [], { status: 'withdrawn' })],
    };
    for (const [label, records] of Object.entries(rootRecords)) {
      const port = await portOver([
        qualified({ name: 'Root service', certificate: root.certificate, records }),
        qualified({
          name: 'Issuing service',
          certificate: issuing.certificate,
          records: [record(['signatures'])],
        }),
      ]);
      const at = new Date().toISOString();
      const carried = await askSigner(port, certificate, {
        at,
        candidates: [issuing.certificate, root.certificate],
      });
      const leftOut = await askSigner(port, certificate, { at, candidates: [] });
      expect(carried.certificate.forSignatures, label).not.toBe('qualified');
      const decided = (answer: SignerQualificationAnswer) => ({
        ...answer.certificate,
        services: answer.certificate.services
          .map((each) => ('service' in each ? each.service : each.name))
          .sort(),
        device: answer.device,
        problem: answer.problem,
      });
      expect(decided(leftOut), label).toEqual(decided(carried));
      expect(decided(leftOut).services).toEqual(['Issuing service', 'Root service']);
    }
  });

  test('a withdrawn service: not granted', async () => {
    const certificate = (await plain()).certificate;
    const port = await portOver([
      qualified({ records: [record(['signatures'], [], { status: 'withdrawn' })] }),
    ]);
    expect(await askSigner(port, certificate)).toMatchObject({
      certificate: { forSignatures: 'not-qualified' },
      problem: 'not-granted',
    });
  });

  test('two services with the same status: a warning; with two statuses: undecided', async () => {
    const certificate = (await plain()).certificate;
    const twice = await portOver([
      qualified({ records: [record(['signatures'])] }),
      qualified({ name: 'Again', records: [record(['signatures'])] }),
    ]);
    const answer = await askSigner(twice, certificate);
    expect(answer.certificate.forSignatures).toBe('qualified');
    expect(answer.certificate.services).toHaveLength(2);
    expect(answer.warnings).toContain('service-listed-twice');

    const differing = await portOver([
      qualified({ records: [record(['signatures'])] }),
      qualified({ name: 'Again', records: [record(['signatures'], [], { status: 'withdrawn' })] }),
    ]);
    expect(await askSigner(differing, certificate)).toMatchObject({
      certificate: { forSignatures: 'unknown' },
      problem: 'list-inconsistent',
    });
  });

  test('two providers: undecided', async () => {
    const certificate = (await plain()).certificate;
    const port = await portOver([
      qualified({ records: [record(['signatures'])] }),
      qualified({ provider: 'Another provider', records: [record(['signatures'])] }),
    ]);
    expect(await askSigner(port, certificate)).toMatchObject({
      certificate: { forSignatures: 'unknown' },
      problem: 'list-inconsistent',
    });
  });

  test('a history out of order: undecided', async () => {
    const certificate = (await plain()).certificate;
    const port = await portOver([
      qualified({
        records: [
          record(['signatures'], [], { from: '2020-01-01T00:00:00Z' }),
          record(['signatures'], [], { from: '2018-01-01T00:00:00Z' }),
        ],
      }),
    ]);
    expect(await askSigner(port, certificate)).toMatchObject({
      certificate: { forSignatures: 'unknown' },
      problem: 'list-inconsistent',
    });
  });

  describe("a listed certificate this version can't read", () => {
    const unreadable = (type: TestTrustedService['type']): TestTrustedService => ({
      country: 'EE',
      provider: 'Another provider',
      name: 'Unreadable',
      type,
      certificate: new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x07]),
    });

    test('in a service of the kind asked: undecided, beside a service that answers', async () => {
      const certificate = (await signer({ compliance: true, qscd: true })).certificate;
      const port = await portOver([qualified(), unreadable('CA/QC')]);
      expect(await askSigner(port, certificate)).toMatchObject({
        certificate: { forSignatures: 'unknown', forSeals: 'unknown', forWebsites: 'unknown' },
        device: null,
        problem: 'list-not-understood',
        gaps: [
          {
            source: {
              kind: 'eu-trusted-list',
              provider: 'Another provider',
              service: 'Unreadable',
            },
            reason: 'not-understood',
          },
        ],
      });
    });

    test('in a service of another kind: the answer stands', async () => {
      const certificate = (await signer({ compliance: true, qscd: true })).certificate;
      const port = await portOver([qualified(), unreadable('TSA/QTST')]);
      expect(await askSigner(port, certificate)).toMatchObject({
        certificate: { forSignatures: 'qualified' },
        device: 'qualified',
        problem: null,
        gaps: [],
      });
    });
  });

  test('a current entry that starts when its newest history record does: the current entry counts', async () => {
    const certificate = (await plain()).certificate;
    const port = await portOver([
      qualified({
        // Oldest first: the last is the current entry.
        records: [
          record(['signatures'], [], { from: '2018-01-01T00:00:00Z' }),
          record(['signatures'], [], { from: '2020-01-01T00:00:00Z', status: 'withdrawn' }),
          record(['signatures'], [], { from: '2020-01-01T00:00:00Z' }),
        ],
      }),
    ]);
    // Qualified, from the current entry; the certificate states no qualified device.
    expect(await askSigner(port, certificate)).toMatchObject({
      certificate: { forSignatures: 'qualified' },
      problem: 'device-not-qualified',
    });
  });

  test('two history records that start at once: undecided', async () => {
    const certificate = (await plain()).certificate;
    const port = await portOver([
      qualified({
        records: [
          record(['signatures'], [], { from: '2018-01-01T00:00:00Z', status: 'withdrawn' }),
          record(['signatures'], [], { from: '2018-01-01T00:00:00Z' }),
          record(['signatures'], [], { from: '2020-01-01T00:00:00Z' }),
        ],
      }),
    ]);
    expect(await askSigner(port, certificate)).toMatchObject({
      certificate: { forSignatures: 'unknown' },
      problem: 'list-inconsistent',
    });
  });

  test('a history out of order, whatever record it would put in force: undecided', async () => {
    const certificate = (await plain()).certificate;
    const year = 365 * 24 * 3600 * 1000;
    const later = (years: number) => new Date(Date.now() + years * year).toISOString();
    // Neither record has started, so none would be in force; the order is still wrong.
    const port = await portOver([
      qualified({
        records: [
          record(['signatures'], [], { from: later(2) }),
          record(['signatures'], [], { from: later(1) }),
        ],
      }),
    ]);
    expect(await askSigner(port, certificate)).toMatchObject({
      certificate: { forSignatures: 'unknown' },
      problem: 'list-inconsistent',
    });
  });

  test('a different provider leaves qualification unknown at both times', async () => {
    const certificate = (await plain()).certificate;
    const named = async (provider: string) =>
      askSigner(
        await portOver([qualified({ provider, records: [record(['signatures'])] })]),
        certificate,
      );
    expect((await named('Test provider')).certificate.forSignatures).toBe('qualified');
    expect((await named('  test   PROVIDER ')).certificate.forSignatures).toBe('qualified');
    expect(await named('Test provider B.V.')).toMatchObject({
      certificate: {
        forSignatures: 'unknown',
        whenIssued: { forSignatures: 'unknown' },
        whenJudged: { forSignatures: 'unknown' },
      },
      device: null,
      problem: 'provider-name-differs',
      warnings: [],
    });

    // An issuer that names no organization: nothing to compare.
    const unnamed = await createTestCertificateAuthority({ country: 'EE' });
    const port = await portOver([
      qualified({
        certificate: unnamed.certificate,
        provider: 'Anyone',
        records: [record(['signatures'])],
      }),
    ]);
    const issued = (
      await unnamed.issueSigner({
        algorithm: 'ECDSA',
        qcStatements: { compliance: true, qscd: true },
      })
    ).certificate;
    expect(await askSigner(port, issued)).toMatchObject({
      certificate: { forSignatures: 'qualified' },
      problem: null,
      warnings: [],
    });
  });
});

describe('what a record picks, and what this version reads', () => {
  test('a qualification counts only for the certificates its criteria pick', async () => {
    const port = await portOver([
      qualified({
        records: [
          record(
            ['signatures'],
            [{ qualifiers: ['NotQualified'], criteria: { policies: [['1.2.3.4']] } }],
          ),
        ],
      }),
    ]);
    const picked = (await signer({ compliance: true }, ['1.2.3.4'])).certificate;
    const passed = (await signer({ compliance: true }, ['1.2.3.5'])).certificate;
    expect((await askSigner(port, picked)).certificate.forSignatures).toBe('not-qualified');
    expect((await askSigner(port, passed)).certificate.forSignatures).toBe('qualified');
  });

  for (const critical of [true, false]) {
    test(`a qualifier this version doesn't know, ${critical ? '' : 'not '}marked critical: undecided`, async () => {
      const unknown = 'http://uri.etsi.org/TrstSvc/TrustedList/SvcInfoExt/QCFromTheFuture';
      const port = await portOver([
        qualified({ records: [record(['signatures'], [{ qualifiers: [unknown], critical }])] }),
      ]);
      const answer = await askSigner(port, (await signer({ compliance: true })).certificate);
      expect(answer).toMatchObject({
        certificate: { forSignatures: 'unknown' },
        problem: 'list-not-understood',
        gaps: [{ reason: 'not-understood', source: { kind: 'eu-trusted-list', country: 'EE' } }],
      });
      expect(answer.gaps[0]!.detail).toContain(unknown);
      expect(answer.gaps[0]!.detail).toContain(
        critical ? 'its extension is marked critical' : 'its extension is not marked critical',
      );
    });
  }

  /** A port over one national list whose every record carries `extensions` as they are. */
  async function portWithExtensions(services: TestTrustedService[], extensions: string) {
    const publisher = await createTestListSigner('Test list of lists');
    const national = await createTestListSigner('Test national list');
    const files = new Map<string, Uint8Array>();
    files.set(
      'eu/list-of-lists',
      await writeTestList({
        signer: publisher,
        territory: 'EU',
        pointers: [
          { territory: 'EU', type: LIST_OF_LISTS_TYPE, signers: [publisher.certificate] },
          { territory: 'EE', type: NATIONAL_LIST_TYPE, signers: [national.certificate] },
        ],
      }),
    );
    files.set(
      'eu/EE',
      await writeTestList({ signer: national, territory: 'EE', services, extensions }),
    );
    const lists = await testTrustListOf(files, [publisher.certificate]);
    return euTrustedLists({ fetch: lists.fetch, publishers: lists.publishers });
  }

  test("a record with an extension this version can't read: undecided, with a gap", async () => {
    const port = await portWithExtensions(
      [qualified({ records: [record(['signatures'])] })],
      '<tsl:Extension Critical="true"><x:Unknown xmlns:x="urn:example:unknown">1</x:Unknown></tsl:Extension>',
    );
    const answer = await askSigner(port, (await signer({ compliance: true })).certificate);
    expect(answer).toMatchObject({
      certificate: { forSignatures: 'unknown' },
      problem: 'list-not-understood',
      gaps: [{ reason: 'not-understood' }],
    });
  });

  const SIE = 'http://uri.etsi.org/TrstSvc/SvcInfoExt/eSigDir-1999-93-EC-TrustedList/#';
  /** A Qualifications extension whose one criterion is of a kind no version reads. */
  const unreadableQualifications = (critical: boolean) =>
    [
      `<tsl:Extension Critical="${critical}"><ecc:Qualifications xmlns:ecc="${SIE}">`,
      '<ecc:QualificationElement><ecc:Qualifiers>',
      '<ecc:Qualifier uri="http://uri.etsi.org/TrstSvc/TrustedList/SvcInfoExt/QCWithQSCD"/>',
      '</ecc:Qualifiers><ecc:CriteriaList assert="all"><ecc:otherCriteriaList>',
      '<x:Unknown xmlns:x="urn:example:unknown"/>',
      '</ecc:otherCriteriaList></ecc:CriteriaList></ecc:QualificationElement>',
      '</ecc:Qualifications></tsl:Extension>',
    ].join('');

  for (const critical of [true, false]) {
    const marked = critical ? 'marked critical' : 'not marked critical';

    test(`criteria this version can't read, ${marked}: undecided, with a gap`, async () => {
      const port = await portWithExtensions(
        [qualified({ records: [record(['signatures'])] })],
        unreadableQualifications(critical),
      );
      const answer = await askSigner(
        port,
        (await signer({ compliance: true, qscd: true })).certificate,
      );
      expect(answer).toMatchObject({
        certificate: { forSignatures: 'unknown' },
        problem: 'list-not-understood',
        gaps: [{ reason: 'not-understood', source: { kind: 'trust-list', list: 'eu/EE' } }],
      });
      expect(answer.gaps[0]!.detail).toContain("criteria this version can't read");
    });

    test(`a key usage bit this version doesn't know, ${marked}, also in a nested list: undecided`, async () => {
      const bits = [[{ name: 'futureUse', value: false }]];
      for (const criteria of [{ keyUsage: bits }, { nested: [{ keyUsage: bits }] }]) {
        const port = await portOver([
          qualified({
            records: [record(['signatures'], [{ qualifiers: ['QCWithQSCD'], criteria, critical }])],
          }),
        ]);
        const answer = await askSigner(port, (await signer({ compliance: true })).certificate);
        expect(answer).toMatchObject({
          certificate: { forSignatures: 'unknown' },
          problem: 'list-not-understood',
        });
        expect(answer.gaps[0]!.detail).toContain("criteria this version can't read");
      }
    });

    test(`a timestamp authority whose record holds criteria this version can't read, ${marked}: undecided`, async () => {
      const tsa = await createTestTimestampAuthority({ country: 'EE' });
      const port = await portWithExtensions(
        [
          {
            country: 'EE',
            provider: 'Test provider',
            type: 'TSA/QTST',
            certificate: tsa.certificate,
          },
        ],
        unreadableQualifications(critical),
      );
      const now = new Date().toISOString();
      const answer = await port.qualification!({
        use: 'timestamps',
        at: now,
        atKind: 'now',
        check: {},
        certificate: tsa.certificate,
        candidates: [],
        stampedAt: now,
      });
      expect(answer).toMatchObject({ authority: 'unknown', problem: 'list-not-understood' });
    });
  }

  test('an identifier written with a leading oid: is that OID', async () => {
    const certificate = (await signer({ compliance: true, qscd: true }, ['1.2.3'])).certificate;
    for (const qualifier of ['QCForLegalPerson', 'NotQualified', 'QCNoQSCD']) {
      const answers = [];
      for (const policy of ['1.2.3', 'oid:1.2.3', 'OID:1.2.3']) {
        const criteria = { assert: 'atLeastOne' as const, policies: [[policy]] };
        const port = await portOver([
          qualified({
            records: [record(['signatures', 'seals'], [{ qualifiers: [qualifier], criteria }])],
          }),
        ]);
        const answer = await askSigner(port, certificate);
        answers.push([
          answer.certificate.forSignatures,
          answer.certificate.forSeals,
          answer.device,
        ]);
        expect(answer.gaps).toEqual([]);
      }
      expect(answers[1]).toEqual(answers[0]);
      expect(answers[2]).toEqual(answers[0]);
      // The qualifier counted: none of them leaves a qualified signature in a qualified device.
      expect(answers[0]).not.toEqual(['qualified', 'not-qualified', 'qualified']);
    }
  });

  test('an identifier that is no OID: the service that names it is undecided, the rest of the list answers', async () => {
    const other = await createTestCertificateAuthority({
      country: 'EE',
      organization: 'Test provider',
    });
    const elsewhere = (
      await other.issueSigner({
        algorithm: 'ECDSA',
        qcStatements: { compliance: true, qscd: true },
      })
    ).certificate;
    const certificate = (await signer({ compliance: true, qscd: true }, ['1.2.3'])).certificate;
    const writings: TestCriteria[] = [
      { assert: 'atLeastOne', policies: [['1.2.3.']] },
      {
        assert: 'atLeastOne',
        policies: [['http://uri.etsi.org/TrstSvc/Svctype/RemoteQSigCDManagement/Q']],
      },
      { extendedKeyUsage: [['1.3.6.1.5.5.7.3.4.']] },
      { subjectAttributes: [['urn:oid:2.5.4.']] },
      { nested: [{ policies: [['1.2.3.']] }] },
    ];
    for (const criteria of writings) {
      const port = await portOver([
        qualified({
          records: [record(['signatures'], [{ qualifiers: ['QCQSCDManagedOnBehalf'], criteria }])],
        }),
        qualified({
          name: 'Another service',
          certificate: other.certificate,
          records: [record(['signatures'])],
        }),
      ]);
      const answer = await askSigner(port, certificate);
      expect(answer).toMatchObject({
        certificate: { forSignatures: 'unknown' },
        problem: 'list-not-understood',
        gaps: [{ reason: 'not-understood', source: { kind: 'eu-trusted-list', country: 'EE' } }],
      });
      expect(answer.gaps[0]!.detail).toContain('no identifier this version can read');
      expect(await askSigner(port, elsewhere)).toMatchObject({
        certificate: { forSignatures: 'qualified' },
        device: 'qualified',
        gaps: [],
      });
    }
  });

  test("criteria this version can't read anywhere in the list: it answers nothing, and trust is as it was", async () => {
    const other = await createTestCertificateAuthority({
      country: 'EE',
      organization: 'Test provider',
    });
    const criteria = { keyUsage: [[{ name: 'futureUse', value: false }]] };
    const unreadable = { qualifiers: ['QCNoQSCD'], criteria };
    const certificate = (await signer({ compliance: true })).certificate;
    // In the record in force of another service, or in an old record of another service.
    for (const records of [
      [record(['signatures'], [unreadable])],
      [
        record(['signatures'], [unreadable], { from: '2016-07-01T00:00:00Z' }),
        record(['signatures'], [], { from: '2017-01-01T00:00:00Z' }),
      ],
    ]) {
      const port = await portOver([
        qualified({ records: [record(['signatures'], [{ qualifiers: ['QCWithQSCD'] }])] }),
        qualified({ name: 'Another service', certificate: other.certificate, records }),
      ]);
      const answer = await askSigner(port, certificate);
      expect(answer).toMatchObject({
        certificate: { forSignatures: 'unknown', forSeals: 'unknown', forWebsites: 'unknown' },
        device: null,
        problem: 'list-not-understood',
        gaps: [{ reason: 'not-understood', source: { kind: 'trust-list', list: 'eu/EE' } }],
      });
      expect(answer.gaps[0]!.detail).toContain('Another service');
      const trusted = await port.trustAnchors!({
        use: 'signatures',
        at: new Date().toISOString(),
        atKind: 'now',
        check: {},
        certificate,
        candidates: [],
      });
      // Trust still offers the readable service's certificate, with no gap.
      const hex = (der: Uint8Array) => Buffer.from(der).toString('hex');
      expect(trusted.anchors.map((anchor) => hex(anchor.certificate))).toContain(
        hex(authority.certificate),
      );
      expect(trusted.missing).toEqual([]);
    }
  });

  test("a certificate under another country's law claims nothing, and a list can still say it is qualified", async () => {
    const certificate = (await signer({ compliance: true, legislation: ['GB'] })).certificate;
    const answers: QualifiedStatus[] = [];
    for (const qualifiers of [[], ['QCStatement'], ['QCStatement', 'QCForESig']]) {
      const port = await portOver([
        qualified({ records: [record(['signatures'], qualifiers.length ? [{ qualifiers }] : [])] }),
      ]);
      answers.push((await askSigner(port, certificate)).certificate.forSignatures);
    }
    expect(answers).toEqual(['not-qualified', 'unknown', 'qualified']);
  });
});

describe('a status the Regulation knows no qualified service by', () => {
  test('neither granted nor withdrawn: undecided', async () => {
    const certificate = (await signer({ compliance: true, types: ['signatures'] })).certificate;
    const port = await portOver([
      qualified({ records: [record(['signatures'], [], { status: 'undersupervision' })] }),
    ]);
    expect(await askSigner(port, certificate)).toMatchObject({
      certificate: { forSignatures: 'unknown' },
      problem: 'list-inconsistent',
    });
  });
});

describe('a list kept past its next update', () => {
  const HOUR = 3600 * 1000;
  const second = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString();
  async function outOfDatePort(services: TestTrustedService[], outOfDateAllowed: boolean) {
    const publisher = await createTestListSigner('Test list of lists');
    const national = await createTestListSigner('Test national list');
    const files = new Map([
      [
        'eu/list-of-lists',
        await writeTestList({
          signer: publisher,
          territory: 'EU',
          pointers: [
            { territory: 'EU', type: LIST_OF_LISTS_TYPE, signers: [publisher.certificate] },
            { territory: 'EE', type: NATIONAL_LIST_TYPE, signers: [national.certificate] },
          ],
        }),
      ],
      [
        'eu/EE',
        await writeTestList({
          signer: national,
          territory: 'EE',
          issuedAt: second(Date.now() - 2 * HOUR),
          nextUpdate: second(Date.now() - HOUR),
          services,
        }),
      ],
    ]);
    const lists = await testTrustListOf(files, [publisher.certificate]);
    return euTrustedLists({ fetch: lists.fetch, publishers: lists.publishers, outOfDateAllowed });
  }

  test('counts, when allowed, up to that update for a time a timestamp proves, and says so in a gap', async () => {
    const certificate = (await signer({ compliance: true, types: ['signatures'] })).certificate;
    const services = [qualified({ records: [record(['signatures'])] })];
    const earlier = new Date(Date.now() - 1.5 * HOUR).toISOString();
    const proven = { at: earlier, atKind: 'timestamp' } as const;
    const allowed = await outOfDatePort(services, true);
    expect(await askSigner(allowed, certificate, proven)).toMatchObject({
      certificate: { forSignatures: 'qualified' },
      gaps: [{ reason: 'out-of-date' }],
    });
    // The same time, not proven: the list doesn't count.
    expect(await askSigner(allowed, certificate, { at: earlier })).toMatchObject({
      certificate: { forSignatures: 'unknown' },
      problem: 'source-out-of-date',
    });
    expect(await askSigner(allowed, certificate)).toMatchObject({
      certificate: { forSignatures: 'unknown' },
      problem: 'source-out-of-date',
    });
    const refused = await outOfDatePort(services, false);
    expect(await askSigner(refused, certificate, proven)).toMatchObject({
      problem: 'source-out-of-date',
    });
  });

  test('says nothing about a time after that update', async () => {
    // A certificate issued half an hour ago, after the update: its second time isn't covered.
    const later = await createTestCertificateAuthority({
      country: 'EE',
      organization: 'Test provider',
      now: () => new Date(Date.now() - 0.5 * HOUR + 24 * HOUR),
    });
    const issued = (
      await later.issueSigner({ algorithm: 'ECDSA', qcStatements: { compliance: true } })
    ).certificate;
    const signers = await outOfDatePort(
      [qualified({ certificate: later.certificate, records: [record(['signatures'])] })],
      true,
    );
    expect(
      await askSigner(signers, issued, {
        at: new Date(Date.now() - 1.5 * HOUR).toISOString(),
        atKind: 'timestamp',
      }),
    ).toMatchObject({
      certificate: { whenIssued: { forSignatures: 'unknown' } },
    });

    const authority = await createTestTimestampAuthority({ country: 'EE' });
    const port = await outOfDatePort(
      [
        {
          country: 'EE',
          provider: 'Test provider',
          type: 'TSA/QTST',
          certificate: authority.certificate,
        },
      ],
      true,
    );
    const answer = await port.qualification!({
      use: 'timestamps',
      at: new Date(Date.now() - 1.5 * HOUR).toISOString(),
      atKind: 'timestamp',
      check: {},
      certificate: authority.certificate,
      candidates: [],
      stampedAt: new Date(Date.now() - 0.5 * HOUR).toISOString(),
    });
    expect(answer).toMatchObject({
      authority: 'unknown',
      whenJudged: { authority: 'qualified' },
      whenStamped: { authority: 'unknown' },
    });
  });
});

describe('a snapshot read on a server', () => {
  test('answers as the lists do, through JSON', async () => {
    const lists = await createTestTrustList({
      services: [
        qualified({
          records: [
            record(
              ['signatures'],
              [{ qualifiers: ['QCWithQSCD'], criteria: { policies: [['1.2.3']] } }],
            ),
          ],
        }),
      ],
    });
    const snapshot = JSON.parse(
      JSON.stringify(
        await readEuTrustedLists({ fetch: lists.fetch, publishers: lists.publishers }),
      ),
    );
    const port = trustList(snapshot);
    const picked = (await signer({ compliance: true }, ['1.2.3'])).certificate;
    const passed = (await signer({ compliance: true }, ['1.2.4'])).certificate;
    expect(await askSigner(port, picked)).toMatchObject({
      certificate: { forSignatures: 'qualified' },
      device: 'qualified',
    });
    expect((await askSigner(port, passed)).device).toBe('not-qualified');
  });

  test('a list trust may not use answers nothing here either', async () => {
    const lists = await createTestTrustList({ services: [qualified()] });
    const snapshot: TrustListSnapshot = JSON.parse(
      JSON.stringify(
        await readEuTrustedLists({ fetch: lists.fetch, publishers: lists.publishers }),
      ),
    );
    const certificate = (await signer({ compliance: true, qscd: true })).certificate;
    expect((await askSigner(trustList(snapshot), certificate)).device).toBe('qualified');
    const expired: TrustListSnapshot = {
      ...snapshot,
      lists: snapshot.lists.map((record) =>
        record.list === 'eu/EE'
          ? { ...record, publisher: { ...record.publisher, notAfter: '2026-01-01T00:00:00Z' } }
          : record,
      ),
    };
    expect(await askSigner(trustList(expired), certificate)).toMatchObject({
      certificate: { forSignatures: 'unknown' },
      problem: 'source-unavailable',
      gaps: [{ source: { list: 'eu/EE' }, reason: 'not-authentic' }],
    });
    const twice: TrustListSnapshot = {
      ...snapshot,
      lists: snapshot.lists.map((record) => {
        if (record.list !== 'eu/list-of-lists') return record;
        const estonia = record.pointers.find((pointer) => pointer.territory === 'EE')!;
        return {
          ...record,
          pointers: [...record.pointers, { ...estonia, address: 'https://x.ee/' }],
        };
      }),
    };
    expect(await askSigner(trustList(twice), certificate)).toMatchObject({
      certificate: { forSignatures: 'unknown' },
      problem: 'source-unavailable',
      gaps: [{ reason: 'not-understood', detail: 'the list of lists names two lists for EE' }],
    });
  });
});

describe('one check', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('answers qualified status from the version trust used, also when a newer one lands during it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const read = async (status?: string) => {
      const lists = await createTestTrustList({
        services: [qualified({ records: [record(['signatures'], [], status ? { status } : {})] })],
      });
      return readEuTrustedLists({ fetch: lists.fetch, publishers: lists.publishers });
    };
    const first = await read();
    const withdrawn = await read('withdrawn');
    // The newer national list withdraws the service.
    let current = first;
    const newer = {
      ...withdrawn,
      lists: withdrawn.lists.map((list) =>
        list.list === 'eu/EE' ? { ...list, sequence: (list.sequence ?? 0) + 1 } : list,
      ),
    };
    const port = trustList(async (name) => ({
      version: 1,
      lists: current.lists.filter((list) => list.list === name),
      failed: [],
    }));
    const certificate = (await signer({ compliance: true })).certificate;
    const check = {};
    await port.trustAnchors!({
      use: 'signatures',
      at: new Date().toISOString(),
      atKind: 'now',
      check,
      certificate,
      candidates: [],
    });

    current = newer;
    vi.setSystemTime(Date.now() + 2 * 24 * 3600 * 1000);
    expect((await askSigner(port, certificate, { check })).certificate.forSignatures).toBe(
      'qualified',
    );
    expect((await askSigner(port, certificate)).certificate.forSignatures).toBe('not-qualified');
  });
});

describe('lists that answer nothing', () => {
  test("a country left out, or a list that can't be had: undecided, with a gap", async () => {
    const certificate = (await signer({ compliance: true })).certificate;
    const lists = await createTestTrustList({ services: [qualified()] });
    const leftOut = euTrustedLists({
      fetch: lists.fetch,
      publishers: lists.publishers,
      countries: ['LV'],
    });
    expect(await askSigner(leftOut, certificate)).toMatchObject({
      certificate: { forSignatures: 'unknown' },
      problem: 'source-unavailable',
      gaps: [{ reason: 'not-loaded' }],
    });
    const failing = euTrustedLists({
      fetch: async (list) => {
        if (list === 'eu/EE') throw new Error('offline');
        return lists.fetch(list);
      },
      publishers: lists.publishers,
    });
    expect(await askSigner(failing, certificate)).toMatchObject({
      certificate: { forSignatures: 'unknown' },
      problem: 'source-unavailable',
    });
  });
});

// ---------------------------------------------------------------------------------------------
// A timestamp authority (clauses 4.6 and 4.7)

describe('a timestamp authority', () => {
  async function askAuthority(
    port: TrustPort,
    certificate: Uint8Array,
    request: Partial<QualificationRequest> = {},
  ): Promise<AuthorityQualificationAnswer> {
    const now = new Date().toISOString();
    const answer = await port.qualification!({
      use: 'timestamps',
      at: now,
      atKind: 'now',
      check: {},
      certificate,
      candidates: [],
      stampedAt: now,
      ...request,
    });
    if (answer.use !== 'timestamps') throw new Error('a signer answer for a timestamp');
    return answer;
  }
  const tsa = (
    certificate: Uint8Array,
    records?: TestTrustedServiceRecord[],
  ): TestTrustedService => ({
    country: 'EE',
    provider: 'Test provider',
    name: 'Qualified timestamps',
    type: 'TSA/QTST',
    certificate,
    ...(records ? { records } : {}),
  });

  test('a timestamp service must match the organization in the subject', async () => {
    const unit = await createTestCertificateAuthority({
      country: 'EE',
      organization: 'Other provider',
    });
    const port = await portOver([tsa(unit.certificate)]);
    expect(await askAuthority(port, unit.certificate)).toMatchObject({
      authority: 'unknown',
      whenJudged: { authority: 'unknown' },
      whenStamped: { authority: 'unknown' },
      problem: 'provider-name-differs',
    });
  });

  test('a granted qualified timestamp service, at both times', async () => {
    const authority = await createTestTimestampAuthority({ country: 'EE' });
    const port = await portOver([tsa(authority.certificate)]);
    expect(await askAuthority(port, authority.certificate)).toMatchObject({
      authority: 'qualified',
      problem: null,
      services: [
        { kind: 'eu-trusted-list', serviceType: 'http://uri.etsi.org/TrstSvc/Svctype/TSA/QTST' },
      ],
    });
  });

  test('stamped before July 1 2016: not qualified then, so undecided', async () => {
    const authority = await createTestTimestampAuthority({ country: 'EE' });
    const port = await portOver([tsa(authority.certificate)]);
    expect(
      await askAuthority(port, authority.certificate, { stampedAt: '2016-05-01T00:00:00Z' }),
    ).toMatchObject({
      authority: 'unknown',
      whenStamped: { authority: 'not-qualified' },
      whenJudged: { authority: 'qualified' },
      problem: 'times-disagree',
    });
    expect(
      await askAuthority(port, authority.certificate, {
        at: '2016-05-01T00:00:00Z',
        stampedAt: '2016-05-01T00:00:00Z',
      }),
    ).toMatchObject({ authority: 'not-qualified', problem: 'not-granted' });
  });

  test('not listed, withdrawn, or another kind of service', async () => {
    const authority = await createTestTimestampAuthority({ country: 'EE' });
    const other = await createTestTimestampAuthority({ country: 'EE' });
    const port = await portOver([tsa(other.certificate)]);
    expect(await askAuthority(port, authority.certificate)).toMatchObject({
      authority: 'not-qualified',
      problem: 'not-listed',
    });
    const withdrawn = await portOver([
      tsa(authority.certificate, [{ from: '2016-07-01T00:00:00Z', status: 'withdrawn' }]),
    ]);
    expect(await askAuthority(withdrawn, authority.certificate)).toMatchObject({
      authority: 'not-qualified',
      problem: 'not-granted',
    });
    // A certificate service that lists it makes no timestamp service.
    const asIssuer = await portOver([qualified({ certificate: authority.certificate })]);
    expect(await askAuthority(asIssuer, authority.certificate)).toMatchObject({
      problem: 'not-listed',
    });
  });

  test('a time with an offset is the moment it names', async () => {
    const authority = await createTestTimestampAuthority({ country: 'EE' });
    const port = await portOver([tsa(authority.certificate)]);
    // 2016-06-30T21:30:00Z: before qualified timestamps existed.
    const before = '2016-07-01T00:30:00+03:00';
    expect(
      await askAuthority(port, authority.certificate, { at: before, stampedAt: before }),
    ).toMatchObject({ authority: 'not-qualified', problem: 'not-granted' });
  });

  test('two services with two statuses: undecided', async () => {
    const authority = await createTestTimestampAuthority({ country: 'EE' });
    const port = await portOver([
      tsa(authority.certificate),
      {
        ...tsa(authority.certificate, [{ from: '2016-07-01T00:00:00Z', status: 'withdrawn' }]),
        name: 'Again',
      },
    ]);
    expect(await askAuthority(port, authority.certificate)).toMatchObject({
      authority: 'unknown',
      problem: 'list-inconsistent',
    });
  });

  test("its own country's list, whatever the signer's", async () => {
    const authority = await createTestTimestampAuthority({ country: 'LV' });
    const port = await portOver([tsa(authority.certificate)]);
    expect(await askAuthority(port, authority.certificate)).toMatchObject({
      problem: 'not-listed',
    });
    const latvian = await portOver([{ ...tsa(authority.certificate), country: 'LV' }]);
    expect((await askAuthority(latvian, authority.certificate)).authority).toBe('qualified');
  });
});

// ---------------------------------------------------------------------------------------------
// The certificate's facts, and the criteria (TS 119 612, 5.5.9.2)

describe("a certificate's facts", () => {
  test('what it states, its policies, its key usage and its names', async () => {
    const issued = await signer({ compliance: true, types: ['seals', 'websites'], qscd: true }, [
      '1.2.3',
    ]);
    const facts = qualifiedFactsOf(issued.certificate);
    expect(facts).toMatchObject({
      compliance: true,
      types: ['seals', 'websites'],
      typeCount: 2,
      qscd: true,
      policies: ['1.2.3'],
      issuerOrganization: 'Test provider',
      subjectOrganization: null,
    });
    expect(facts.keyUsage.get('nonRepudiation') || facts.keyUsage.get('digitalSignature')).toBe(
      true,
    );
    expect(facts.keyUsage.get('keyCertSign')).toBe(false);
    expect(facts.subjectAttributes).toContain('2.5.4.3');

    const foreign = qualifiedFactsOf(
      (await signer({ compliance: true, legislation: ['GB'] })).certificate,
    );
    expect(foreign.compliance).toBe(false);
    expect(qualifiedFactsOf((await signer({})).certificate)).toMatchObject({
      compliance: false,
      types: [],
      qscd: false,
    });
  });
});

describe('criteria', () => {
  const facts: QualifiedFacts = {
    compliance: true,
    types: ['signatures'],
    typeCount: 1,
    qscd: false,
    policies: ['1.1', '1.2'],
    keyUsage: new Map([
      ['digitalSignature', true],
      ['nonRepudiation', true],
      ['keyEncipherment', false],
    ]),
    extendedKeyUsage: ['1.3.6.1.5.5.7.3.4'],
    subjectAttributes: ['2.5.4.3', '2.5.4.6'],
    issuerOrganization: null,
    subjectOrganization: null,
    notBefore: '2024-01-01T00:00:00.000Z',
  };
  const criteria = (overrides: Partial<TrustServiceCriteria>): TrustServiceCriteria => ({
    assert: 'all',
    keyUsage: [],
    policies: [],
    subjectAttributes: [],
    extendedKeyUsage: [],
    nested: [],
    ...overrides,
  });

  test('each set holds whole', () => {
    expect(selects(criteria({ policies: [['1.1', '1.2']] }), facts)).toBe(true);
    expect(selects(criteria({ policies: [['1.1', '1.3']] }), facts)).toBe(false);
    expect(
      selects(
        criteria({
          keyUsage: [
            [
              { name: 'nonRepudiation', value: true },
              { name: 'keyEncipherment', value: false },
            ],
          ],
        }),
        facts,
      ),
    ).toBe(true);
    expect(
      selects(criteria({ keyUsage: [[{ name: 'keyEncipherment', value: true }]] }), facts),
    ).toBe(false);
    // A bit the certificate doesn't set counts as false.
    expect(selects(criteria({ keyUsage: [[{ name: 'crlSign', value: false }]] }), facts)).toBe(
      true,
    );
    expect(selects(criteria({ subjectAttributes: [['2.5.4.3', '2.5.4.6']] }), facts)).toBe(true);
    expect(selects(criteria({ subjectAttributes: [['2.5.4.10']] }), facts)).toBe(false);
    expect(selects(criteria({ extendedKeyUsage: [['1.3.6.1.5.5.7.3.4']] }), facts)).toBe(true);
    expect(selects(criteria({ extendedKeyUsage: [['1.3.6.1.5.5.7.3.1']] }), facts)).toBe(false);
  });

  test('an identifier is an OID, also with a leading oid:; anything else is named by no certificate', () => {
    expect(selects(criteria({ policies: [['oid:1.1', 'OID:1.2']] }), facts)).toBe(true);
    expect(selects(criteria({ extendedKeyUsage: [['oid:1.3.6.1.5.5.7.3.4']] }), facts)).toBe(true);
    expect(selects(criteria({ subjectAttributes: [['oid:2.5.4.3']] }), facts)).toBe(true);
    for (const text of ['1.1.', 'urn:oid:1.1', 'oid:', 'x1.1', '1.01']) {
      expect(selects(criteria({ policies: [[text]] }), facts)).toBe(false);
      expect(oidIn(text)).toBeNull();
    }
    expect(
      unreadIdentifiers(
        criteria({
          policies: [['1.1', '1.1.']],
          subjectAttributes: [['oid:2.5.4.3']],
          extendedKeyUsage: [['1.3.6.']],
          nested: [criteria({ policies: [['x']] })],
        }),
      ),
    ).toEqual(['1.1.', '1.3.6.', 'x']);
  });

  test('all, at least one, none; nested lists; empty lists', () => {
    const yes = [['1.1']];
    const no = [['9.9']];
    expect(selects(criteria({ policies: [...yes, ...no] }), facts)).toBe(false);
    expect(selects(criteria({ assert: 'atLeastOne', policies: [...yes, ...no] }), facts)).toBe(
      true,
    );
    expect(selects(criteria({ assert: 'none', policies: no }), facts)).toBe(true);
    expect(selects(criteria({ assert: 'none', policies: yes }), facts)).toBe(false);
    expect(
      selects(
        criteria({ nested: [criteria({ assert: 'atLeastOne', policies: [...no, ...yes] })] }),
        facts,
      ),
    ).toBe(true);
    expect(selects(criteria({ nested: [criteria({ policies: no })] }), facts)).toBe(false);
    expect(selects(criteria({}), facts)).toBe(true);
    expect(selects(criteria({ assert: 'atLeastOne' }), facts)).toBe(false);
    expect(selects(criteria({ assert: 'none' }), facts)).toBe(true);
  });
});
