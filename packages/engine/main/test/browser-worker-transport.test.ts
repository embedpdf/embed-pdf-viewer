import {
  EngineErrorCode,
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
    const invalid = queue.enqueue(metadata(new Proxy({ title: 'Draft' }, {})));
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
