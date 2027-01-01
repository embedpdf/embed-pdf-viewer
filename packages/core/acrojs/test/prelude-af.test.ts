import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

import {
  PRELUDE_SOURCE,
  type AcroJsVmGlobal,
  type ScriptFieldInput,
  type ScriptInput,
  type ScriptOutput,
} from '../src';

const ref = (name: string) => ({ kind: 'fqn' as const, name });

const field = (
  name: string,
  value: string,
  overrides: Partial<ScriptFieldInput> = {},
): ScriptFieldInput => ({
  ref: ref(name),
  name,
  kind: 'text',
  value,
  defaultValue: value,
  display: 'visible',
  readOnly: false,
  required: false,
  ...overrides,
});

const input = (fields: ScriptFieldInput[], event: ScriptInput['event']): ScriptInput => ({
  document: { id: 'doc-af', fileName: 'af.pdf', pageCount: 1, pageNumber: 0 },
  identity: { name: 'Alex Morgan', loginName: 'alex', corporation: 'EmbedPDF', email: '' },
  environment: {
    nowMs: Date.UTC(2026, 6, 15, 9, 30, 0),
    utcOffsetMinutes: 180,
    randomSeed: 7,
  },
  fields,
  event,
});

function createVm(): AcroJsVmGlobal {
  const context = createContext({});
  runInContext(PRELUDE_SOURCE, context);
  return context as unknown as AcroJsVmGlobal;
}

const plain = (output: ScriptOutput): ScriptOutput => JSON.parse(JSON.stringify(output));

/** Run one commit-shaped keystroke event (Acrobat: full value, empty change). */
function commitKeystroke(source: string, value: string): ScriptOutput {
  const vm = createVm();
  return plain(
    vm.__acrojsRun(
      source,
      input([field('price', '')], {
        kind: 'field-keystroke',
        target: ref('price'),
        source: ref('price'),
        value,
        change: '',
        selStart: 0,
        selEnd: 0,
        willCommit: true,
      }),
    ),
  );
}

function formatEvent(source: string, value: string): ScriptOutput {
  const vm = createVm();
  return plain(
    vm.__acrojsRun(
      source,
      input([field('price', value)], {
        kind: 'field-format',
        target: ref('price'),
        value,
      }),
    ),
  );
}

function validateEvent(source: string, value: string): ScriptOutput {
  const vm = createVm();
  return plain(
    vm.__acrojsRun(
      source,
      input([field('qty', '')], {
        kind: 'field-validate',
        target: ref('qty'),
        value,
        willCommit: true,
      }),
    ),
  );
}

