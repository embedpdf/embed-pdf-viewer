import { afterEach, describe, expect, test } from 'vitest';

import { flatten, unflatten } from '../../src/wire/flatten';

/** Every name a test here might have put on `Object.prototype`. */
const PROBES = ['isAdmin', 'kind', 'x'] as const;

afterEach(() => {
  for (const name of PROBES) delete (Object.prototype as Record<string, unknown>)[name];
});

describe('unflatten never reaches a prototype chain', () => {
  test.each([
    ['__proto__.isAdmin', '__proto__'],
    ['viewport.__proto__.isAdmin', '__proto__'],
    ['__proto__', '__proto__'],
    ['constructor.prototype.isAdmin', 'constructor'],
    ['viewport.constructor', 'constructor'],
    ['viewport.prototype.x', 'prototype'],
  ])('refuses the key "%s"', (key, segment) => {
    expect(() => unflatten({ 'viewport.kind': 'width', [key]: 'true' })).toThrow(
      `must not contain the segment "${segment}"`,
    );
    for (const name of PROBES) expect(({} as Record<string, unknown>)[name]).toBeUndefined();
  });

  test('a refused key leaves the keys read before it out of every other object', () => {
    expect(() => unflatten({ 'a.b': 1, '__proto__.x': 2 })).toThrow();
    expect(({} as Record<string, unknown>)['x']).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'x')).toBe(false);
  });

  test('a segment named like an inherited member is a field of the result', () => {
    const nested = unflatten({ 'toString.kind': 'width', valueOf: 'x', 'a.hasOwnProperty': 1 });
    expect(Object.prototype.hasOwnProperty.call(nested, 'toString')).toBe(true);
    expect(nested['toString']).toEqual({ kind: 'width' });
    expect(nested['valueOf']).toBe('x');
    expect(nested['a']).toEqual({ hasOwnProperty: 1 });
    expect(typeof {}.toString).toBe('function');
    expect(({} as Record<string, unknown>)['kind']).toBeUndefined();
  });

  test('a field found only on the prototype chain is not a branch to write into', () => {
    const shared = { leaked: false };
    (Object.prototype as Record<string, unknown>)['kind'] = shared;
    try {
      const nested = unflatten({ 'kind.leaked': true });
      expect(shared.leaked).toBe(false);
      expect(nested).toEqual({ kind: { leaked: true } });
    } finally {
      delete (Object.prototype as Record<string, unknown>)['kind'];
    }
  });

  test('still joins dotted keys and refuses conflicting paths', () => {
    expect(
      unflatten({ 'viewport.kind': 'width', 'viewport.width': '320', format: 'webp' }),
    ).toEqual({ viewport: { kind: 'width', width: '320' }, format: 'webp' });
    expect(() => unflatten({ viewport: 'width', 'viewport.kind': 'width' })).toThrow(
      /conflicting paths/,
    );
    expect(() => unflatten({ 'viewport.kind': 'width', viewport: 'width' })).toThrow(
      /duplicate key/,
    );
  });
});

describe('flatten refuses the keys unflatten refuses', () => {
  test.each(['__proto__', 'constructor', 'prototype'])('an own key "%s"', (key) => {
    // `JSON.parse` makes `__proto__` a field of its own, as a request body can.
    const value = JSON.parse(`{"viewport":{"${key}":{"x":1}}}`) as unknown;
    expect(() => flatten(value)).toThrow(`object key "${key}" is reserved`);
  });

  test('round-trips everything else', () => {
    const original = { viewport: { kind: 'width', width: 320 }, format: 'webp', hd: true };
    expect(unflatten(flatten(original))).toEqual(original);
  });
});
