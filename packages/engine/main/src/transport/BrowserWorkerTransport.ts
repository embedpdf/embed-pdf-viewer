import {
  EngineError,
  EngineErrorCode,
  type WirePack,
  type WorkerRequest,
  type WorkerResponse,
} from '@embedpdf/engine-core/runtime';

import { NOT_CLONEABLE_REASON, type Transport } from './Transport';

interface InitReadyMsg {
  kind: 'ready';
}
interface InitErrorMsg {
  kind: 'init-error';
  error: string;
}

/**
 * The worker's script never ran: a URL that isn't served, a policy that blocks it, a syntax
 * error. Apart from a worker that ran and failed to initialize, which says why itself.
 */
export class WorkerStartError extends Error {}

/**
 * Latch a live worker's readiness handshake now, before anything else runs.
 *
 * A dedicated worker starts initializing the moment `new Worker()` executes,
 * and its `ready` / `init-error` message is dropped if no listener is attached
 * when it fires. Any code that accepts an already-created `Worker` but defers
 * the transport (lazy engine boot) must therefore attach this latch
 * synchronously at accept time, then hand the promise to
 * {@link BrowserWorkerTransport.spawn} — otherwise a worker that finishes
 * booting before the first engine operation would hang the handshake forever.
 */
export function watchWorkerReady(worker: Worker): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    // The handshake can end three ways, and only one is a message: a worker
    // whose script never runs (bad URL, CSP-rejected, syntax error, module
    // resolution failure) fires `error` instead — without these listeners the
    // promise would hang forever. Deliberately no timeout: a slow wasm fetch
    // + compile on a weak device is legitimate, and `error`/`messageerror`
    // already cover every worker-never-starts case.
    const settle = (done: () => void) => {
      worker.removeEventListener('message', onReady);
      worker.removeEventListener('error', onError);
      worker.removeEventListener('messageerror', onMessageError);
      done();
    };
    const onReady = (e: MessageEvent) => {
      const data = e.data as InitReadyMsg | InitErrorMsg;
      if (!data || typeof data !== 'object' || !('kind' in data)) return;
      if (data.kind === 'ready') {
        settle(resolve);
      } else if (data.kind === 'init-error') {
        settle(() => reject(new Error(`worker failed to initialize: ${data.error}`)));
      }
    };
    const onError = (e: ErrorEvent) => {
      settle(() =>
        reject(
          new WorkerStartError(
            `worker failed to start: ${
              e.message ||
              'script error — bad worker URL, a Content-Security-Policy that blocks it, or a syntax error in the worker script'
            }`,
          ),
        ),
      );
    };
    const onMessageError = () => {
      settle(() => reject(new Error('worker handshake message could not be deserialized')));
    };
    worker.addEventListener('message', onReady);
    worker.addEventListener('error', onError);
    worker.addEventListener('messageerror', onMessageError);
  });
}

/**
 * Browser-only Web Worker transport. The worker is spawned externally and
 * passed in here, which keeps this package independent of any specific
 * bundler primitive (Vite's `?worker`, Webpack 5's `new URL(...)`, etc.).
 *
 * The worker entry is in src/worker/worker-entry.ts and consumers wire it
 * up using their bundler's worker convention.
 */
export class BrowserWorkerTransport implements Transport {
  private readonly listeners = new Set<(msg: WorkerResponse) => void>();
  private readonly onMessageBound: (e: MessageEvent) => void;

  /**
   * Wrap a worker and wait for its init handshake. Pass `ready` when the
   * worker existed before this call (see {@link watchWorkerReady}); omit it
   * only when the worker was created in the same tick, where no handshake
   * message can have fired yet.
   */
  static async spawn(worker: Worker, ready?: Promise<void>): Promise<BrowserWorkerTransport> {
    const transport = new BrowserWorkerTransport(worker);
    await (ready ?? watchWorkerReady(worker));
    return transport;
  }

  private constructor(private readonly worker: Worker) {
    this.onMessageBound = (e: MessageEvent) => this.handleMessage(e);
    worker.addEventListener('message', this.onMessageBound);
  }

  send(pack: WirePack<WorkerRequest>): void {
    try {
      this.worker.postMessage(pack.payload, pack.transfer as Transferable[]);
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'DataCloneError')) throw cause;
      const operation = pack.payload.kind;
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `Cannot send ${operation} to the engine worker. An argument could not be cloned. Use plain data, such as a Svelte $state.snapshot() or a Vue toRaw() value.`,
        { cause, details: { operation, reason: NOT_CLONEABLE_REASON } },
      );
    }
  }

  onMessage(handler: (msg: WorkerResponse) => void): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  async terminate(): Promise<void> {
    this.worker.removeEventListener('message', this.onMessageBound);
    this.listeners.clear();
    this.worker.terminate();
  }

  private handleMessage(e: MessageEvent): void {
    const data = e.data as WorkerResponse | InitReadyMsg | InitErrorMsg;
    if (!data || typeof data !== 'object' || !('kind' in data)) return;
    if (data.kind === 'ready' || data.kind === 'init-error') return;
    for (const fn of this.listeners) {
      try {
        fn(data);
      } catch {
        // ignore subscriber errors
      }
    }
  }
}