describe('AF number helpers', () => {
  it('AFNumber_Keystroke accepts numeric commits, including separators', () => {
    for (const value of ['12', '1,234.56', '-3.5', '.5', '']) {
      const output = commitKeystroke(`AFNumber_Keystroke(2, 0, 0, 0, "", true);`, value);
      expect(output.event.rc).toBe(true);
      expect(output.uiEffects).toEqual([]);
    }
  });

  it('AFNumber_Keystroke rejects a non-numeric commit with the Acrobat alert', () => {
    const output = commitKeystroke(`AFNumber_Keystroke(2, 0, 0, 0, "", true);`, 'abc');
    expect(output.event.rc).toBe(false);
    expect(output.uiEffects).toEqual([
      {
        type: 'alert',
        message: 'The value entered does not match the format of the field [ price ]',
        icon: 0,
      },
    ]);
  });

  it('AFNumber_Keystroke honors the decimal-comma separator styles', () => {
    expect(commitKeystroke(`AFNumber_Keystroke(2, 2, 0, 0, "", true);`, '1.234,56').event.rc).toBe(
      true,
    );
    expect(commitKeystroke(`AFNumber_Keystroke(2, 2, 0, 0, "", true);`, '1,234.56').event.rc).toBe(
      false,
    );
  });

  it('AFNumber_Keystroke strips the configured currency before validating', () => {
    const output = commitKeystroke(`AFNumber_Keystroke(2, 0, 0, 0, "€", true);`, '€ 12');
    expect(output.event.rc).toBe(true);
  });

  it('AFPercent_Keystroke tolerates a trailing percent sign', () => {
    expect(commitKeystroke(`AFPercent_Keystroke(2, 0);`, '50%').event.rc).toBe(true);
    expect(commitKeystroke(`AFPercent_Keystroke(2, 0);`, 'x').event.rc).toBe(false);
  });

  it('AFMergeChange splices typing events and passes commits through', () => {
    const vm = createVm();
    const typing = plain(
      vm.__acrojsRun(
        `event.value = AFMergeChange(event);`,
        input([field('price', 'abcd')], {
          kind: 'field-keystroke',
          target: ref('price'),
          value: 'abcd',
          change: 'XY',
          selStart: 1,
          selEnd: 3,
          willCommit: false,
        }),
      ),
    );
    expect(typing.event.value).toBe('aXYd');
    const commit = commitKeystroke(`event.value = AFMergeChange(event);`, 'whole');
    expect(commit.event.value).toBe('whole');
  });

  it('AFMakeNumber parses US, European, and plain formats — and refuses junk', () => {
    const output = formatEvent(
      `event.value = [
         AFMakeNumber('$ 1,234.56'),
         AFMakeNumber('1.234,56'),
         AFMakeNumber('12,5'),
         AFMakeNumber('7'),
         AFMakeNumber('abc'),
         AFMakeNumber(''),
       ].map(String).join('|');`,
      '',
    );
    expect(output.event.value).toBe('1234.56|1234.56|12.5|7|null|null');
  });

  it('AFExtractNums pulls digit groups and returns null when none exist', () => {
    const output = formatEvent(
      `var a = AFExtractNums('12 of 34'); var b = AFExtractNums('abc');
       event.value = a.join(',') + '|' + String(b);`,
      '',
    );
    expect(output.event.value).toBe('12,34|null');
  });
});

/** What a script leaves in `total`, calculated from fields that hold these texts. */
function calculateEvent(source: string, held: Record<string, ScriptFieldInput['value']>) {
  const vm = createVm();
  const fields = Object.entries(held).map(([name, value]) => field(name, '', { value }));
  return plain(
    vm.__acrojsRun(
      source,
      input([...fields, field('total', '')], {
        kind: 'field-calculate',
        target: ref('total'),
        value: '',
      }),
    ),
  );
}

