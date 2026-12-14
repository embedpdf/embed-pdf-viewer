import { PageScaleInputSchema } from '@embedpdf/engine-core/wire';
import { Buffer } from 'node:buffer';

import {
  EngineError,
  EngineErrorCode,
  wirePack,
  type PageImageOptions,
  type PageNetworkRenderFormat,
  type DocCapability,
  type PageExtractInput,
  type PageFlattenInput,
  type PageNameInput,
  type PageRemoveNameInput,
  type WorkerJobId,
  resolvePageExtract,
  toPageRef,
} from '@embedpdf/engine-core/runtime';
import {
  decodeContentToken,
  decodeRenderToken,
  pageRenderOptionsFromImageOptions,
  PageExtractInputSchema,
  PageFlattenInputSchema,
  PageNameInputSchema,
  PageNetworkRenderFormatSchema,
  PageRemoveNameInputSchema,
  PAGE_PICTURES,
  pagePictureQuerySchema,
  type ManifestPage,
  type TokenPin,
  type PageRenderFamilySpec,
} from '@embedpdf/engine-core/wire';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import {
  holdsCapability,
  requireLayerCapability,
  requireLayerDocAccessOnly,
  requireLayerResource,
} from '../app/jwt-plugin';
import { requireSharedDocRead } from './_planeGuard';
import type { DerivedRenderService } from '../services/DerivedRenderService';
import type { DocumentService, OpenContext } from '../services/DocumentService';
import type { LayerService } from '../services/LayerService';
import type { SharpImageEncoder } from '../render/SharpImageEncoder';
import {
  abortSignalOf,
  parseOrInvalidArg,
  parseTokenOrInvalidArg,
  readAtPins,
  resolvePageKeyParam,
  resolvePageRefToNumber,
  setImmutableCache,
  setNoStore,
  unflattenOrInvalidArg,
  type SchemaLike,
} from './_helpers';

interface PageRouteDeps {
  documentService: DocumentService;
  layerService: LayerService;
  imageEncoder: SharpImageEncoder;
  /** Encode renders in the engine worker by default. `false` is
   *  the one-release escape hatch (`CLOUDPDF_ENCODE_IN_ENGINE=0`) that keeps
   *  API-side sharp on the raw raster kinds. */
  encodeInEngine?: boolean;
  /** The derived-artifact plane for renders (absent = legacy compute-only). */
  derivedRenders?: DerivedRenderService;
}

type ReadScope =
  | { kind: 'base'; ctx: OpenContext; docId: string }
  | { kind: 'layer'; ctx: OpenContext; docId: string; layerName: string };

