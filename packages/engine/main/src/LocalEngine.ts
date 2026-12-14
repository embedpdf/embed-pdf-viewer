import {
  type SignedDocumentPolicy,
  AbortablePromise,
  assertAnnotationNamePrefix,
  checkCapability,
  CONTINUOUS_RENDER_POLICY,
  permissionFlagsOf,
  EngineError,
  EngineErrorCode,
  generateUuid,
  LOCAL_ENGINE_BRAND,
  PermissionDenied,
  wirePack,
  type ClientDocumentSync,
  type DisabledDocumentSync,
  type EngineRenderPolicy,
  type LocalDocumentHandle as LocalDocumentHandleContract,
  type LocalEngine as LocalEngineContract,
  type OpenInput,
  type OpenOptions,
  type ServerDocumentSync,
} from '@embedpdf/engine-core/runtime';

import { LocalDocumentHandle } from './document/LocalDocumentHandle';
import { OBJECT_NUMBER_POOL_SIZE } from './document/LocalObjectNumberPool';
import { LocalFontService } from './fonts/LocalFontService';
import { BrowserImageEncoder, type LocalImageEncoder } from './render/BrowserImageEncoder';
import { PortableImageEncoder } from './render/PortableImageEncoder';
import { buildHandleScopeContext, ScopeGuard } from './scope';
import type { Transport } from './transport/Transport';
import type { JobId, WorkerResultPayload } from './worker/protocol';
import { StorageBinding } from './worker/StorageBinding';
import { WorkerQueue, type JobSpec } from './worker/WorkerQueue';

export interface LocalEngineOptions {
  transport: Transport;
  concurrency?: number;
  imageEncoder?: LocalImageEncoder;
  /**
   * Deployment render policy for this engine instance — the local
   * counterpart of the lattice a cloud deployment advertises over
   * `/v1/access`, configured the same way permissions are overridden:
   * by the embedder, at construction. Advertised verbatim via
   * `doc.render.getPolicy()`; a lattice's `maxRenderPixels` budget rides
   * into every worker render, and `enforced: true` rejects off-lattice
   * requests exactly like the enforcing server does. Default:
   * `continuous` (render anything).
   */
  renderPolicy?: EngineRenderPolicy;
  /**
   * Whether this engine enforces what a document's signatures forbid
   * (`protect`, the default: a certified document loses page assembly,
   * a locked field refuses writes, a rewrite save is refused) or leaves
   * every edit to the caller (`permit`, for tools that produce or test
   * invalid files). Signature analysis never depends on it.
   */
  signedDocumentPolicy?: SignedDocumentPolicy;
}

/**
 * Local engine: speaks the same Engine interface as @cloudpdf/engine
 * but routes everything through a WorkerQueue + Transport (Web Worker or
 * inline) backed by a WASM PDFium runtime.
 */
export class LocalEngine implements LocalEngineContract {
  readonly [LOCAL_ENGINE_BRAND] = true;
  /** It opens a file's own bytes, wherever they come from. */
  readonly canOpenFiles = true;
  static fromTransport(opts: LocalEngineOptions): LocalEngine {
    return new LocalEngine(
      opts.transport,
      opts.concurrency ?? 1,
      opts.imageEncoder,
      opts.renderPolicy,
      opts.signedDocumentPolicy ?? 'protect',
    );
  }

  private readonly queue: WorkerQueue;
  private readonly imageEncoder: LocalImageEncoder;
  private readonly renderPolicy: EngineRenderPolicy;
  private shutdown?: Promise<void>;

  /**
   * Runtime font registration + fallback configuration. Present on the local
   * engine because the developer embedding the viewer controls what fonts ship
   * to the client; the cloud engine deliberately omits it. Typed as the
   * concrete {@link LocalFontService} (which satisfies {@link FontService}) so
   * package-internal collaborators — the boot pipeline's font seeding — can
   * reach its internal surface without casting.
   */
  readonly fonts: LocalFontService;
  /** The open documents' listeners for a change of the engine's fonts. */
  private readonly engineFontListeners = new Set<() => void>();