describe('amounts as Acrobat writes them', () => {
  const number = (decimals: number, sep: number, negative = 0, currency = '', prepend = true) =>
    `AFNumber_Format(${decimals}, ${sep}, ${negative}, 0, ${JSON.stringify(currency)}, ${prepend});`;

  it.each([
    [0, '1,234,567.89', '-1,234.50'],
    [1, '1234567.89', '-1234.50'],
    [2, '1.234.567,89', '-1.234,50'],
    [3, '1234567,89', '-1234,50'],
    [4, "1'234'567.89", "-1'234.50"],
  ])('writes thousands and decimals in separator style %i', (sep, large, negative) => {
    expect(formatEvent(number(2, sep), '1234567.891').event.value).toBe(large);
    expect(formatEvent(number(2, sep), '-1234.5').event.value).toBe(negative);
  });

  it.each([0, 1, 2, 3, 4])('shows nothing for an empty field in style %i', (sep) => {
    expect(formatEvent(number(2, sep, 0, '$'), '').event.value).toBe('');
    expect(formatEvent(number(2, sep, 0, '$'), 'abc').event.value).toBe('');
  });

  it('reads a decimal comma as a decimal comma, in every style', () => {
    expect(formatEvent(number(2, 2), '1234,5').event.value).toBe('1.234,50');
    expect(formatEvent(number(2, 3), '1234,5').event.value).toBe('1234,50');
    expect(formatEvent(number(2, 0), '1234,5').event.value).toBe('1,234.50');
    expect(formatEvent(number(2, 2), '1.234,50').event.value).toBe('1.234,50');
  });

  it('reads grouped thousands that were stored as they were typed', () => {
    expect(formatEvent(number(2, 0), '1,234').event.value).toBe('1,234.00');
    expect(formatEvent(number(2, 0), '1,234.50').event.value).toBe('1,234.50');
    expect(formatEvent(number(2, 0), '1,234,567').event.value).toBe('1,234,567.00');
    expect(formatEvent(number(2, 2), '1.234.567').event.value).toBe('1.234.567,00');
  });

  it('puts the minus or the brackets around the currency', () => {
    expect(formatEvent(number(2, 0, 0, '$'), '-1234.5').event.value).toBe('-$1,234.50');
    expect(formatEvent(number(2, 2, 0, ' €', false), '-1234.5').event.value).toBe('-1.234,50 €');
    expect(formatEvent(number(2, 0, 2, '$'), '-1234.5').event.value).toBe('($1,234.50)');
    expect(formatEvent(number(2, 2, 3, ' €', false), '-1234.5').event.value).toBe('(1.234,50 €)');
    expect(formatEvent(number(2, 0, 2, '$'), '1234.5').event.value).toBe('$1,234.50');
  });

  it('keeps the minus of the style that Acrobat shows in red alone', () => {
    expect(formatEvent(number(2, 0, 1, '$'), '-1234.5').event.value).toBe('-$1,234.50');
  });

  it('rounds halves up on the digits a number is written with', () => {
    expect(formatEvent(number(2, 0), '1.005').event.value).toBe('1.01');
    expect(formatEvent(number(0, 0), '2.5').event.value).toBe('3');
    expect(formatEvent(number(2, 0), '-1.005').event.value).toBe('-1.01');
    expect(formatEvent(number(2, 0), '0.0000001').event.value).toBe('0.00');
    expect(formatEvent(number(2, 0), '1234567890123456789').event.value).toBe(
      '1,234,567,890,123,456,768.00',
    );
  });

  it('leaves text with digits that write no amount as it is', () => {
    expect(formatEvent(number(2, 0), '555-1234').event.value).toBe('555-1234');
  });

  it('writes percentages with the same separators, and an empty one as zero', () => {
    expect(formatEvent(`AFPercent_Format(2, 0);`, '12.345').event.value).toBe('1,234.50%');
    expect(formatEvent(`AFPercent_Format(2, 1);`, '12.345').event.value).toBe('1234.50%');
    expect(formatEvent(`AFPercent_Format(2, 2);`, '12.345').event.value).toBe('1.234,50%');
    expect(formatEvent(`AFPercent_Format(2, 2);`, '0,125').event.value).toBe('12,50%');
    expect(formatEvent(`AFPercent_Format(2, 0);`, '-0.125').event.value).toBe('-12.50%');
    expect(formatEvent(`AFPercent_Format(0, 0);`, '0.145').event.value).toBe('15%');
    expect(formatEvent(`AFPercent_Format(2, 0);`, '').event.value).toBe('0.00%');
    expect(formatEvent(`AFPercent_Format(2, 3);`, '').event.value).toBe('0,00%');
  });
});

