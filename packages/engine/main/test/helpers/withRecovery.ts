import type { SyncOpenRequest } from '@embedpdf/engine-core/runtime';
import { vi } from 'vitest';

import { CheckpointWriter } from '../../src/worker/CheckpointWriter';
import { WorkerQueue } from '../../src/worker/WorkerQueue';

/** Install the internal storage binding on this open before the app-facing option exists. */
export function withRecovery<T>(
  open: () => T,
  request: NonNullable<SyncOpenRequest['recovery']> = {
    checkpoint: null,
    userId: 'ann',
    scope: ['*'],
  },
  writer = new CheckpointWriter(
    { commit: async () => 'stored' },
    'test',
    request.checkpoint?.generation ?? 'initial',
    5000,
  ),
): T {
  const enqueue = WorkerQueue.prototype.enqueue;
  const hook = vi.spyOn(WorkerQueue.prototype, 'enqueue').mockImplementationOnce(function (
    this: WorkerQueue,
    spec,
    facts,
  ) {
    return enqueue.call(this, { ...spec, recovery: { request, writer } }, facts);
  });
  try {
    return open();
  } finally {
    hook.mockRestore();
  }
}
