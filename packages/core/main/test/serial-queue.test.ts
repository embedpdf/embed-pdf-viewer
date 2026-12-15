import { describe, expect, it, vi } from 'vitest';
import { createSerialQueue } from '../src/serial-queue';
import { withTemporaryInput } from '../src/testing';

describe('serial queue inputs', () => {
  it.each([false, true])('captures nested records before dispatch (busy: %s)', async (busy) => {
    const queue = createSerialQueue('test');
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    if (busy) void queue(() => wait);
    const draft = { text: 'submitted' };
    const answer = withTemporaryInput(draft, (value) =>
      queue.withInput('test.save', { rows: [value] }, async (input) => input.rows[0]!.text),
    );
    draft.text = '';
    release();
    await expect(answer).resolves.toBe('submitted');
  });
  it('keeps cancellation live and refuses invalid data without stopping the queue', async () => {
    const queue = createSerialQueue('test');
    const controller = new AbortController();
    const run = vi.fn(async () => 1);
    const pending = queue.withInput('test.save', {}, run, { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'operation-cancelled' });
    await expect(queue.withInput('test.save', { bad: run }, run)).rejects.toThrow('test.save');
    expect(run).not.toHaveBeenCalled();
    await expect(queue.withInput('test.save', {}, run)).resolves.toBe(1);
  });
});