  private constructor(
    private readonly transport: Transport,
    concurrency: number,
    imageEncoder: LocalImageEncoder | undefined,
    renderPolicy: EngineRenderPolicy | undefined,
    private readonly signedDocumentPolicy: SignedDocumentPolicy,
  ) {
    this.queue = new WorkerQueue(transport, { concurrency });
    // A canvas where there is one; the portable PNG/BMP encoder elsewhere
    // (Node), so an image render works in every environment.
    this.imageEncoder =
      imageEncoder ??
      (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined'
        ? new PortableImageEncoder()
        : new BrowserImageEncoder());
    this.renderPolicy = renderPolicy ?? CONTINUOUS_RENDER_POLICY;
    // Registering a font changes the font list of every open document.
    this.fonts = new LocalFontService(this.queue, () => {
      for (const listener of this.engineFontListeners) listener();
    });
  }

  /**
   * Start booting the backing transport (Worker spawn + WASM compile) without
   * doing any work. Lazy engines boot on first use anyway; calling this
   * overlaps the boot with app initialization instead of paying for it on the
   * first `open()`. No-op for transports that are live from construction.
   */
  warmup(): void {
    if (this.shutdown) return;
    void this.transport.start?.();
  }

  open(
    input: OpenInput,
    options?: OpenOptions & { sync?: null },
  ): AbortablePromise<LocalDocumentHandleContract<DisabledDocumentSync>>;
  open(
    input: OpenInput,
    options: OpenOptions & { sync: 'client' },
  ): AbortablePromise<LocalDocumentHandleContract<ClientDocumentSync>>;
  open(
    input: OpenInput,
    options: OpenOptions & { sync: 'server' },
  ): AbortablePromise<LocalDocumentHandleContract<ServerDocumentSync>>;
  open(input: OpenInput, options?: OpenOptions): AbortablePromise<LocalDocumentHandleContract>;
  open(input: OpenInput, options?: OpenOptions): AbortablePromise<LocalDocumentHandleContract> {
    if (this.shutdown) {
      return AbortablePromise.rejectReason(
        new EngineError(EngineErrorCode.RuntimeUnavailable, 'engine destroyed'),
      );
    }

    // A session without `doc.open` could do nothing: refuse it here, before
    // the file is loaded, as the cloud refuses the token at `/head`.
    // The local default includes pdf.permissions, which grants doc.open.
    try {
      assertAnnotationNamePrefix(options?.annotationNamePrefix);
      if (options?.scope && !checkCapability('doc.open', options.scope, permissionFlagsOf(null))) {
        return AbortablePromise.rejectReason(new PermissionDenied('doc.open', 'engine-local'));
      }
    } catch (error) {
      return AbortablePromise.rejectReason(error);
    }

    // Capture the choice before a queued open builds its worker request.
    options = { ...options };
    if (options.sync != null && options.sync !== 'client' && options.sync !== 'server') {
      return AbortablePromise.rejectReason(
        new EngineError(
          EngineErrorCode.InvalidArg,
          "sync must be 'client', 'server' or null when specified",
        ),
      );
    }
    if (options.syncStorage !== undefined) {
      try {
        const userId = options.identity?.userId;
        if (
          options.sync !== 'server' ||
          typeof userId !== 'string' ||
          !userId.trim() ||
          !options.syncStorage
        )
          throw new EngineError(
            EngineErrorCode.InvalidArg,
            'syncStorage requires server order and identity.userId',
          );
        options.identity = { ...options.identity };
        const context = buildHandleScopeContext({
          scope: options.scope,
          identity: options.identity,
          pdfPermissionsBits: null,
        });
        // Both guards need the same grants even if the caller changes its array during open.
        // Leave pdf.permissions unexpanded until the file is open or unlocked.
        options.scope = [...context.scope];
        return this.openFile(input, options, {
          request: { userId, scope: options.scope },
          writer: new StorageBinding(options.syncStorage, userId),
        });
      } catch (error) {
        return AbortablePromise.rejectReason(error);
      }
    }
    return this.openFile(input, options);
  }

