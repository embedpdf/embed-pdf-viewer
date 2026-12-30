import { describe, expect, it, vi } from 'vitest';

import { sharedByKey } from '../src/shared-by-key';
import { isFreed } from './helpers';

describe('sharedByKey', () => {
  it('gives the same object for a key while someone holds it, and another for each key', () => {
    const create = vi.fn((key: string) => ({ key }));
    const shared = sharedByKey(create);
    const a = shared('a');
    expect(shared('a')).toBe(a);
    expect(shared('b')).not.toBe(a);
    expect(create.mock.calls).toEqual([['a'], ['b']]);
  });

  it('frees an object nobody holds, and makes a new one when its key is asked for again', async () => {
    const create = vi.fn((key: string) => ({ key }));
    const shared = sharedByKey((key: string) => create(key));
    const freed = new WeakRef(shared('a'));
    create.mockClear(); // the mock keeps what it returned
    await isFreed(freed);
    const again = shared('a');
    expect(create).toHaveBeenCalledOnce();
    expect(shared('a')).toBe(again);
  });

  it('takes no objects as keys: one that refers to its value would keep it from being freed', () => {
    // @ts-expect-error A key is a primitive.
    sharedByKey((key: object) => ({ key }));
  });
});