describe('amounts as they are typed', () => {
  const typed = (sep: number, value: string, currency = '') => {
    const { event } = commitKeystroke(
      `AFNumber_Keystroke(2, ${sep}, 0, 0, ${JSON.stringify(currency)}, true);`,
      value,
    );
    return event.rc ? event.value : 'refused';
  };

  it.each([
    [0, '1234.5', '1234.5'],
    [0, '1,234.50', '1234.50'],
    [0, '1,234', '1234'],
    [0, '-1,234,567', '-1234567'],
    [0, '1234,5', 'refused'],
    [0, '12,34', 'refused'],
    [1, '1,234.50', '1234.50'],
    [2, '1234,5', '1234.5'],
    [2, '1.234,50', '1234.50'],
    [2, '1.234.567', '1234567'],
    [2, '1234.5', '1234.5'],
    [2, '1,234.50', 'refused'],
    [2, ',5', '.5'],
    [2, '5,', '5'],
    [3, '1234,5', '1234.5'],
    [3, '1234.5', '1234.5'],
    [4, "1'234.50", '1234.50'],
    [4, '1234,5', '1234.5'],
    [2, 'abc', 'refused'],
  ])('style %i holds %s as %s', (sep, text, held) => {
    expect(typed(sep, text)).toBe(held);
  });

  it('holds an amount without the currency it was typed with', () => {
    expect(typed(2, '€ 1.234,50', '€')).toBe('1234.50');
  });

  it('reads a number the field already holds as the same number', () => {
    // A weight of 1.234 kg that is edited again shows with its point, whatever the style.
    expect(typed(2, '1.234')).toBe('1.234');
  });

  it('holds a percentage as a plain number', () => {
    expect(commitKeystroke(`AFPercent_Keystroke(2, 2);`, '12,5').event.value).toBe('12.5');
  });
});

describe('sums', () => {
  const sum = `AFSimple_Calculate('SUM', ['a', 'b']);`;

  it.each([
    ['1234,5', '1', '1235.5'],
    ['1.234,50', '1', '1235.5'],
    ['1,234.50', '1', '1235.5'],
    ['1,234', '1', '1235'],
    ["1'234.50", '1', '1235.5'],
    ['$ 5', '€ 2', '7'],
    ['abc', '2', '2'],
    ['', '', '0'],
  ])('adds %s and %s to %s', (a, b, total) => {
    expect(calculateEvent(sum, { a, b }).formEffects).toEqual([
      { kind: 'setValue', ref: ref('total'), value: { value: total } },
    ]);
  });

  it('keeps six decimals, so tenths add up', () => {
    const totalOf = (source: string, a: string, b: string) =>
      calculateEvent(source, { a, b }).event.value;
    expect(totalOf(sum, '0.1', '0.2')).toBe(0.3);
    expect(totalOf(`AFSimple_Calculate('PRD', ['a', 'b']);`, '3', '19.99')).toBe(59.97);
    expect(totalOf(`AFSimple_Calculate('AVG', ['a', 'b', 'b']);`, '1', '0')).toBe(0.333333);
    expect(totalOf(sum, '9007199254740000', '1')).toBe(9007199254740001);
  });
});