  private openFile(
    input: OpenInput,
    options: OpenOptions,
    recovery?: JobSpec['recovery'],
  ): AbortablePromise<LocalDocumentHandle> {
    if (input.kind === 'bytes') {
      return this.openBytes(input, options, recovery);
    }

    if (input.kind === 'layerBytes') {
      return this.openLayerBytes(input, options, recovery);
    }

    if (input.kind === 'layerFile') {
      return this.openLayerFile(input, options, recovery);
    }

    return AbortablePromise.rejectReason(
      new EngineError(
        EngineErrorCode.InvalidArg,
        `local engine only supports OpenInput.kind === 'bytes', 'layerBytes' or 'layerFile' (got '${input.kind}')`,
      ),
    );
  }

  /** A layer over a base file: PDFium range-reads the base from disk (Node runtimes only). */
  private openLayerFile(
    input: Extract<OpenInput, { kind: 'layerFile' }>,
    options: OpenOptions,
    recovery?: JobSpec['recovery'],
  ): AbortablePromise<LocalDocumentHandle> {
    const queue = this.queue;
    const password = options?.password ?? null;
    const docId = input.id ?? generateUuid();
    // Every open is its own session, as on the cloud engine.
    const sessionId = `local:${generateUuid()}`;
    const baseKey = input.baseKey ?? input.basePath;
    const artifactBytes =
      input.layer?.kind === 'artifact' ? toArrayBuffer(input.layer.bytes) : undefined;
    const layer =
      input.layer?.kind === 'artifact-file'
        ? ({ kind: 'artifact-file', path: input.layer.path } as const)
        : artifactBytes === undefined
          ? ({ kind: 'fresh' } as const)
          : ({ kind: 'artifact', bytes: artifactBytes } as const);
    const transfer = artifactBytes ? [artifactBytes] : [];
    const signedDocumentPolicy = this.signedDocumentPolicy;
    const baseSha256 = input.baseSha256;

    const submission = queue.enqueue<WorkerResultPayload>({
      recovery,
      buildPack: (jobId: JobId) =>
        wirePack(
          {
            kind: 'open.layerFileBase',
            effect: 'open',
            jobId,
            docId,
            baseKey,
            basePath: input.basePath,
            layer,
            password,
            signedDocumentPolicy,
            ...(baseSha256 ? { baseSha256 } : {}),
            reserveObjectNumbers: OBJECT_NUMBER_POOL_SIZE,
            annotationNamePrefix: options?.annotationNamePrefix,
            ...(options?.sync ? { sync: { session: sessionId, order: options.sync } } : {}),
          },
          transfer,
        ),
    });

    return this.openResult(submission, sessionId, options);
  }

  private openBytes(
    input: Extract<OpenInput, { kind: 'bytes' }>,
    options: OpenOptions,
    recovery?: JobSpec['recovery'],
  ): AbortablePromise<LocalDocumentHandle> {
    const queue = this.queue;
    const password = options?.password ?? null;
    const buffer = toArrayBuffer(input.bytes);
    const docId = input.id ?? generateUuid();
    // Every open is its own session, as on the cloud engine.
    const sessionId = `local:${generateUuid()}`;
    const signedDocumentPolicy = this.signedDocumentPolicy;

    const submission = queue.enqueue<WorkerResultPayload>({
      recovery,
      // open() is the one current producer that actually carries a buffer.
      // The buffer reference appears once in the payload and once in the
      // transfer manifest — same object, marked for zero-copy move so the
      // sender's `buffer.byteLength` becomes 0 after the transport hands
      // it off to the worker.
      buildPack: (jobId: JobId) =>
        wirePack(
          {
            kind: 'open.fatMem',
            effect: 'open',
            jobId,
            docId,
            bytes: buffer,
            password,
            signedDocumentPolicy,
            reserveObjectNumbers: OBJECT_NUMBER_POOL_SIZE,
            annotationNamePrefix: options?.annotationNamePrefix,
            ...(options?.sync ? { sync: { session: sessionId, order: options.sync } } : {}),
          },
          [buffer],
        ),
    });

    return this.openResult(submission, sessionId, options);
  }

