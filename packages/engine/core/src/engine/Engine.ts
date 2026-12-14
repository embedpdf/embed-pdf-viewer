import type { DocumentHandle } from './DocumentHandle';
import type { OpenInput, OpenOptions } from '../dto/OpenInput';
import { AbortablePromise } from '../promise/AbortablePromise';

/**
 * Engine contract shared by `@embedpdf/engine` and
 * `@cloudpdf/engine`. Both implementations expose the same
 * `open()` surface and return the same {@link DocumentHandle} shape;
 * the only observable difference is transport — local goes through a
 * Worker + WASM PDFium, cloud goes through HTTPS to a remote server. What
 * only the local engine can do lives on `LocalEngine` (see `isLocalEngine`).
 *
 * Authorization parity:
 *   - Cloud reads scope + identity from the doc-scoped JWT it gets at
 *     transport setup time. `OpenOptions.scope` / `OpenOptions.identity`
 *     are silently ignored by cloud (the JWT is the authority).
 *   - Local reads scope + identity from `OpenOptions.scope` /
 *     `OpenOptions.identity`. The default follows the file's permission
 *     flags and allows actions those flags do not govern.
 *
 * Both engines run the same resolver against the same `pdf.permissions`
 * expansion → identical allow/deny decisions for the same
 * scope+identity+PDF-bits inputs. The parity test at
 * `engine-core/test/scope-parity.test.ts` (commit 17) locks this in.
 */
export interface Engine {
  /**
   * Whether `open()` takes a file's own bytes (`{ kind: 'bytes' }`), such as a file someone
   * picked on their computer. The local engine does; the cloud engine opens only the documents
   * your server holds (`'id'`, `'token'`, `'grant'`).
   */
  readonly canOpenFiles: boolean;
  open(input: OpenInput, options?: OpenOptions): AbortablePromise<DocumentHandle>;
  destroy(): AbortablePromise<void>;
}

/**
 * A thunk that constructs a fresh {@link Engine}. Construction is synchronous
 * and cheap — engines allocate no live resources (no Worker, no WASM, no
 * socket) until first use — so the thunk exists purely to express ownership:
 *
 *   - Pass an `Engine` instance to an adapter (`<Viewer>`, `provideEmbedPdf`)
 *     and it is borrowed: the adapter never destroys it. You own the
 *     lifetime — the module-scope singleton case.
 *   - Pass a thunk (`() => localEngine()`) and the adapter owns the result:
 *     it calls the thunk on mount and destroys the engine on unmount. Use
 *     this for per-mount isolation (StrictMode/HMR-clean teardown,
 *     multi-viewer independence).
 *
 * Deliberately synchronous — an async thunk would reintroduce a "maybe
 * engine" that every consumer must await (the deferredEngine problem this
 * design removed). Async acquisition (dynamic `import()`, remote config)
 * belongs outside the thunk: await it, then hand over the instance. Code
 * that genuinely needs a lazily-resolved engine models that itself with
 * `Engine | Promise<Engine>` (see the stamp plugin's `assetEngine`).
 */
export type EngineFactory = () => Engine;