describe('what a script reads from a field', () => {
  /** `typeof` and the value, as Acrobat reports them for the same text. */
  const read = (value: ScriptFieldInput['value'], what = 'value') =>
    calculateEvent(`var v = getField('a').${what}; event.value = typeof v + ' ' + String(v);`, {
      a: value,
    }).event.value;

  it.each([
    ['5', 'number 5'],
    ['007', 'number 7'],
    [' 5', 'number 5'],
    ['+5', 'number 5'],
    ['-007.50', 'number -7.5'],
    ['.5', 'number 0.5'],
    ['0612345678', 'number 612345678'],
    ['5 ', 'string 5 '],
    ['5.', 'string 5.'],
    ['1e3', 'string 1e3'],
    ['0x10', 'string 0x10'],
    ['1,234.50', 'string 1,234.50'],
    ['1234,5', 'string 1234,5'],
    ['12/3', 'string 12/3'],
    ['- 5', 'string - 5'],
    ['Infinity', 'string Infinity'],
    ['abc', 'string abc'],
    ['true', 'boolean true'],
    ['false', 'boolean false'],
    ['TRUE', 'string TRUE'],
    ['', 'string '],
    [null, 'string '],
  ])('%j as %s', (held, seen) => {
    expect(read(held)).toBe(seen);
  });

  it('gives the text as it is through valueAsString', () => {
    expect(read('007', 'valueAsString')).toBe('string 007');
    expect(read(null, 'valueAsString')).toBe('string ');
  });

  it('adds two amounts instead of joining their texts', () => {
    const { event } = calculateEvent(`event.value = getField('a').value + getField('b').value;`, {
      a: '10',
      b: '9',
    });
    expect(event.value).toBe(19);
  });

  it('gives the event its value as text, and an empty one as an empty string', () => {
    expect(formatEvent(`event.value = typeof event.value;`, '5').event.value).toBe('string');
    const vm = createVm();
    const empty = plain(
      vm.__acrojsRun(
        `event.value = typeof event.value + '<' + event.value + '>';`,
        input([field('price', '', { value: null })], {
          kind: 'field-format',
          target: ref('price'),
          value: null,
        }),
      ),
    );
    expect(empty.event.value).toBe('string<>');
  });

  it('changes nothing when a script gives a field the number it holds', () => {
    expect(calculateEvent(`getField('a').value = 5;`, { a: '5' }).formEffects).toEqual([]);
    expect(calculateEvent(`getField('a').value = 6;`, { a: '5' }).formEffects).toEqual([
      { kind: 'setValue', ref: ref('a'), value: { value: '6' } },
    ]);
  });

  it.each([
    ['{}', '[object Object]'],
    ['NaN', 'NaN'],
    ['function () {}', 'function () {}'],
  ])('takes %s for an event value as its text', (value, text) => {
    const output = calculateEvent(`event.value = ${value};`, { a: '' });
    expect(output.error).toBeUndefined();
    expect(output.event.value).toBe(text);
  });
});

describe('AF special and range helpers', () => {
  it('AFSpecial_Format formats SSN and phone numbers from digits', () => {
    expect(formatEvent(`AFSpecial_Format(3);`, '123456789').event.value).toBe('123-45-6789');
    expect(formatEvent(`AFSpecial_Format(2);`, '1234567890').event.value).toBe('(123) 456-7890');
    expect(formatEvent(`AFSpecial_Format(2);`, '1234567').event.value).toBe('123-4567');
    expect(formatEvent(`AFSpecial_Format(1);`, '123456789').event.value).toBe('12345-6789');
  });

  it('AFSpecial_Keystroke validates digit counts on commit', () => {
    expect(commitKeystroke(`AFSpecial_Keystroke(0);`, '12345').event.rc).toBe(true);
    expect(commitKeystroke(`AFSpecial_Keystroke(0);`, '1234').event.rc).toBe(false);
    expect(commitKeystroke(`AFSpecial_Keystroke(2);`, '(123) 456-7890').event.rc).toBe(true);
  });

  it('AFRange_Validate rejects out-of-range values with the Acrobat message', () => {
    const bad = validateEvent(`AFRange_Validate(true, 0, true, 100);`, '150');
    expect(bad.event.rc).toBe(false);
    expect(bad.uiEffects[0]).toMatchObject({
      type: 'alert',
      message: 'Invalid value: must be greater than or equal to 0 and less than or equal to 100.',
    });
    expect(validateEvent(`AFRange_Validate(true, 0, true, 100);`, '50').event.rc).toBe(true);
    expect(validateEvent(`AFRange_Validate(true, 10, false, 0);`, '50').event.rc).toBe(true);
    expect(validateEvent(`AFRange_Validate(true, 10, false, 0);`, '5').uiEffects[0]).toMatchObject({
      message: 'Invalid value: must be greater than or equal to 10.',
    });
  });
});