export async function registerPageRoutes(app: FastifyInstance, deps: PageRouteDeps): Promise<void> {
  const { documentService, layerService, imageEncoder, derivedRenders } = deps;
  const encodeInEngine = deps.encodeInEngine ?? true;

  // Doc-level shared routes (plane-scope model): served from the base worker
  // session; visible through a layer-pinned token only while every plane the
  // resource depends on is inherited (`requireSharedDocRead` is the one
  // door — auth chain + origin plane guard).

  app.get('/v1/docs/:docId/text/pages/:pageKey/data@:token', async (req, reply) => {
    const { docId, pageKey, token } = req.params as {
      docId: string;
      pageKey: string;
      token: string;
    };
    const ctx = await requireSharedDocRead(req, documentService, docId, 'page-text', ['content']);
    return readPageText({
      documentService,
      reply,
      signal: abortSignalOf(reply),
      scope: { kind: 'base', ctx, docId },
      pageObjectNumber: resolvePageKeyParam(pageKey),
      requested: parseTokenOrInvalidArg(decodeContentToken, token, 'contentVersion token'),
    });
  });

  app.get('/v1/docs/:docId/text/pages/:pageKey/data', async (req, reply) => {
    const { docId, pageKey } = req.params as { docId: string; pageKey: string };
    const ctx = await requireSharedDocRead(req, documentService, docId, 'page-text', ['content']);
    return readPageText({
      documentService,
      reply,
      signal: abortSignalOf(reply),
      scope: { kind: 'base', ctx, docId },
      pageObjectNumber: resolvePageKeyParam(pageKey),
    });
  });

  app.get('/v1/docs/:docId/geometry/pages/:pageKey/data@:token', async (req, reply) => {
    const { docId, pageKey, token } = req.params as {
      docId: string;
      pageKey: string;
      token: string;
    };
    const ctx = await requireSharedDocRead(req, documentService, docId, 'page-geometry', [
      'content',
    ]);
    return readPageGeometry({
      documentService,
      reply,
      signal: abortSignalOf(reply),
      scope: { kind: 'base', ctx, docId },
      pageObjectNumber: resolvePageKeyParam(pageKey),
      requested: parseTokenOrInvalidArg(decodeContentToken, token, 'contentVersion token'),
    });
  });

  app.get('/v1/docs/:docId/geometry/pages/:pageKey/data', async (req, reply) => {
    const { docId, pageKey } = req.params as { docId: string; pageKey: string };
    const ctx = await requireSharedDocRead(req, documentService, docId, 'page-geometry', [
      'content',
    ]);
    return readPageGeometry({
      documentService,
      reply,
      signal: abortSignalOf(reply),
      scope: { kind: 'base', ctx, docId },
      pageObjectNumber: resolvePageKeyParam(pageKey),
    });
  });

  // The page pictures, one per path (`PAGE_PICTURES`): the four families on
  // screen, as thumbnails, and printed at each print tier. Each needs its own
  // rights and depends on its own planes, at the document's path and a layer's.
  for (const spec of PAGE_PICTURES) {
    const route = `/v1/docs/:docId/${spec.path}/:pageKey/data`;
    const render = async (
      req: FastifyRequest,
      reply: FastifyReply,
      token: string | undefined,
    ): Promise<unknown> => {
      const { docId, pageKey } = req.params as { docId: string; pageKey: string };
      const ctx = await requireSharedDocRead(
        req,
        documentService,
        docId,
        spec.resource,
        spec.planes,
      );
      return renderPageImage({
        documentService,
        imageEncoder,
        encodeInEngine,
        ...(derivedRenders ? { derivedRenders } : {}),
        reply,
        signal: abortSignalOf(reply),
        scope: { kind: 'base', ctx, docId },
        picture: spec,
        pageObjectNumber: resolvePageKeyParam(pageKey),
        ...(token !== undefined
          ? { tokenQuery: parseTokenOrInvalidArg(decodeRenderToken, token, 'render token') }
          : {}),
        query: req.query,
      });
    };
    app.get(`${route}@:token`, (req, reply) =>
      render(req, reply, (req.params as { token: string }).token),
    );
    app.get(route, (req, reply) => render(req, reply, undefined));
  }

  app.get(
    '/v1/docs/:docId/layers/:layerName/text/pages/:pageKey/data@:token',
    async (req, reply) => {
      const { docId, layerName, pageKey, token } = req.params as {
        docId: string;
        layerName: string;
        pageKey: string;
        token: string;
      };
      const accessCtx = requireLayerDocAccessOnly(req, docId, layerName);
      const permissionFlags = await documentService.getEffectivePermissionFlags(
        accessCtx,
        docId,
        layerName,
      );
      const ctx = requireLayerResource(req, docId, layerName, 'layer-page-text', permissionFlags);
      return readPageText({
        documentService,
        reply,
        signal: abortSignalOf(reply),
        scope: { kind: 'layer', ctx, docId, layerName },
        pageObjectNumber: resolvePageKeyParam(pageKey),
        requested: parseTokenOrInvalidArg(decodeContentToken, token, 'contentVersion token'),
      });
    },
  );

  app.get('/v1/docs/:docId/layers/:layerName/text/pages/:pageKey/data', async (req, reply) => {
    const { docId, layerName, pageKey } = req.params as {
      docId: string;
      layerName: string;
      pageKey: string;
    };
    const accessCtx = requireLayerDocAccessOnly(req, docId, layerName);
    const permissionFlags = await documentService.getEffectivePermissionFlags(
      accessCtx,
      docId,
      layerName,
    );
    const ctx = requireLayerResource(req, docId, layerName, 'layer-page-text', permissionFlags);
    return readPageText({
      documentService,
      reply,
      signal: abortSignalOf(reply),
      scope: { kind: 'layer', ctx, docId, layerName },
      pageObjectNumber: resolvePageKeyParam(pageKey),
    });
  });

  app.get(
    '/v1/docs/:docId/layers/:layerName/geometry/pages/:pageKey/data@:token',
    async (req, reply) => {
      const { docId, layerName, pageKey, token } = req.params as {
        docId: string;
        layerName: string;
        pageKey: string;
        token: string;
      };
      const accessCtx = requireLayerDocAccessOnly(req, docId, layerName);
      const permissionFlags = await documentService.getEffectivePermissionFlags(
        accessCtx,
        docId,
        layerName,
      );
      const ctx = requireLayerResource(
        req,
        docId,
        layerName,
        'layer-page-geometry',
        permissionFlags,
      );
      return readPageGeometry({
        documentService,
        reply,
        signal: abortSignalOf(reply),
        scope: { kind: 'layer', ctx, docId, layerName },
        pageObjectNumber: resolvePageKeyParam(pageKey),
        requested: parseTokenOrInvalidArg(decodeContentToken, token, 'contentVersion token'),
      });
    },
  );

  app.get('/v1/docs/:docId/layers/:layerName/geometry/pages/:pageKey/data', async (req, reply) => {
    const { docId, layerName, pageKey } = req.params as {
      docId: string;
      layerName: string;
      pageKey: string;
    };
    const accessCtx = requireLayerDocAccessOnly(req, docId, layerName);
    const permissionFlags = await documentService.getEffectivePermissionFlags(
      accessCtx,
      docId,
      layerName,
    );
    const ctx = requireLayerResource(req, docId, layerName, 'layer-page-geometry', permissionFlags);
    return readPageGeometry({
      documentService,
      reply,
      signal: abortSignalOf(reply),
      scope: { kind: 'layer', ctx, docId, layerName },
      pageObjectNumber: resolvePageKeyParam(pageKey),
    });
  });

  for (const spec of PAGE_PICTURES) {
    const route = `/v1/docs/:docId/layers/:layerName/${spec.path}/:pageKey/data`;
    const render = async (
      req: FastifyRequest,
      reply: FastifyReply,
      token: string | undefined,
    ): Promise<unknown> => {
      const { docId, layerName, pageKey } = req.params as {
        docId: string;
        layerName: string;
        pageKey: string;
      };
      const accessCtx = requireLayerDocAccessOnly(req, docId, layerName);
      const permissionFlags = await documentService.getEffectivePermissionFlags(
        accessCtx,
        docId,
        layerName,
      );
      const ctx = requireLayerResource(req, docId, layerName, spec.layerResource, permissionFlags);
      return renderPageImage({
        documentService,
        imageEncoder,
        encodeInEngine,
        ...(derivedRenders ? { derivedRenders } : {}),
        reply,
        signal: abortSignalOf(reply),
        scope: { kind: 'layer', ctx, docId, layerName },
        picture: spec,
        pageObjectNumber: resolvePageKeyParam(pageKey),
        ...(token !== undefined
          ? { tokenQuery: parseTokenOrInvalidArg(decodeRenderToken, token, 'render token') }
          : {}),
        query: req.query,
      });
    };
    app.get(`${route}@:token`, (req, reply) =>
      render(req, reply, (req.params as { token: string }).token),
    );
    app.get(route, (req, reply) => render(req, reply, undefined));
  }

  app.get('/v1/docs/:docId/layers/:layerName/pages/:pageKey/viewports', async (req, reply) => {
    const { docId, layerName, pageKey } = req.params as {
      docId: string;
      layerName: string;
      pageKey: string;
    };
    const access = requireLayerDocAccessOnly(req, docId, layerName);
    const bits = await documentService.getEffectivePermissionFlags(access, docId, layerName);
    const ctx = requireLayerCapability(req, docId, layerName, 'doc.open', bits);
    setNoStore(reply);
    const viewports = await documentService.readPageViewports(
      ctx,
      docId,
      layerName,
      resolvePageKeyParam(pageKey),
      abortSignalOf(reply),
    );
    return { viewports };
  });
  app.put('/v1/docs/:docId/layers/:layerName/pages/:pageKey/scale', async (req, reply) => {
    const { docId, layerName, pageKey } = req.params as {
      docId: string;
      layerName: string;
      pageKey: string;
    };
    const access = requireLayerDocAccessOnly(req, docId, layerName);
    const bits = await documentService.getEffectivePermissionFlags(access, docId, layerName);
    const protection = await documentService.getProtection(access, docId, layerName);
    const ctx = requireLayerCapability(
      req,
      docId,
      layerName,
      'doc.annotate.modify',
      bits,
      protection,
    );
    const body = parseOrInvalidArg(PageScaleInputSchema, req.body, 'request body');
    setNoStore(reply);
    return layerService.setPageScale(
      ctx,
      { docId, layerName, pageObjectNumber: resolvePageKeyParam(pageKey), measure: body.measure },
      abortSignalOf(reply),
    );
  });

  // Named pages are layout: registering/renaming/removing a `/Names /Pages`
  // entry is a page-structure mutation like the page changes (same gate,
  // same docVersion + layoutVersion bump, read back via /layout).
  app.post('/v1/docs/:docId/layers/:layerName/pages/names', async (req, reply) => {
    const { docId, layerName } = req.params as {
      docId: string;
      layerName: string;
    };
    const accessCtx = requireLayerDocAccessOnly(req, docId, layerName);
    const permissionFlags = await documentService.getEffectivePermissionFlags(
      accessCtx,
      docId,
      layerName,
    );
    const protection = await documentService.getProtection(accessCtx, docId, layerName);
    const ctx = requireLayerCapability(
      req,
      docId,
      layerName,
      'doc.pages.assemble',
      permissionFlags,
      protection,
    );
    const body = parseOrInvalidArg<PageNameInput>(
      PageNameInputSchema as unknown as SchemaLike<PageNameInput>,
      req.body,
      'request body',
    );

    setNoStore(reply);
    return layerService.setPageName(ctx, { docId, layerName, ...body }, abortSignalOf(reply));
  });

  app.post('/v1/docs/:docId/layers/:layerName/pages/names/delete', async (req, reply) => {
    const { docId, layerName } = req.params as {
      docId: string;
      layerName: string;
    };
    const accessCtx = requireLayerDocAccessOnly(req, docId, layerName);
    const permissionFlags = await documentService.getEffectivePermissionFlags(
      accessCtx,
      docId,
      layerName,
    );
    const protection = await documentService.getProtection(accessCtx, docId, layerName);
    const ctx = requireLayerCapability(
      req,
      docId,
      layerName,
      'doc.pages.assemble',
      permissionFlags,
      protection,
    );
    const body = parseOrInvalidArg<PageRemoveNameInput>(
      PageRemoveNameInputSchema as unknown as SchemaLike<PageRemoveNameInput>,
      req.body,
      'request body',
    );

    setNoStore(reply);
    return layerService.removePageName(
      ctx,
      { docId, layerName, name: body.name },
      abortSignalOf(reply),
    );
  });

  app.post('/v1/docs/:docId/layers/:layerName/pages/extract', async (req, reply) => {
    const { docId, layerName } = req.params as {
      docId: string;
      layerName: string;
    };
    const ctx = requireLayerDocAccessOnly(req, docId, layerName);
    const permissionFlags = await documentService.getEffectivePermissionFlags(
      ctx,
      docId,
      layerName,
    );
    const protection = await documentService.getProtection(ctx, docId, layerName);
    const body = parseOrInvalidArg<PageExtractInput>(
      PageExtractInputSchema as unknown as SchemaLike<PageExtractInput>,
      req.body,
      'request body',
    );
    // Extract egresses content bytes (a partial download) — gated by
    // `doc.download` like /download, not `doc.pages.assemble`: it reads,
    // never restructures. A flattened copy also passes on
    // `doc.download.flattened`, and paints only what the caller may read.
    // The same check as the local engine's (`resolvePageExtract`).
    const holds = (capability: DocCapability) =>
      holdsCapability(ctx, capability, permissionFlags, protection);
    const flatten = resolvePageExtract(body, {
      download: holds('doc.download'),
      downloadFlattened: holds('doc.download.flattened'),
      annotations: holds('doc.annotate.read'),
      formFields: holds('doc.forms.read'),
    });

    const bytes = await documentService.extractLayerPages(
      ctx,
      docId,
      layerName,
      body.pages.map(resolvePageRefToNumber),
      flatten,
      abortSignalOf(reply),
    );
    setNoStore(reply);
    reply.type('application/pdf');
    return reply.send(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  });

  app.post('/v1/docs/:docId/layers/:layerName/pages/flatten', async (req, reply) => {
    const { docId, layerName } = req.params as { docId: string; layerName: string };
    const accessCtx = requireLayerDocAccessOnly(req, docId, layerName);
    const permissionFlags = await documentService.getEffectivePermissionFlags(
      accessCtx,
      docId,
      layerName,
    );
    const protection = await documentService.getProtection(accessCtx, docId, layerName);
    const ctx = requireLayerCapability(
      req,
      docId,
      layerName,
      'doc.pages.modify',
      permissionFlags,
      protection,
    );
    // Flatten deletes page annotations as it paints them, so page-content
    // authority alone is insufficient. This deliberately excludes collab-
    // scoped annotation writers from the bulk page endpoint.
    requireLayerCapability(
      req,
      docId,
      layerName,
      'doc.annotate.modify',
      permissionFlags,
      protection,
    );
    const raw = (req.body ?? {}) as { pages?: unknown; usage?: unknown };
    const body = parseOrInvalidArg<PageFlattenInput>(
      PageFlattenInputSchema as unknown as SchemaLike<PageFlattenInput>,
      { pages: raw.pages, usage: raw.usage ?? 'display' },
      'request body',
    );

    setNoStore(reply);
    return layerService.flattenPages(
      ctx,
      {
        docId,
        layerName,
        pages: body.pages,
        usage: body.usage,
      },
      abortSignalOf(reply),
    );
  });
}

function rejectQueryParamsOnTokenUrl(query: unknown): void {
  if (query && typeof query === 'object' && Object.keys(query).length > 0) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      'versioned render URLs must encode render options in the path token, not query params',
    );
  }
}

