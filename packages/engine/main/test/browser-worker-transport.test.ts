import {
  EngineErrorCode,
  toFieldRef,
  wirePack,
  type MetadataPatch,
  type WorkerRequest,
} from '@embedpdf/engine-core/runtime';
import { describe, expect, test, vi } from 'vitest';

import { BrowserWorkerTransport } from '../src/transport/BrowserWorkerTransport';
import { WorkerQueue } from '../src/worker/WorkerQueue';

/** Run the platform's clone and transfer algorithms before a request reaches the worker. */
async function setup() {
  const received: WorkerRequest[] = [];
  const worker = new EventTarget();
  const postMessage = vi.fn((request: WorkerRequest, transfer: Transferable[]) => {
    received.push(structuredClone(request, { transfer }));
    const data = { kind: 'resolve', jobId: request.jobId, result: { tag: request.kind } };
    queueMicrotask(() => worker.dispatchEvent(new MessageEvent('message', { data })));
  });
  const transport = await BrowserWorkerTransport.spawn(
    Object.assign(worker, { postMessage }) as unknown as Worker,
    Promise.resolve(),
  );
  return { queue: new WorkerQueue(transport), postMessage, received };
}

const metadata = (patch: MetadataPatch) => ({
  buildPack: (jobId: number) =>
    wirePack({
      kind: 'metadata.update',
      effect: 'write',
      jobId,
      opId: 'update',
      docId: 'doc',
      patch,
    } as const),
});

describe('BrowserWorkerTransport', () => {
  test('rejects a clone failure and frees the queue for the next write', async () => {
    const { queue, postMessage, received } = await setup();
    const buffer = new ArrayBuffer(16);
    const invalid = queue.enqueue({
      buildPack: (id) => wirePack(metadata({}).buildPack(id).payload, [buffer, buffer]),
    });
    await expect(invalid).rejects.toMatchObject({
      code: EngineErrorCode.InvalidArg,
      message: expect.stringContaining('metadata.update'),
      details: { operation: 'metadata.update', reason: 'DataCloneError' },
      cause: expect.objectContaining({ name: 'DataCloneError' }),
    });
    expect(postMessage).toHaveBeenCalledTimes(1);
    await queue.enqueue(metadata({ title: 'Valid' }));
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ patch: { title: 'Valid' } });
  });

  test('captures queued patches and dates before the caller edits them', async () => {
    const { queue, received, postMessage } = await setup();
    const first = queue.enqueue(metadata({ title: 'First' }));
    const patch = new Proxy({ title: 'Submitted', createdAt: new Date(42) }, {});
    const next = queue.enqueue(metadata(patch));
    patch.title = '';
    patch.createdAt.setTime(0);
    await Promise.all([first, next]);
    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(received[1]).toMatchObject({ patch: { title: 'Submitted', createdAt: new Date(42) } });
  });

  test('sends a change with nested proxies once and moves only the bytes the job owns', async () => {
    const { queue, received } = await setup();
    const field = new Proxy(toFieldRef('approval'), {});
    const source = new Uint8Array([1, 2, 3]);
    const appearance = source.slice();
    const mark = { type: 'forms.setSignatureAppearance', field, appearance } as const;
    const clear = { type: 'forms.setSignatureAppearance', field, appearance: null } as const;
    const ops = new Proxy([mark, clear], {});
    const fill = queue.enqueue({
      buildPack: (jobId) =>
        wirePack(
          {
            kind: 'document.apply',
            effect: 'write',
            jobId,
            docId: 'doc',
            opId: 'mark',
            authority: { identity: {}, grants: null, protection: null },
            change: { ops },
          } as const,
          [appearance.buffer],
        ),
    });
    const next = queue.enqueue(metadata({ title: 'Signed' }));
    await Promise.all([fill, next]);
    expect(received.map((request) => request.kind)).toEqual(['document.apply', 'metadata.update']);
    const request = received[0]!;
    if (request.kind !== 'document.apply' || !('ops' in request.change))
      throw new Error('expected ops');
    const [first, second] = request.change.ops;
    expect(first).toEqual({ type: mark.type, field: toFieldRef('approval'), appearance: source });
    if (first?.type !== mark.type || second?.type !== clear.type) throw new Error('expected marks');
    expect(first.field).toBe(second.field);
    expect(appearance.byteLength).toBe(0);
    expect(source.byteLength).toBe(3);
  });

  test('rejects invalid data with a path before sending it', async () => {
    const { queue, postMessage } = await setup();
    // @ts-expect-error A JavaScript caller can supply a function in a data field.
    const invalid = queue.enqueue(metadata({ title: () => 'invalid' }));
    await expect(invalid).rejects.toMatchObject({
      code: EngineErrorCode.InvalidArg,
      details: { operation: 'metadata.update', path: 'patch.title', valueType: 'function' },
    });
    expect(postMessage).not.toHaveBeenCalled();
    await queue.enqueue(metadata({ title: 'After' }));
  });

  test('does not retry unrelated send errors', async () => {
    const { queue, postMessage } = await setup();
    const failure = new Error('worker unavailable');
    postMessage.mockImplementationOnce(() => {
      throw failure;
    });
    await expect(queue.enqueue(metadata({}))).rejects.toBe(failure);
    expect(postMessage).toHaveBeenCalledTimes(1);
    await queue.enqueue(metadata({}));
  });
});