describe('AF date and time helpers', () => {
  it('AFDate_KeystrokeEx accepts parseable dates and rejects impossible ones', () => {
    expect(commitKeystroke(`AFDate_KeystrokeEx('mm/dd/yy');`, '07/15/26').event.rc).toBe(true);
    expect(commitKeystroke(`AFDate_KeystrokeEx('dd-mm-yy');`, '31-12-26').event.rc).toBe(true);
    const bad = commitKeystroke(`AFDate_KeystrokeEx('mm/dd/yy');`, '13/45/26');
    expect(bad.event.rc).toBe(false);
    expect(bad.uiEffects[0]).toMatchObject({
      type: 'alert',
      message:
        'Invalid date/time: please ensure that the date/time exists. Field [ price ] should match format mm/dd/yy',
    });
    expect(commitKeystroke(`AFDate_Keystroke(2);`, '02/30/26').event.rc).toBe(false);
  });

  it('AFDate_FormatEx reads the value in the field format before a JavaScript date', () => {
    expect(formatEvent(`AFDate_FormatEx('dd-mm-yyyy');`, '31-12-2026').event.value).toBe(
      '31-12-2026',
    );
    // Day first, as the format says: JavaScript's own parse would read 2 December.
    expect(formatEvent(`AFDate_FormatEx('dd/mm/yyyy');`, '12/02/2027').event.value).toBe(
      '12/02/2027',
    );
    expect(formatEvent(`AFDate_FormatEx('dd/mm/yyyy');`, '12/1/2027').event.value).toBe(
      '12/01/2027',
    );
    expect(formatEvent(`AFDate_FormatEx('mm/dd/yy');`, '07/15/26').event.value).toBe('07/15/26');
    // A value the format can't read, such as an ISO date, is read as a JavaScript date.
    expect(formatEvent(`AFDate_FormatEx('dd/mm/yyyy');`, '2027-12-02').event.value).toBe(
      '02/12/2027',
    );
    // Unparsable input leaves the value untouched instead of emitting NaN text.
    expect(formatEvent(`AFDate_FormatEx('mm/dd/yy');`, 'not a date').event.value).toBe(
      'not a date',
    );
    expect(formatEvent(`AFDate_FormatEx('mm/dd/yy');`, '').event.value).toBe('');
  });

  it('AFTime_Format renders 12-hour and 24-hour clocks deterministically', () => {
    expect(formatEvent(`AFTime_Format(1);`, '13:45').event.value).toBe('1:45 pm');
    expect(formatEvent(`AFTime_Format(0);`, '9:05 am').event.value).toBe('09:05');
    expect(formatEvent(`AFTime_Format(3);`, '00:07:09').event.value).toBe('12:07:09 am');
  });

  it('AFTime_Keystroke rejects impossible times', () => {
    expect(commitKeystroke(`AFTime_Keystroke(0);`, '25:99').event.rc).toBe(false);
    expect(commitKeystroke(`AFTime_Keystroke(0);`, '23:59').event.rc).toBe(true);
  });

  it('the scripts the engine writes for a format run as a pair', () => {
    // What `format: { kind: 'date', pattern: 'dd/mm/yyyy' }` puts in a field.
    expect(commitKeystroke(`AFDate_KeystrokeEx("dd/mm/yyyy");`, '5/3/26').event.rc).toBe(true);
    expect(formatEvent(`AFDate_FormatEx("dd/mm/yyyy");`, '5/3/26').event.value).toBe('05/03/2026');
    expect(commitKeystroke(`AFDate_KeystrokeEx("dd/mm/yyyy");`, 'soon').event.rc).toBe(false);
    // And for a time: its keystroke script names a standard time pattern by number.
    expect(commitKeystroke(`AFTime_Keystroke(1);`, '14:07').event.rc).toBe(true);
    expect(formatEvent(`AFTime_FormatEx("h:MM tt");`, '14:07').event.value).toBe('2:07 pm');
    expect(commitKeystroke(`AFTime_Keystroke(1);`, '25:99').event.rc).toBe(false);
  });

  it('util.printd understands the new 12-hour tokens', () => {
    // nowMs is 09:30 UTC with a +180 minute offset → 12:30 local.
    const output = formatEvent(`event.value = util.printd('hh:MM tt', new Date());`, '');
    expect(output.event.value).toBe('12:30 pm');
  });
});