async function renderPageImage(input: {
  documentService: DocumentService;
  imageEncoder: SharpImageEncoder;
  encodeInEngine: boolean;
  derivedRenders?: DerivedRenderService;
  reply: FastifyReply;
  signal: AbortSignal;
  scope: ReadScope;
  /**
   * The picture this route serves (`PAGE_PICTURES`), at both the doc and
   * layer tiers. The token says nothing of what the picture draws or whether
   * it prints; the picture's query schema takes exactly its own pins, so a
   * contradictory request fails the parse instead of needing a guard.
   */
  picture: PageRenderFamilySpec;
  pageObjectNumber: number;
  tokenQuery?: Record<string, string>;
  query: unknown;
}) {
  const { page, baseSha } = await resolvePageAndManifestForRead(input);
  if (input.tokenQuery !== undefined) rejectQueryParamsOnTokenUrl(input.query);
  // Both token and query strings arrive as flat string maps. Generic
  // `unflatten` turns dotted keys (`viewport.kind`, `target.rect.x`) into
  // the nested object the family's schema expects. The schema then coerces,
  // validates, and shapes the result into `PageRenderQuery` (stamping what
  // the family draws).
  const flatInput = (input.tokenQuery ?? input.query) as Record<string, unknown>;
  const where = input.tokenQuery === undefined ? 'render query' : 'render token';
  const parsedQuery = parseOrInvalidArg(
    pagePictureQuerySchema(input.picture),
    unflattenOrInvalidArg(flatInput, where),
    where,
  );
  const imageOptions: PageImageOptions = parsedQuery.options;
  // Format lives in the token (versioned) or query (unversioned). The Zod
  // schema enforces "format required when versioned", so the unversioned
  // fallback is the only place a default applies.
  const format: PageNetworkRenderFormat = parseOrInvalidArg(
    PageNetworkRenderFormatSchema,
    imageOptions.format ?? 'webp',
    'render format',
  );

  // A versioned request carries every pin of its family; each must be current,
  // and so must the base the store files the picture under.
  const assertPinsCurrent = (current: { page: ManifestPage; baseSha: string }) => {
    for (const pin of input.picture.pins) {
      const requested = parsedQuery[pin];
      if (requested === undefined || requested === current.page.cache[pin]) continue;
      throw new EngineError(
        EngineErrorCode.NotFound,
        `render ${pin} ${requested} no longer current (current=${current.page.cache[pin]}) for page ${input.pageObjectNumber}`,
      );
    }
    if (current.baseSha !== baseSha) {
      throw new EngineError(
        EngineErrorCode.NotFound,
        `render of base ${baseSha} no longer current (current=${current.baseSha}) for page ${input.pageObjectNumber}`,
      );
    }
  };
  const token = parsedQuery.pin && { kind: 'render' as const, pin: parsedQuery.pin };
  const pinned = token !== undefined;
  try {
    assertPinsCurrent({ page, baseSha });
  } catch (err) {
    setNoStore(input.reply);
    throw err;
  }
  const atPins = <T>(read: () => Promise<T>): Promise<T> =>
    readAtPins({
      documentService: input.documentService,
      reply: input.reply,
      docId: input.scope.docId,
      layerName: input.scope.kind === 'layer' ? input.scope.layerName : undefined,
      assertCurrent: async () => assertPinsCurrent(await resolvePageAndManifestForRead(input)),
      read,
      token,
    });

  // ── The derived-artifact plane ───────────────────────────────────────
  // Lattice renders are durable: URL space == artifact space at canonical
  // points. Off-lattice tokens are rejected when enforcement is on (the
  // storage-DoS guard); until the SDK ships its `snap` helper they fall
  // through to the legacy compute-only path below. A print picture has one
  // size per page and tier, and a thumbnail one per page, both off the
  // lattice: they are never classified, so never stored or refused here, and
  // their versioned URLs are still cached. A request that names another
  // engine value than this server's is answered uncached (see readAtPins),
  // so it never reaches the store either.
  const derived = input.derivedRenders;
  const ownEngine =
    token !== undefined &&
    token.pin.engine === (await input.documentService.engineValues.of('render'));
  const classification =
    ownEngine && input.picture.print === null && !input.picture.thumbnail
      ? derived?.classify({
          imageOptions,
          format,
          family: input.picture.family,
          pins: parsedQuery,
        })
      : undefined;
  // Enforcement is scoped to full-page requests: rect targets belong to
  // the tile policy once advertised and stay compute-only until then;
  // otherwise flipping `enforce` would 400 every region render.
  if (
    derived !== undefined &&
    derived.enforced &&
    input.tokenQuery !== undefined &&
    classification !== undefined &&
    classification.fullPage &&
    !classification.onLattice
  ) {
    setNoStore(input.reply);
    derived.rejectOffLattice();
  }

  const ensureScopeOnPool = async () => {
    if (input.scope.kind === 'layer') {
      await input.documentService.ensureLayerOnPool(
        input.scope.ctx,
        input.scope.docId,
        input.scope.layerName,
      );
    }
  };
  // Every server render carries the deployment's output-pixel budget —
  // the worker rejects before allocating (degenerate-geometry guard).
  const preparedRenderOptions = () => ({
    ...pageRenderOptionsFromImageOptions(imageOptions),
    ...(derived !== undefined ? { maxOutputPixels: derived.maxRenderPixels } : {}),
  });
  // Each render runs under the signal of whoever waits for it: this request,
  // or a shared render every waiting request can leave (see getOrRender).
  const renderRaster = async (signal: AbortSignal) => {
    await ensureScopeOnPool();
    const build = (jobId: WorkerJobId) =>
      wirePack({
        kind: 'pages.render' as const,
        effect: 'read' as const,
        jobId,
        docId: input.scope.docId,
        ...(input.scope.kind === 'layer' ? { layerName: input.scope.layerName } : {}),
        page: toPageRef(input.pageObjectNumber),
        options: preparedRenderOptions(),
      });
    const scope = input.scope;
    const result = await input.documentService.readOnPool(
      scope.ctx,
      scope.docId,
      scope.kind === 'layer' ? scope.layerName : undefined,
      build,
      signal,
    );
    if (result.tag !== 'pages.render') {
      throw new EngineError(
        EngineErrorCode.WireFormat,
        `unexpected layer pages.render payload: ${result.tag}`,
      );
    }
    return result.raster;
  };
  // With in-engine encoding (the default), render and encode use one worker op — the
  // raster never leaves the worker; only the compressed image crosses
  // the engine boundary.
  const renderEncoded = async (signal: AbortSignal) => {
    await ensureScopeOnPool();
    const build = (jobId: WorkerJobId) =>
      wirePack({
        kind: 'pages.renderEncoded' as const,
        effect: 'read' as const,
        jobId,
        docId: input.scope.docId,
        ...(input.scope.kind === 'layer' ? { layerName: input.scope.layerName } : {}),
        page: toPageRef(input.pageObjectNumber),
        options: preparedRenderOptions(),
        encode: {
          format,
          ...(imageOptions.quality !== undefined ? { quality: imageOptions.quality } : {}),
        },
      });
    const scope = input.scope;
    const result = await input.documentService.readOnPool(
      scope.ctx,
      scope.docId,
      scope.kind === 'layer' ? scope.layerName : undefined,
      build,
      signal,
    );
    if (result.tag !== 'pages.renderEncoded') {
      throw new EngineError(
        EngineErrorCode.WireFormat,
        `unexpected pages.renderEncoded payload: ${result.tag}`,
      );
    }
    return result.image;
  };

  if (derived !== undefined && classification?.canonicalToken !== undefined) {
    // Read-through: object store (CDN-shaped bytes) first, one in-flight
    // producer per key, persist on miss. Store hits never touch a worker
    // session at all.
    const key =
      input.scope.kind === 'base'
        ? derived.baseKey(
            input.scope.ctx.tenantId,
            baseSha,
            input.pageObjectNumber,
            classification.canonicalToken,
            input.picture.family,
          )
        : derived.layerKey(
            input.scope.ctx.tenantId,
            input.scope.docId,
            input.scope.layerName,
            input.pageObjectNumber,
            classification.canonicalToken,
            input.picture.family,
          );
    // The pins are checked inside the render, before the store keeps it.
    // Callers that joined the render share its refusal.
    const artifact = await derived
      .getOrRender(
        key,
        (signal) =>
          atPins(async () => {
            if (input.encodeInEngine) {
              const image = await renderEncoded(signal);
              return { bytes: image.bytes, contentType: image.mimeType };
            }
            const image = await input.imageEncoder.encodeToBuffer(await renderRaster(signal), {
              format,
              quality: imageOptions.quality,
            });
            return { bytes: image.bytes, contentType: image.mimeType };
          }),
        input.signal,
      )
      .catch((err: unknown) => {
        if (EngineError.is(err, EngineErrorCode.NotFound)) setNoStore(input.reply);
        throw err;
      });
    setImmutableCache(input.reply);
    input.reply.type(artifact.contentType);
    return input.reply.send(Buffer.from(artifact.bytes));
  }

  // Compute-only path (off-lattice or unpinned): unchanged contract —
  // body plus the advisory dimension headers.
  if (input.encodeInEngine) {
    const image = await atPins(() => renderEncoded(input.signal));
    pinned ? setImmutableCache(input.reply) : setNoStore(input.reply);
    input.reply.type(image.mimeType);
    input.reply.header('X-EmbedPDF-Image-Width', String(image.width));
    input.reply.header('X-EmbedPDF-Image-Height', String(image.height));
    return input.reply.send(Buffer.from(image.bytes));
  }
  const raster = await atPins(() => renderRaster(input.signal));
  const encoded = input.imageEncoder.encode(raster, {
    format,
    quality: imageOptions.quality,
  });
  pinned ? setImmutableCache(input.reply) : setNoStore(input.reply);
  input.reply.type(encoded.mimeType);
  input.reply.header('X-EmbedPDF-Image-Width', String(raster.width));
  input.reply.header('X-EmbedPDF-Image-Height', String(raster.height));
  return input.reply.send(encoded.stream);
}

