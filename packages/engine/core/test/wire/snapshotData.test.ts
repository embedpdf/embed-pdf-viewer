import { describe, expect, it } from 'vitest';

import { EngineErrorCode } from '../../src/errors/EngineErrorCode';
import { snapshotData } from '../../src/wire/snapshotData';

describe('snapshotData', () => {
  it('reads the current values of nested proxies and detaches mutable data', () => {
    const date = new Date(42);
    const field = new Proxy(
      { name: 'draft', date },
      {
        get: (target, key) => (key === 'name' ? 'edited' : Reflect.get(target, key)),
      },
    );
    const list = new Proxy([field, field], {});
    const result = snapshotData({ list, date }, 'save');
    date.setTime(0);
    list.pop();
    expect(result.list).toHaveLength(2);
    expect(result.list[0]).toBe(result.list[1]);
    expect(result.list[0]?.date).toBe(result.date);
    expect(result.date).toEqual(new Date(42));
    expect(structuredClone(result.list)[0]?.name).toBe('edited');
  });

  it('preserves cycles, sparse arrays, custom keys and null prototypes', () => {
    const record = Object.assign(Object.create(null), { ['__proto__']: 'data' });
    record.self = record;
    const list = new Array(3);
    list[1] = { ['__proto__']: record };
    const result = snapshotData(list, 'save');
    expect(result).toHaveLength(3);
    expect(0 in result).toBe(false);
    expect(Object.keys(result[1])).toEqual(['__proto__']);
    const copy = result[1]['__proto__'];
    expect(Object.getPrototypeOf(copy)).toBeNull();
    expect(copy['__proto__']).toBe('data');
    expect(copy.self).toBe(copy);
  });

  it('leaves binary resources with their owner', () => {
    const bytes = new Uint8Array([0, 1, 2]).subarray(1);
    const file = new Blob([bytes]);
    const result = snapshotData({ bytes, buffer: bytes.buffer, file }, 'upload');
    expect(result.bytes).toBe(bytes);
    expect(result.buffer).toBe(bytes.buffer);
    expect(result.file).toBe(file);
  });

  it.each([() => {}, Symbol('bad')])('names unsupported values at their path', (contents) => {
    expect(() =>
      snapshotData({ ops: [{ patch: { contents } }] }, 'document.apply', 'change'),
    ).toThrow(
      expect.objectContaining({
        code: EngineErrorCode.InvalidArg,
        details: {
          operation: 'document.apply',
          path: 'change.ops[0].patch.contents',
          valueType: typeof contents,
        },
      }),
    );
  });
});