  private openLayerBytes(
    input: Extract<OpenInput, { kind: 'layerBytes' }>,
    options: OpenOptions,
    recovery?: JobSpec['recovery'],
  ): AbortablePromise<LocalDocumentHandle> {
    const queue = this.queue;
    const password = options?.password ?? null;
    const docId = input.id ?? generateUuid();
    // Every open is its own session, as on the cloud engine.
    const sessionId = `local:${generateUuid()}`;
    const baseKey = input.baseKey ?? docId;
    const baseBytes = toArrayBuffer(input.baseBytes);
    const artifactBytes =
      input.layer?.kind === 'artifact' ? toArrayBuffer(input.layer.bytes) : undefined;
    const layer =
      artifactBytes === undefined
        ? ({ kind: 'fresh' } as const)
        : ({ kind: 'artifact', bytes: artifactBytes } as const);
    const transfer = artifactBytes ? [baseBytes, artifactBytes] : [baseBytes];
    const signedDocumentPolicy = this.signedDocumentPolicy;
    const baseSha256 = input.baseSha256;

    const submission = queue.enqueue<WorkerResultPayload>({
      recovery,
      buildPack: (jobId: JobId) =>
        wirePack(
          {
            kind: 'open.layerMemBase',
            effect: 'open',
            jobId,
            docId,
            baseKey,
            baseBytes,
            layer,
            password,
            signedDocumentPolicy,
            ...(baseSha256 ? { baseSha256 } : {}),
            reserveObjectNumbers: OBJECT_NUMBER_POOL_SIZE,
            annotationNamePrefix: options?.annotationNamePrefix,
            ...(options?.sync ? { sync: { session: sessionId, order: options.sync } } : {}),
          },
          transfer,
        ),
    });

    return this.openResult(submission, sessionId, options);
  }

  private openResult(
    submission: AbortablePromise<WorkerResultPayload>,
    sessionId: string,
    options?: OpenOptions,
  ): AbortablePromise<LocalDocumentHandle> {
    const queue = this.queue;
    const imageEncoder = this.imageEncoder;
    return AbortablePromise.run<LocalDocumentHandle>(async (signal) => {
      const onAbort = () => submission.abort(signal.reason);
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });

      const payload = await submission;
      if (payload.tag !== 'open') {
        throw new EngineError(EngineErrorCode.WireFormat, `unexpected payload tag: ${payload.tag}`);
      }
      // Build the scope/identity/PDF-bits context for this handle. The
      // PDF bits come straight from the open response's security probe
      // (FPDF_GetDocPermissions decoded on the worker), so no extra
      // round-trip is needed.
      const guard = new ScopeGuard(
        buildHandleScopeContext({
          scope: options?.scope,
          identity: options?.identity,
          pdfPermissionsBits: payload.security.pdfPermissionsBits,
          protection: payload.protection ?? null,
          signedDocumentPolicy: this.signedDocumentPolicy,
        }),
      );
      const handle = LocalDocumentHandle.open(
        payload.docId,
        queue,
        imageEncoder,
        payload.security,
        guard,
        sessionId,
        this.renderPolicy,
        payload.objectNumbers,
        this.engineFontListeners,
        options?.sync,
        payload.hasPending,
      );
      if (payload.passwordRejected) handle.security.markPasswordRejected();
      return handle;
    });
  }

  destroy(): AbortablePromise<void> {
    const shutdown = (this.shutdown ??= this.queue
      .shutdown()
      .finally(() => this.imageEncoder.destroy?.()));
    return AbortablePromise.run(() => shutdown);
  }
}

function toArrayBuffer(input: Uint8Array | ArrayBuffer): ArrayBuffer {
  if (input instanceof ArrayBuffer) return input;
  // Copy to a fresh ArrayBuffer so we can transfer it without disturbing
  // an unrelated SharedArrayBuffer or larger view the caller still owns.
  const copy = new ArrayBuffer(input.byteLength);
  new Uint8Array(copy).set(input);
  return copy;
}