async function readPageText(input: {
  documentService: DocumentService;
  reply: FastifyReply;
  signal: AbortSignal;
  scope: ReadScope;
  pageObjectNumber: number;
  requested?: { contentVersion: number; pin: TokenPin };
}) {
  const assertCurrent = async () => {
    const page = await resolvePageForRead(input);
    if (
      input.requested !== undefined &&
      input.requested.contentVersion !== page.cache.contentVersion
    ) {
      throw new EngineError(
        EngineErrorCode.NotFound,
        `${input.scope.kind === 'layer' ? 'layer ' : ''}text version ${
          input.requested.contentVersion
        } no longer current (current=${page.cache.contentVersion}) for page ${
          input.pageObjectNumber
        }`,
      );
    }
  };
  const read = async () => {
    if (input.scope.kind === 'layer') {
      await input.documentService.ensureLayerOnPool(
        input.scope.ctx,
        input.scope.docId,
        input.scope.layerName,
      );
    }
    const build = (jobId: WorkerJobId) =>
      wirePack({
        kind: 'pages.text' as const,
        effect: 'read' as const,
        jobId,
        docId: input.scope.docId,
        ...(input.scope.kind === 'layer' ? { layerName: input.scope.layerName } : {}),
        page: toPageRef(input.pageObjectNumber),
      });
    const scope = input.scope;
    const result = await input.documentService.readOnPool(
      scope.ctx,
      scope.docId,
      scope.kind === 'layer' ? scope.layerName : undefined,
      build,
      input.signal,
    );
    if (result.tag !== 'pages.text') {
      throw new EngineError(
        EngineErrorCode.WireFormat,
        `unexpected ${input.scope.kind === 'layer' ? 'layer ' : ''}pages.text payload: ${result.tag}`,
      );
    }
    return result.snapshot;
  };
  const snapshot = await readAtPins({
    documentService: input.documentService,
    reply: input.reply,
    docId: input.scope.docId,
    layerName: input.scope.kind === 'layer' ? input.scope.layerName : undefined,
    assertCurrent,
    read,
    token: input.requested && { kind: 'text', pin: input.requested.pin },
  });

  input.requested === undefined ? setNoStore(input.reply) : setImmutableCache(input.reply);
  // The text body is immutable and keyed by contentVersion. Annotation
  // liveness (revision / weak-state) changes on a different cadence, so it
  // is intentionally not baked in here; it lives on annotation reads.
  return snapshot;
}

