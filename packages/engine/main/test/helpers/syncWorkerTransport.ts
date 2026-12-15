import type { BundleLimits, WorkerRequest } from '@embedpdf/engine-core/runtime';
import type { PdfRuntimeModule } from '@embedpdf/engine-runtime';
import { WorkerHost } from '@embedpdf/engine-services';

import { BrowserWorkerTransport } from '../../src/transport/BrowserWorkerTransport';

/** Exercise the browser transport with real message ports, including ownership transfer. */
export function syncWorkerTransport(
  runtime: PdfRuntimeModule,
  onCommit?: () => void,
  limits?: BundleLimits,
) {
  const { port1, port2 } = new MessageChannel();
  const host = new WorkerHost(runtime, (pack) => {
    if (
      pack.payload.kind === 'resolve' &&
      'sync' in pack.payload.result &&
      pack.payload.result.sync?.enqueued
    )
      onCommit?.();
    port2.postMessage(pack.payload, [...pack.transfer]);
  });
  port2.onmessage = ({ data }: MessageEvent<WorkerRequest>) =>
    host.receive(limits && data.kind === 'sync.apply' ? { ...data, limits } : data);
  const worker = Object.assign(port1, {
    terminate() {
      port1.close();
      port2.close();
    },
  });
  port1.start();
  return BrowserWorkerTransport.spawn(worker as unknown as Worker, Promise.resolve());
}