async function readPageGeometry(input: {
  documentService: DocumentService;
  reply: FastifyReply;
  signal: AbortSignal;
  scope: ReadScope;
  pageObjectNumber: number;
  requested?: { contentVersion: number; pin: TokenPin };
}) {
  const assertCurrent = async () => {
    const page = await resolvePageForRead(input);
    if (
      input.requested !== undefined &&
      input.requested.contentVersion !== page.cache.contentVersion
    ) {
      throw new EngineError(
        EngineErrorCode.NotFound,
        `${input.scope.kind === 'layer' ? 'layer ' : ''}geometry version ${
          input.requested.contentVersion
        } no longer current (current=${page.cache.contentVersion}) for page ${
          input.pageObjectNumber
        }`,
      );
    }
  };
  const read = async () => {
    if (input.scope.kind === 'layer') {
      await input.documentService.ensureLayerOnPool(
        input.scope.ctx,
        input.scope.docId,
        input.scope.layerName,
      );
    }
    const build = (jobId: WorkerJobId) =>
      wirePack({
        kind: 'pages.geometry' as const,
        effect: 'read' as const,
        jobId,
        docId: input.scope.docId,
        ...(input.scope.kind === 'layer' ? { layerName: input.scope.layerName } : {}),
        page: toPageRef(input.pageObjectNumber),
      });
    const scope = input.scope;
    const result = await input.documentService.readOnPool(
      scope.ctx,
      scope.docId,
      scope.kind === 'layer' ? scope.layerName : undefined,
      build,
      input.signal,
    );
    if (result.tag !== 'pages.geometry') {
      throw new EngineError(
        EngineErrorCode.WireFormat,
        `unexpected ${
          input.scope.kind === 'layer' ? 'layer ' : ''
        }pages.geometry payload: ${result.tag}`,
      );
    }
    return result.snapshot;
  };
  const snapshot = await readAtPins({
    documentService: input.documentService,
    reply: input.reply,
    docId: input.scope.docId,
    layerName: input.scope.kind === 'layer' ? input.scope.layerName : undefined,
    assertCurrent,
    read,
    token: input.requested && { kind: 'geometry', pin: input.requested.pin },
  });

  input.requested === undefined ? setNoStore(input.reply) : setImmutableCache(input.reply);
  // See readPageText: geometry is content-cached; liveness is not baked in.
  return snapshot;
}

async function resolvePageForRead(input: {
  documentService: DocumentService;
  scope: ReadScope;
  pageObjectNumber: number;
}): Promise<ManifestPage> {
  const { page } = await resolvePageAndManifestForRead(input);
  return page;
}

async function resolvePageAndManifestForRead(input: {
  documentService: DocumentService;
  scope: ReadScope;
  pageObjectNumber: number;
}): Promise<{ page: ManifestPage; baseSha: string }> {
  const manifest =
    input.scope.kind === 'layer'
      ? await input.documentService.getLayerManifest(
          input.scope.ctx,
          input.scope.docId,
          input.scope.layerName,
        )
      : await input.documentService.getManifest(input.scope.ctx, input.scope.docId);
  const page = manifest.pages.find((p) => p.page.objectNumber === input.pageObjectNumber);
  if (page) {
    return { page, baseSha: manifest.baseSha256 };
  }
  throw new EngineError(
    EngineErrorCode.NotFound,
    input.scope.kind === 'layer'
      ? `no page with object number ${input.pageObjectNumber} in layer ${input.scope.layerName} for document ${input.scope.docId}`
      : `no page with object number ${input.pageObjectNumber} in document ${input.scope.docId}`,
  );
}
