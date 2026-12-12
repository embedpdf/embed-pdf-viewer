import * as z from '../zod';

import {
  PAGE_PRINT_FAMILIES,
  PAGE_RENDER_FAMILIES,
  PAGE_THUMBNAIL_FAMILIES,
  type PagePrintTier,
  type PageRenderFamily,
  type PageRenderFamilySpec,
  type PageRenderPin,
} from './renderFamilies';
import {
  AppearanceResourceKeysSchema,
  FieldAppearanceResourceKeysSchema,
  ImageResourceKeysSchema,
} from './resourceKeys';
import type { AnnotationList } from '../annotation/AnnotationList';
import type {
  Font,
  FontList,
  FontProgram,
  FontProgramInfo,
  FontResolution,
  FontResolveRequest,
  FontResolveRun,
  ResolvedFontRun,
} from '../dto/DocumentFonts';
import type { LayerScopes } from '../dto/LayerScopes';
import type { CustomMetadata } from '../dto/CustomMetadata';
import type { CustomMetadataPatch } from '../dto/CustomMetadataPatch';
import type { DocumentMetadata } from '../dto/DocumentMetadata';
import type { MetadataPatch } from '../dto/MetadataPatch';
import type { AnalyzeInput, ChangeAnalysis } from '../signature/analysis/types';
import type {
  BaseVersionInfo,
  DocumentProtection,
  DocumentVersionRef,
  FieldLockSpec,
  PdfRevision,
  SignatureCancelResult,
  SignatureCompleteResult,
  Signature,
  SignaturePrepared,
  SignatureSeedValue,
  SignatureSnapshot,
  ValidationInfo,
  ValidationInfoAddResult,
} from '../signature/types';
import type { PageGeometryRun, PageGeometrySnapshot } from '../dto/PageGeometrySnapshot';
import { charMapViolation } from '../text/charmap';
import type { PageLabelSection } from '../dto/PageLabelSection';
import type { PageBoxes, PageLayout } from '../dto/PageLayout';
import type { PageListSnapshot } from '../dto/PageListSnapshot';
import type { NamedPageEntry } from '../dto/NamedPage';
import type { PageImageOptions, PageNetworkRenderFormat, PageRenderQuery } from '../dto/PageRender';
import type { PageTextSnapshot } from '../dto/PageTextSnapshot';
import { PdfPageActionsSchema } from '../dto/PdfAction.schema';
import { RichTextDocumentInputSchema, RichTextDocumentSchema } from '../dto/RichText.schema';
import type { PdfSaveMode } from '../dto/PdfSaveMode';
import type { PdfPermissionFlags } from '../auth/scope';
import type { DocumentSecurityState, PdfPermissionInfo } from '../engine/DocumentSecurityService';
import type { SerializedEngineError } from '../errors/EngineError';
import { EngineValuesSchema } from './cachedReads';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import {
  FormFieldDraftSchema,
  FormFieldDTOSchema,
  FormFieldFormatSchema,
  FormFieldFormatWritableSchema,
  FormFieldPatchSchema,
  FormFieldWidgetSchema,
  FormValueEntrySchema,
  FieldAssignmentSchema,
  FieldSignatureLockSchema,
  FormWidgetSchema,
  WidgetPlacementSchema,
} from '../forms/schema';
import { FormFieldRefSchema, FormFieldValueSchema } from '../forms/schema';
import { PageMeasurementViewportSchema, PdfMeasurementSchema } from '../dto/Measure.schema';
import {
  PageBoxSchema,
  PageQuadSchema,
  PdfQuadSchema,
  PdfRectSchema,
  PdfRotationSchema,
  PdfSizeSchema,
} from '../geometry/schemas';
import type { AppearanceOutcome } from '../annotation/appearance';
import { AnnotationRefSchema } from '../annotation/base.schema';
import {
  AnnotationDraftSchema,
  AnnotationPatchSchema,
  AnnotationSchema,
  PdfLinkTargetSchema,
  PdfLinkTargetWritableSchema,
} from '../annotation/kinds';
import { WidgetDeclaration, WidgetDTOSchema, WidgetPatchSchema } from '../annotation/kinds/widget';
import type { Identity } from '../auth/scope/types';
import {
  ANNOTATION_APPEARANCE_MODES,
  type AnnotationAppearanceImageOptions,
  type AnnotationAppearanceBatch,
  type AnnotationAppearanceMode,
  type AnnotationAppearancesQuery,
  type WidgetAppearancesQuery,
} from '../dto/AnnotationRender';
import type { AttachmentList } from '../dto/Attachment';
import {
  AttachmentFileBaseSchema,
  AttachmentFileInfoSchema,
  AttachmentRefSchema,
  AttachmentSchema,
} from '../dto/Attachment.schema';
import type { CachePins } from '../dto/CachePins';
import type { DocumentManifest, ManifestPage } from '../dto/DocumentManifest';
import { PAGE_INSERT_BLANK_MAX_COUNT } from '../mutation/PageInsertBlankInput';
import type { PageInsertResult } from '../mutation/PageInsertResult';
import type { PageRestoreResult } from '../mutation/PageRestoreResult';
import type { PageFlattenInput, PageFlattenResult } from '../mutation/PageFlattenResult';
import type { PageExtractInput } from '../dto/PageExtract';
import {
  DocumentOutlineSchema,
  OutlineItemDraftSchema,
  OutlineItemPatchSchema,
  OutlineItemSchema,
} from '../dto/DocumentOutline.schema';
import { DateInputSchema, IsoDateTimeSchema } from '../dto/IsoDateTime.schema';
import { OutlineItemRefSchema } from '../identity/OutlineItemRef.schema';
import { PageRefSchema } from '../identity/PageRef.schema';
import type { PageReorderResult } from '../mutation/PageReorderResult';
import type {
  AnnotationAppearanceExportInput,
  AnnotationFlattenInput,
  AnnotationFlattenResult,
} from '../mutation/AnnotationFlattenResult';
import type { AnnotationListMutationMeta } from '../mutation/AnnotationListMutationMeta';
import type {
  AnnotationCreateResult,
  AnnotationDeleteResult,
  AnnotationReorderResult,
  AnnotationUpdateResult,
} from '../mutation/AnnotationMutationResults';
import type {
  AttachmentCreateResult,
  AttachmentDeleteResult,
  AttachmentRestoreResult,
  AttachmentMutationMeta,
} from '../mutation/AttachmentMutationResults';
import type { CustomMetadataUpdateResult } from '../mutation/CustomMetadataUpdateResult';
import type {
  FormFieldCreateResult,
  FormCalculationsReorderResult,
  FormFieldDeleteResult,
  FormFieldUpdateResult,
  FormRepairResult,
  FormMutationMeta,
  FormResetResult,
  FormSetValueResult,
  FormWidgetDeleteResult,
  FormWidgetLinkResult,
  FormWidgetRestoreResult,
  FormWidgetsReorderResult,
  FormWidgetUpdateResult,
} from '../mutation/FormMutationResults';
import type { ListPosition } from '../mutation/ListPosition';
import type { MetadataUpdateResult } from '../mutation/MetadataUpdateResult';
import type { CacheDelta, MutationMeta } from '../mutation/MutationMeta';
import type {
  OutlineCreateResult,
  OutlineDeleteResult,
  OutlineMoveResult,
  OutlineMutationMeta,
  OutlineOrder,
  OutlineRestoreResult,
  OutlineUpdateResult,
} from '../mutation/OutlineMutationResults';
import type { PageDeleteResult } from '../mutation/PageDeleteResult';
import type { PageNameInput, PageRemoveNameInput } from '../mutation/PageNameInput';
import type { PageNameResult } from '../mutation/PageNameResult';
import type { PageRotateResult } from '../mutation/PageRotateResult';
import type { RedactionApplyResult, RedactionApplyScope } from '../mutation/RedactionApplyResult';
import { fromBase64, toBase64 } from '../resource/base64';
import type {
  SearchMatch,
  SearchQuery,
  SearchRequest,
  SearchSlice,
  SearchSnippet,
} from '../search/types';
import type { PdfTextSegment } from '../text/layout';
import type { AnnotationCopyResult } from '../transfer/annotationCopy';
import type { FormCopyResult } from '../transfer/formCopy';
import type {
  AnnotationImportBody,
  AnnotationImportOptions,
  AnnotationImportResult,
} from '../transfer/annotationImport';
import type { AnnotationExportSelection } from '../transfer/exportSelection';
import type { FormExportSelection } from '../transfer/formExport';
import type {
  FormImportBody,
  FormImportOptions,
  FormImportResult,
  FormValuesImportBody,
  FormValuesImportOptions,
  FormValuesImportResult,
} from '../transfer/formImport';
import type { FormRepeatResult } from '../transfer/formRepeat';
import { closed, readsUnknownAs } from './reading';
export type { CacheDelta, MutationMeta } from '../mutation/MutationMeta';

const identityObject = z.object({
  userId: z.string().min(1).max(256).optional(),
  displayName: z.string().min(1).max(256).optional(),
  email: z.string().min(1).max(256).optional(),
  title: z.string().min(1).max(256).optional(),
  organization: z.string().min(1).max(256).optional(),
  organizationalUnit: z.string().min(1).max(256).optional(),
  groupId: z.string().min(1).max(256).optional(),
});

/** Who a session acts for; see `Identity` in `auth/scope/types.ts`. */
export const IdentitySchema: z.ZodType<Identity> = identityObject;

/** An identity a request names, which refuses a field it doesn't know. */
export const IdentityInputSchema: z.ZodType<Identity> = identityObject.strict();

export const DocumentMetadataSchema: z.ZodType<DocumentMetadata> = z.object({
  title: z.string().nullable(),
  author: z.string().nullable(),
  subject: z.string().nullable(),
  keywords: z.string().nullable(),
  producer: z.string().nullable(),
  creator: z.string().nullable(),
  createdAt: IsoDateTimeSchema.nullable(),
  modifiedAt: IsoDateTimeSchema.nullable(),
  trapped: closed(z.enum(['true', 'false', 'unknown'])),
});

/**
 * Three-state metadata patch. Mirrors annotation patch semantics:
 * `undefined` leaves a field, `null` clears it, a value sets it.
 */
export const MetadataPatchSchema: z.ZodType<MetadataPatch> = z
  .object({
    title: z.string().nullable().optional(),
    author: z.string().nullable().optional(),
    subject: z.string().nullable().optional(),
    keywords: z.string().nullable().optional(),
    producer: z.string().nullable().optional(),
    creator: z.string().nullable().optional(),
    createdAt: DateInputSchema.nullable().optional(),
    modifiedAt: DateInputSchema.nullable().optional(),
    trapped: z.enum(['true', 'false', 'unknown']).optional(),
  })
  .strict();

/** The Info dict's other keys, `{ key: value }`. */
export const CustomMetadataSchema: z.ZodType<CustomMetadata> = z.record(z.string(), z.string());

/**
 * A custom-key patch: every key is a field (string sets, `null` removes, left
 * out stays). Which keys a PDF can hold is the engine's check, so a refusal
 * names the key the same way on both engines.
 */
export const CustomMetadataPatchSchema: z.ZodType<CustomMetadataPatch> = z.record(
  z.string(),
  z.string().nullable(),
);

export const OpenDocumentResponseSchema = z.object({
  id: z.string(),
});
export type OpenDocumentResponse = z.infer<typeof OpenDocumentResponseSchema>;

/** What a PDF's permissions allow, one flag per `/P` bit: `PdfPermissionFlags`. */
export const PdfPermissionFlagsSchema: z.ZodType<PdfPermissionFlags> = z.object({
  print: z.boolean(),
  modifyContents: z.boolean(),
  copy: z.boolean(),
  modifyAnnotations: z.boolean(),
  fillForms: z.boolean(),
  copyForAccessibility: z.boolean(),
  assemble: z.boolean(),
  printHighQuality: z.boolean(),
});

/**
 * Wire shape of `GET /v1/docs/:docId/head`. Mirrors the server-side
 * `DocumentHead` interface; the schema is the source of truth so
 * older SDKs talking to newer servers degrade gracefully (extra
 * fields are accepted and ignored).
 *
 * `docVersion` is the single monotonic integer per doc; it bumps on
 * any mutation that could change the manifest's content (page list,
 * per-page content, per-page annotations), which
 * makes `/manifest@docVersion=N` fully content-addressed and cache-friendly.
 * The server's layer mutations bump it.
 */
export const DocumentHeadSchema = z.object({
  id: z.string(),
  baseSha256: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  docVersion: z.number().int().positive(),
  state: closed(z.enum(['pending', 'ready', 'failed', 'deleting'])),
  encryption: z.object({
    state: closed(z.enum(['unknown', 'none', 'encrypted', 'unsupported'])),
    requiresPassword: z.boolean().nullable(),
  }),
  permissions: z.object({
    known: z.boolean(),
    flags: PdfPermissionFlagsSchema.nullable(),
    allAllowed: z.boolean().nullable(),
    openedAs: closed(z.enum(['none', 'user', 'owner'])).nullable(),
    securityHandlerRevision: z.number().int().nullable(),
    canUpgradeToOwner: z.boolean(),
  }),
  access: z.object({
    required: z.boolean(),
    reasons: z.array(closed(z.enum(['password', 'cdn', 'permissions-unknown']))),
    endpoint: z.string().optional(),
  }),
  /**
   * The server's engine value for each kind of cached read: what it computes
   * that kind with, besides the document. Same for every document on a
   * server; a client copies its kind's value into every cached URL.
   */
  engine: EngineValuesSchema,
});
export type DocumentHead = z.infer<typeof DocumentHeadSchema>;

export const AccessRequestSchema = z.object({
  /** Deprecated: identity now rides the path
   *  (`/v1/docs/:docId/layers/:layerName/access`). Kept optional for the
   *  legacy `/v1/access` alias, which requires `docId` in the body. */
  docId: z.string().min(1).optional(),
  layerName: z.string().min(1).optional(),
  password: z.string().optional(),
  passwordGrant: z.string().optional(),
  mode: z.enum(['any', 'owner']).optional(),
  /**
   * How many object numbers the caller's editing session wants now, at
   * most 32: 8 for a new session when absent, 0 for a client that holds
   * enough.
   */
  objectNumbers: z.number().int().nonnegative().optional(),
});
export type AccessRequest = z.infer<typeof AccessRequestSchema>;

/** `first`, `first + 1`, …, `first + count - 1`. */
export const ObjectNumberRangeSchema = z.object({
  first: z.number().int().positive(),
  count: z.number().int().positive(),
});

/** See `EditSessionAccess`. */
export const EditSessionAccessSchema = z.object({
  session: closed(z.enum(['new', 'revived', 'live'])),
  expiresInSeconds: z.number().int().nonnegative(),
  objectNumbers: z.array(ObjectNumberRangeSchema),
});

/** See `EditSessionStatus`: the event stream's `session` event. */
export const EditSessionStatusSchema = z.object({
  held: z.array(ObjectNumberRangeSchema),
  expiresInSeconds: z.number().int().nonnegative(),
});

/** `POST …/object-numbers`: a bulk reservation. */
export const ObjectNumberReservationRequestSchema = z.object({
  count: z.number().int().positive(),
});

export const ObjectNumberReservationResponseSchema = z.object({
  objectNumbers: z.array(ObjectNumberRangeSchema),
  expiresInSeconds: z.number().int().nonnegative(),
});

const PdfPermissionInfoObjectSchema: z.ZodType<PdfPermissionInfo> = z.object({
  known: z.boolean(),
  allAllowed: z.boolean().nullable(),
  flags: PdfPermissionFlagsSchema,
  openedAs: closed(z.enum(['none', 'user', 'owner'])).nullable(),
  securityHandlerRevision: z.number().int().nullable(),
});

const PdfPermissionInfoSchema = PdfPermissionInfoObjectSchema.nullable();

export const DocumentSecurityStateSchema: z.ZodType<DocumentSecurityState> = z.object({
  encryption: z.object({
    state: closed(z.enum(['unknown', 'none', 'encrypted', 'unsupported'])),
    requiresPassword: z.boolean().nullable(),
  }),
  permissions: z.object({
    known: z.boolean(),
    flags: PdfPermissionFlagsSchema.nullable(),
    allAllowed: z.boolean().nullable(),
    openedAs: closed(z.enum(['none', 'user', 'owner'])).nullable(),
    securityHandlerRevision: z.number().int().nullable(),
    canUpgradeToOwner: z.boolean(),
  }),
  access: z.object({
    required: z.boolean(),
    reasons: z.array(closed(z.enum(['password', 'cdn', 'permissions-unknown']))),
    endpoint: z.string().optional(),
  }),
});

const positiveCount = z.number().int().positive();

/** See `BundleLimits`. */
export const BundleLimitsSchema = z.object({
  bundleBytes: positiveCount,
  manifestBytes: positiveCount,
  items: positiveCount,
  pages: positiveCount,
  resources: positiveCount,
  resourceBytes: positiveCount,
  imagePixels: positiveCount,
});

export const AccessResponseSchema = z.object({
  security: DocumentSecurityStateSchema,
  cdn: z.object({
    adapter: closed(
      z.enum(['none', 'cloudfront', 'cloud-cdn', 'bunny', 'azure-fd', 'custom-hmac']),
    ),
    /** When the CDN's signing for this access expires. */
    expiresAt: IsoDateTimeSchema,
    cache: z.object({
      scope: closed(z.enum(['browser-private', 'edge-shared'])),
      immutableVersionedReads: z.boolean(),
    }),
    baseUrlOverrides: z.record(z.string(), z.string()).nullable(),
    authHeader: z.object({ name: z.string(), value: z.string() }).nullable(),
    // Optional signing channels — each adapter populates the subset it uses
    signedQueryParams: z.record(z.string(), z.string()).nullable(),
    signedCookies: z
      .array(
        z.object({
          name: z.string(),
          value: z.string(),
          domain: z.string().optional(),
          path: z.string().optional(),
          expires: z.number().int().optional(),
        }),
      )
      .nullable(),
    signedPathPolicies: z
      .array(
        z.object({
          pathPrefix: z.string(),
          queryParams: z.record(z.string(), z.string()),
        }),
      )
      .nullable(),
  }),
  passwordGrant: z.string().nullable(),
  pdfPermissions: PdfPermissionInfoSchema,
  scope: z.array(z.string()),
  /**
   * Concrete capability set granted to this caller after expanding
   * `pdf.permissions` and applying resolver implication rules. Client
   * UI should drive feature visibility off this, not off raw `scope`.
   * Always present in /access responses (server populates from
   * `expandRawScope`). Sorted alphabetically for stable change
   * detection.
   */
  effectiveScope: z.array(z.string()),
  /** What the document's signatures forbid; `effectiveScope` already leaves it out. */
  protection: z.lazy(() => DocumentProtectionSchema).nullable(),
  identity: IdentitySchema,
  originPasswordPolicy: z.object({
    mode: closed(z.enum(['not-needed', 'client-retry', 'server-session'])),
  }),
  /** When the token this access was given for expires. */
  expiresAt: IsoDateTimeSchema,
  /**
   * The deployment's render lattice — the canonical parameter points the
   * server treats as durable, CDN-shared artifacts. Lives here and never in
   * the manifest: manifests are version-pinned immutable objects; the
   * lattice is mutable deployment policy. The SDK exposes it (and a pure
   * `snap` helper) but never conforms requests implicitly — the same render
   * call must not return different pixels on local vs cloud. When
   * `enforced` is true the server rejects off-lattice render tokens with
   * 400; when false, off-lattice renders are computed but not persisted.
   * Absent on older servers → treat as unenforced/unknown.
   */
  renderPolicy: z
    .object({
      /**
       * Full-page renders quantize on `viewport.width` — the bounded
       * quantity is output pixels, never zoom (PDF page space is
       * effectively unbounded, so a scale lattice bounds artifact count
       * but not size).
       */
      fullPage: z.object({
        widths: z.array(z.number().int().positive()),
      }),
      /**
       * Reserved for deep-zoom tile support: scale-based pyramid ×
       * fixed tile size, constant per-job cost. Absent until the tiling
       * plugin ships.
       */
      tiles: z
        .object({
          tileSizes: z.array(z.number().int().positive()),
          scales: z.array(z.number().positive()),
        })
        .optional(),
      /**
       * Annotation-appearance lattice — scale-based (appearances are sized
       * by `rect × scale` and must track the page's effective render scale
       * for crisp composites).
       */
      appearances: z
        .object({
          scales: z.array(z.number().positive()),
        })
        .optional(),
      /** Worker-side output budget for degenerate page geometry. */
      maxRenderPixels: z.number().int().positive().optional(),
      formats: z.array(closed(z.enum(['webp', 'png']))),
      background: closed(z.enum(['white'])),
      enforced: z.boolean(),
    })
    .optional(),
  /** The deployment's limits for an annotation import (see `BundleLimits`). */
  bundleLimits: BundleLimitsSchema,
  /** The caller's editing session (see `DocumentAccessInfo.edit`). */
  edit: EditSessionAccessSchema.optional(),
});
export type AccessResponse = z.infer<typeof AccessResponseSchema>;
export type RenderPolicy = NonNullable<AccessResponse['renderPolicy']>;

export const PdfSaveModeSchema: z.ZodType<PdfSaveMode> = z.enum(['incremental', 'rewrite']);

const engineErrorCodeValues = Object.values(EngineErrorCode) as [
  EngineErrorCode,
  ...EngineErrorCode[],
];

/** An error: the `error` of every error response, and of a refused change. */
export const EngineErrorSchema: z.ZodType<SerializedEngineError> = z.object({
  code: readsUnknownAs(z.enum(engineErrorCodeValues), EngineErrorCode.Unknown).describe(
    "Why the request failed. A newer server can add codes: read one your client doesn't know " +
      'as `Unknown`.',
  ),
  message: z.string(),
  details: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('What a code carries besides its message, as each code says.'),
});

/** Every error response's body, whichever route answers. */
export const ErrorResponseSchema = z.object({ error: EngineErrorSchema });
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

export const CachePinsSchema: z.ZodType<CachePins> = z.object({
  contentVersion: z.number().int().positive(),
  annotationVersion: z.number().int().positive(),
  widgetVersion: z.number().int().positive(),
});

/**
 * Plane scopes are derived from the version counters when a layer manifest
 * is built, never stored. Absent on base manifests: consumers treat absence
 * as all-'layer' (never wrong, only unshared).
 */
const LayerScopeValueSchema = closed(z.enum(['base', 'layer']));
export const LayerScopesSchema: z.ZodType<LayerScopes> = z.object({
  content: LayerScopeValueSchema,
  annotations: LayerScopeValueSchema,
  forms: LayerScopeValueSchema,
  layout: LayerScopeValueSchema,
  attachments: LayerScopeValueSchema,
  metadata: LayerScopeValueSchema,
  actions: LayerScopeValueSchema,
  outline: LayerScopeValueSchema,
});
export type { LayerScopes, LayerScopePlane } from '../dto/LayerScopes';

/**
 * Per-page envelope inside `DocumentManifest`: the page, plus the
 * cache-busting integers the SDK embeds in leaf URLs
 * (`/pages/:pon/text@contentVersion=N`, `/pages/:pon/annotations@annotationVersion=N`).
 *
 * `contentVersion` bumps when the page's content stream changes
 * (text, page reorder doesn't, the pon is durable). `annotationVersion`
 * bumps when /Annots gains/loses entries or when a tracked annotation
 * mutates. The server derives both from its per-layer page state.
 */
export const ManifestPageSchema: z.ZodType<ManifestPage> = z.object({
  page: PageRefSchema,
  cache: CachePinsSchema,
});
export type { ManifestPage } from '../dto/DocumentManifest';

/**
 * Wire shape of `GET /v1/docs/:docId/manifest@docVersion=N`. Content-addressed
 * by `docVersion`; safe to cache with `Cache-Control: public,
 * max-age=31536000, immutable`.
 */
export const DocumentManifestSchema = z.object({
  docVersion: z.number().int().positive(),
  layoutVersion: z.number().int().positive(),
  metadataVersion: z.number().int().positive(),
  actionsVersion: z.number().int().positive().default(1),
  attachmentsVersion: z.number().int().positive().default(1),
  annotationsVersion: z.number().int().positive().default(1),
  formsVersion: z.number().int().positive().default(1),
  outlineVersion: z.number().int().positive().default(1),
  // Absent from a server without it: its layout has no viewports (see DocumentManifest).
  viewportsVersion: z.number().int().positive().optional(),
  fontsVersion: z.number().int().positive().default(1),
  contentsVersion: z.number().int().positive().default(1),
  auditHead: z.number().int().nonnegative(),
  baseSha256: z.string(),
  // Signing fences (absent on pre-signature servers: unwritten, unknown length).
  layerVersion: z.number().int().nonnegative().default(0),
  working: z.boolean().default(false),
  baseSizeBytes: z.number().int().nonnegative().default(0),
  // Plane scopes: layer manifests only; absent = all-'layer'.
  scopes: LayerScopesSchema.optional(),
  // Defined further down; lazy so this schema can come first.
  protection: z.lazy(() => DocumentProtectionSchema).nullable(),
  pages: z.array(ManifestPageSchema),
}) as unknown as z.ZodType<DocumentManifest>;
export type { DocumentManifest } from '../dto/DocumentManifest';

/** What both engines' `annotations.list()` return, and the server's list endpoints send. */
export const AnnotationListSchema: z.ZodType<AnnotationList> = z.object({
  annotations: z.array(AnnotationSchema),
  pages: z.array(PageRefSchema),
  auditHead: z.number().int().nonnegative().optional(),
});

/**
 * Wire shape of `GET …/text/pages/:pon/data@<contentVersion>` and the
 * `pages.text` worker result: the UTF-16-faithful extraction, the character
 * space size (`charCount` — the space geometry runs tile; not `text.length`),
 * and the optional character→text anchor map. Malformed maps are rejected
 * here with the shared `charMapViolation` invariants — absent/empty map
 * requires `charCount === text.length` (identity).
 */
export const PageTextSnapshotSchema: z.ZodType<PageTextSnapshot> = z
  .object({
    text: z.string(),
    charCount: z.number().int().nonnegative(),
    charMap: z
      .array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]))
      .optional(),
  })
  .superRefine((snapshot, ctx) => {
    const violation = charMapViolation(snapshot.charCount, snapshot.text.length, snapshot.charMap);
    if (violation !== null) {
      ctx.addIssue({ code: 'custom', path: ['charMap'], message: violation });
    }
  });

export const PageGeometryGlyphSchema = z.object({
  loose: PageBoxSchema,
  tight: PageBoxSchema.optional(),
  space: closed(z.literal(true)).optional(),
  empty: closed(z.literal(true)).optional(),
});

export const RotatedGeometryGlyphSchema = z.object({
  loose: PageQuadSchema,
  tight: PageQuadSchema.optional(),
  space: closed(z.literal(true)).optional(),
  empty: closed(z.literal(true)).optional(),
});

export const UprightGeometryRunSchema = z.object({
  rect: PageBoxSchema,
  start: z.number().int().nonnegative(),
  glyphs: z.array(PageGeometryGlyphSchema),
  fontSize: z.number().optional(),
});

export const RotatedGeometryRunSchema = z.object({
  rect: PageBoxSchema,
  start: z.number().int().nonnegative(),
  glyphs: z.array(RotatedGeometryGlyphSchema),
  rotation: z.number(),
  ascentFlip: z.boolean(),
  fontSize: z.number().optional(),
});

// Rotated first: in zod's default strip mode the upright shape would accept a
// zero-glyph rotated run and silently drop its angle; the rotated shape can
// never swallow an upright run (it requires `rotation`/`ascentFlip`).
export const PageGeometryRunSchema: z.ZodType<PageGeometryRun> = closed(
  z.union([RotatedGeometryRunSchema, UprightGeometryRunSchema]),
);

export const PageGeometrySnapshotSchema: z.ZodType<PageGeometrySnapshot> = z.object({
  runs: z.array(PageGeometryRunSchema),
});

/**
 * Search wire shapes: the request body of the layer search route and the
 * `search.query` worker/route result. The server re-validates the query
 * semantics (`validateSearchQuery`: regex dialect + flag combos) after
 * parse — the schema only checks structure.
 */
const searchQueryObject = z.object({
  text: z.string(),
  regex: z.boolean().optional(),
  matchCase: z.boolean().optional(),
  wholeWord: z.boolean().optional(),
  matchDiacritics: z.boolean().optional(),
  ignoreWhitespace: z.boolean().optional(),
});
export const SearchQuerySchema: z.ZodType<SearchQuery> = searchQueryObject;

export const SearchRequestSchema: z.ZodType<SearchRequest> = searchQueryObject.extend({
  snippets: z.boolean().optional(),
  from: PageRefSchema.optional(),
  cursor: z.string().optional(),
  limit: z
    .object({
      matches: z.number().int().positive().optional(),
      pages: z.number().int().positive().optional(),
    })
    .optional(),
});

export const SearchSnippetSchema: z.ZodType<SearchSnippet> = z.object({
  before: z.string(),
  match: z.string(),
  after: z.string(),
});

export const PdfTextSegmentSchema: z.ZodType<PdfTextSegment> = z.object({
  quad: PageQuadSchema,
  rect: PageBoxSchema,
  advance: closed(z.union([z.literal(1), z.literal(-1)])),
});

export const SearchMatchSchema: z.ZodType<SearchMatch> = z.object({
  page: PageRefSchema,
  start: z.number().int().nonnegative(),
  count: z.number().int().positive(),
  segments: z.array(PdfTextSegmentSchema),
  snippet: SearchSnippetSchema.optional(),
});

export const SearchSliceSchema: z.ZodType<SearchSlice> = z.object({
  matches: z.array(SearchMatchSchema),
  nextCursor: z.string().nullable(),
  pagesSearched: z.number().int().nonnegative(),
  pageCount: z.number().int().nonnegative(),
});

export const PageNetworkRenderFormatSchema: z.ZodType<PageNetworkRenderFormat> = closed(
  z.enum(['png', 'webp']),
);

/**
 * Wire schema for the cloud render endpoints, applied to the **nested**
 * shape produced by `unflatten(...)` of the parsed token or query string.
 *
 * Adding a new render option is one change here (a new field plus any
 * cross-field rule in `superRefine`) plus one entry in
 * `RenderTokenSchema.fields`. The token codec, flatten/unflatten helpers,
 * route handlers, and SDK URL builder are all generic and pick the new
 * field up automatically.
 *
 * Coercion: token fields and query strings both arrive as strings, so every
 * scalar uses `z.coerce.*`. Discriminated unions on `viewport.kind` and
 * `target.kind` enforce viewport / rect coherence by construction — no
 * superRefine for "fields must appear together" rules.
 */

const RenderViewportSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('width'),
      width: z.coerce.number().positive().finite(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('scale'),
      scale: z.coerce.number().positive().finite().optional(),
    })
    .strict(),
]);

const RenderTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('page') }).strict(),
  z
    .object({
      kind: z.literal('rect'),
      rect: z
        .object({
          x: z.coerce.number().finite(),
          y: z.coerce.number().finite(),
          width: z.coerce.number().positive().finite(),
          height: z.coerce.number().positive().finite(),
        })
        .strict(),
    })
    .strict(),
]);

const RenderRotationSchema = z.preprocess(
  (raw) => (raw === undefined ? undefined : Number(raw)),
  z.number().refine((n) => n === 0 || n === 90 || n === 180 || n === 270, {
    message: 'render rotation must be 0, 90, 180, or 270',
  }),
);

const RenderBackgroundSchema = z.enum(['white', 'transparent']);

/** WebP quality, 0 (smallest) to 1 (best) — the `canvas.toBlob` scale. */
const RenderQualitySchema = z.coerce.number().min(0).max(1);

const AppearanceModeSchema = closed(z.enum(['normal', 'rollover', 'down']));

/** A token's engine value: opaque, in the token's value charset. */
const EngineValueSchema = z.string().regex(/^[A-Za-z0-9.-]+$/);
/** A token's shape: a positive integer. */
const ShapeSchema = z.coerce.number().int().positive();

/**
 * A token's `modes`: the modes it asks for, in the engine's mode order,
 * joined by `-` (`normal-down`). Anything else is refused, so one set of
 * modes has one spelling and one URL.
 */
const AppearanceModesSchema = z.string().transform((value, ctx) => {
  const modes = value.split('-') as AnnotationAppearanceMode[];
  const canonical = ANNOTATION_APPEARANCE_MODES.filter((mode) => modes.includes(mode));
  if (
    canonical.length === 0 ||
    canonical.length === ANNOTATION_APPEARANCE_MODES.length ||
    canonical.join('-') !== value
  ) {
    ctx.addIssue({
      code: 'custom',
      message:
        'modes must name some but not all of normal, rollover, down, in that order, joined by -',
    });
    return z.NEVER;
  }
  return canonical;
});

/**
 * The query/token schema of one picture family (`PAGE_RENDER_FAMILIES`).
 * What a picture draws is in its path, never its token, so each family has
 * its own schema, built from one shared base:
 *
 *   - its pins are the family's own (`contentVersion`, plus
 *     `annotationVersion` and `widgetVersion` for the planes it draws), and
 *     `.strict()` refuses any other, so a pin the family doesn't depend on
 *     is unrepresentable;
 *   - a versioned request (one with `contentVersion`) carries every one of
 *     them, since the picture changes with each.
 *
 * A print picture (`PAGE_PRINT_FAMILIES`) takes only its pins and its image
 * format: its path says what it draws and at which DPI, and its size comes
 * from that and the paper, so a page has one print picture per family and
 * tier. A thumbnail (`PAGE_THUMBNAIL_FAMILIES`) is always the whole page at
 * the thumbnail size, so it takes no `viewport` or `target`, only `rotation`
 * and `background` beside its pins and format.
 *
 * The transform stamps what the picture draws (and, for a print picture,
 * `usage` and its `dpi` viewport; for a thumbnail, its `thumbnail` viewport)
 * onto the parsed options, so the worker options downstream need no family.
 */
function buildPageRenderQuerySchema(picture: PageRenderFamilySpec): z.ZodType<PageRenderQuery> {
  const { family, draws, pins, print, thumbnail } = picture;
  const pinFields: Record<string, z.ZodType> = {};
  for (const pin of pins) pinFields[pin] = z.coerce.number().int().positive().optional();
  const turnFields: Record<string, z.ZodType> = {
    rotation: RenderRotationSchema.optional(),
    background: RenderBackgroundSchema.optional(),
  };
  const screenFields: Record<string, z.ZodType> = print
    ? {}
    : thumbnail
      ? turnFields
      : {
          viewport: RenderViewportSchema.optional(),
          target: RenderTargetSchema.optional(),
          ...turnFields,
        };
  return z
    .object({
      ...pinFields,
      engine: EngineValueSchema.optional(),
      shape: ShapeSchema.optional(),
      format: PageNetworkRenderFormatSchema.optional(),
      quality: RenderQualitySchema.optional(),
      ...screenFields,
    })
    .strict()
    .superRefine((v, ctx) => {
      const pinned = v as Partial<Record<PageRenderPin, number>>;
      if (pinned.contentVersion === undefined) {
        for (const pin of pins) {
          if (pinned[pin] === undefined) continue;
          ctx.addIssue({
            code: 'custom',
            path: [pin],
            message: `${pin} requires contentVersion`,
          });
        }
        return;
      }
      if (v.format === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['format'],
          message: 'versioned render requires format',
        });
      }
      for (const field of ['engine', 'shape'] as const) {
        if (v[field] !== undefined) continue;
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: `versioned render requires ${field}`,
        });
      }
      for (const pin of pins) {
        if (pinned[pin] !== undefined) continue;
        ctx.addIssue({
          code: 'custom',
          path: [pin],
          message: `a versioned ${family} picture requires ${pin}`,
        });
      }
    })
    .transform((v) => {
      const pinned = v as Partial<Record<PageRenderPin, number>>;
      const screen = v as Pick<PageImageOptions, 'target' | 'viewport' | 'rotation' | 'background'>;
      const options: PageImageOptions = {
        ...(screen.target ? { target: screen.target } : {}),
        ...(screen.viewport ? { viewport: screen.viewport } : {}),
        ...(screen.rotation !== undefined ? { rotation: screen.rotation } : {}),
        ...(screen.background !== undefined ? { background: screen.background } : {}),
        ...(v.quality !== undefined ? { quality: v.quality } : {}),
        ...(v.format !== undefined ? { format: v.format } : {}),
        ...draws,
        ...(print
          ? { usage: 'print' as const, viewport: { kind: 'dpi' as const, dpi: print.dpi } }
          : {}),
        ...(thumbnail ? { viewport: { kind: 'thumbnail' as const } } : {}),
      };
      const query: PageRenderQuery = {
        options,
        ...(v.engine !== undefined && v.shape !== undefined
          ? { pin: { engine: v.engine, shape: v.shape } }
          : {}),
      };
      for (const pin of pins) {
        if (pinned[pin] !== undefined) query[pin] = pinned[pin];
      }
      return query;
    }) as unknown as z.ZodType<PageRenderQuery>;
}

/** Query/token schemas of the four picture families, by family. */
export const PageRenderQuerySchemas: Readonly<
  Record<PageRenderFamily, z.ZodType<PageRenderQuery>>
> = {
  pages: buildPageRenderQuerySchema(PAGE_RENDER_FAMILIES.pages),
  annotations: buildPageRenderQuerySchema(PAGE_RENDER_FAMILIES.annotations),
  fields: buildPageRenderQuerySchema(PAGE_RENDER_FAMILIES.fields),
  all: buildPageRenderQuerySchema(PAGE_RENDER_FAMILIES.all),
};

/** Query/token schemas of the thumbnails, by family. */
export const PageThumbnailQuerySchemas: Readonly<
  Record<PageRenderFamily, z.ZodType<PageRenderQuery>>
> = {
  pages: buildPageRenderQuerySchema(PAGE_THUMBNAIL_FAMILIES.pages),
  annotations: buildPageRenderQuerySchema(PAGE_THUMBNAIL_FAMILIES.annotations),
  fields: buildPageRenderQuerySchema(PAGE_THUMBNAIL_FAMILIES.fields),
  all: buildPageRenderQuerySchema(PAGE_THUMBNAIL_FAMILIES.all),
};

/** Query/token schemas of the print pictures, by tier and family. */
export const PagePrintQuerySchemas: Readonly<
  Record<PagePrintTier, Readonly<Record<PageRenderFamily, z.ZodType<PageRenderQuery>>>>
> = {
  print: {
    pages: buildPageRenderQuerySchema(PAGE_PRINT_FAMILIES.print.pages),
    annotations: buildPageRenderQuerySchema(PAGE_PRINT_FAMILIES.print.annotations),
    fields: buildPageRenderQuerySchema(PAGE_PRINT_FAMILIES.print.fields),
    all: buildPageRenderQuerySchema(PAGE_PRINT_FAMILIES.print.all),
  },
  'print-high': {
    pages: buildPageRenderQuerySchema(PAGE_PRINT_FAMILIES['print-high'].pages),
    annotations: buildPageRenderQuerySchema(PAGE_PRINT_FAMILIES['print-high'].annotations),
    fields: buildPageRenderQuerySchema(PAGE_PRINT_FAMILIES['print-high'].fields),
    all: buildPageRenderQuerySchema(PAGE_PRINT_FAMILIES['print-high'].all),
  },
};

/** The query/token schema of `picture`: screen, thumbnail or print. */
export function pagePictureQuerySchema(picture: PageRenderFamilySpec): z.ZodType<PageRenderQuery> {
  if (picture.print) return PagePrintQuerySchemas[picture.print.tier][picture.family];
  return picture.thumbnail
    ? PageThumbnailQuerySchemas[picture.family]
    : PageRenderQuerySchemas[picture.family];
}

/**
 * Query/token schema of an appearance batch, keyed by `pin`. Mirrors
 * `PageRenderQuerySchema` but without page target/background or
 * `includeAnnotations` (appearances are always annotation-derived), and keyed
 * by the page's pin for its family only — appearance bitmaps do not depend on
 * page base content, so `contentVersion` is not part of the cache key. The
 * endpoint renders every mode and state an annotation stores, or the `modes`
 * asked for.
 */
function buildAppearancesQuerySchema<Pin extends 'annotationVersion' | 'widgetVersion'>(pin: Pin) {
  const pinField: Record<string, z.ZodType> = {
    [pin]: z.coerce.number().int().positive().optional(),
  };
  return z
    .object({
      ...pinField,
      engine: EngineValueSchema.optional(),
      shape: ShapeSchema.optional(),
      format: PageNetworkRenderFormatSchema.optional(),
      modes: AppearanceModesSchema.optional(),
      rotation: RenderRotationSchema.optional(),
      viewport: RenderViewportSchema.optional(),
      quality: RenderQualitySchema.optional(),
    })
    .strict()
    .superRefine((v, ctx) => {
      const pinned = (v as Partial<Record<Pin, number>>)[pin];
      // A versioned (cacheable) request pins its version and must declare
      // the encoded format so the cached URL is unambiguous.
      if (pinned !== undefined && v.format === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['format'],
          message: 'versioned appearance render requires format',
        });
      }
      for (const field of ['engine', 'shape'] as const) {
        if (pinned === undefined || v[field] !== undefined) continue;
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: `versioned appearance render requires ${field}`,
        });
      }
    })
    .transform((v) => {
      const pinned = (v as Partial<Record<Pin, number>>)[pin];
      const options: AnnotationAppearanceImageOptions = {
        ...(v.rotation !== undefined ? { rotation: v.rotation } : {}),
        ...(v.viewport ? { viewport: v.viewport } : {}),
        ...(v.quality !== undefined ? { quality: v.quality } : {}),
        ...(v.format !== undefined ? { format: v.format } : {}),
        ...(v.modes !== undefined ? { modes: v.modes } : {}),
      };
      return {
        options,
        ...(pinned !== undefined ? { [pin]: pinned } : {}),
        ...(v.engine !== undefined && v.shape !== undefined
          ? { pin: { engine: v.engine, shape: v.shape } }
          : {}),
      };
    });
}

/** Query/token schema of a page's annotation images (`annotations/pages/{p}/appearances@`). */
export const AnnotationAppearancesQuerySchema = buildAppearancesQuerySchema(
  'annotationVersion',
) as unknown as z.ZodType<AnnotationAppearancesQuery>;

/** Query/token schema of a page's widget images (`form/pages/{p}/appearances@`). */
export const WidgetAppearancesQuerySchema = buildAppearancesQuerySchema(
  'widgetVersion',
) as unknown as z.ZodType<WidgetAppearancesQuery>;

/**
 * The `body` part of the appearance `multipart/form-data` response.
 * Wire-stable; the cloud client validates the parsed `body` part against
 * this before reconstructing image handles from the binary parts.
 */
export const AnnotationAppearanceBatchSchema: z.ZodType<AnnotationAppearanceBatch> = z.object({
  page: PageRefSchema,
  appearances: z.array(
    z.object({
      resources: ImageResourceKeysSchema,
      ref: AnnotationRefSchema,
      mode: AppearanceModeSchema,
      state: z.string().nullable(),
      rect: PageBoxSchema,
      drawingSize: PdfSizeSchema.optional(),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      format: PageNetworkRenderFormatSchema,
      mimeType: z.string().min(1),
    }),
  ),
});

export const CacheDeltaSchema: z.ZodType<CacheDelta> = z.object({
  previousDocVersion: z.number().int().nonnegative(),
  docVersion: z.number().int().positive(),
  annotationsVersion: z.number().int().positive().optional(),
  formsVersion: z.number().int().positive().optional(),
  layoutVersion: z.number().int().positive().optional(),
  metadataVersion: z.number().int().positive().optional(),
  attachmentsVersion: z.number().int().positive().optional(),
  outlineVersion: z.number().int().positive().optional(),
  viewportsVersion: z.number().int().positive().optional(),
  fontsVersion: z.number().int().positive().optional(),
  contentsVersion: z.number().int().positive().optional(),
  layerVersion: z.number().int().nonnegative().optional(),
  working: z.boolean().optional(),
  pages: z.array(
    z.object({
      page: PageRefSchema,
      cache: CachePinsSchema,
    }),
  ),
});

export const MutationMetaSchema: z.ZodType<MutationMeta> = z.object({
  affectedPages: z.array(PageRefSchema),
  cacheDelta: CacheDeltaSchema.nullable(),
  opId: z.string(),
  undoable: z.boolean(),
  missingCharacters: z.array(z.string()).optional(),
});

/**
 * Where rows go in their list, on the wire: `'start'`, `'end'`, or one
 * object naming exactly one neighbour (`before` or `after`).
 */
function listPositionSchema<Ref>(ref: z.ZodType<Ref>): z.ZodType<ListPosition<Ref>> {
  return z.union([
    z.enum(['start', 'end']),
    z
      .object({ before: ref.optional(), after: ref.optional() })
      .strict()
      .refine((position) => (position.before === undefined) !== (position.after === undefined), {
        message: 'exactly one of before or after',
      }),
  ]) as unknown as z.ZodType<ListPosition<Ref>>;
}

/** Where pages go among the document's pages. */
export const PagePositionSchema = listPositionSchema(PageRefSchema);

/** Where annotations go among their page's annotations, or widgets among its widgets. */
export const AnnotationPositionSchema = listPositionSchema(AnnotationRefSchema);

/** Where fields go in the form's calculation order. */
export const FieldPositionSchema = listPositionSchema(FormFieldRefSchema);

/** Where outline items go among one parent's children. */
export const OutlinePositionSchema = listPositionSchema(OutlineItemRefSchema);

/**
 * Stable public component names for the models every part of the document
 * wire shares (page refs, a write's meta, the metadata), like
 * `AnnotationWireComponents`.
 */
export const DocumentWireComponents = {
  PageRef: PageRefSchema,
  PagePosition: PagePositionSchema,
  CacheDelta: CacheDeltaSchema,
  MutationMeta: MutationMetaSchema,
  DocumentMetadata: DocumentMetadataSchema,
  MetadataPatch: MetadataPatchSchema,
  Identity: IdentitySchema,
  PdfPermissionFlags: PdfPermissionFlagsSchema,
} as const satisfies Record<string, z.ZodType>;

/** Per-page side-effect envelope every annotation mutation returns. Mirrors `AnnotationListMutationMeta`. */
export const AnnotationListMutationMetaSchema: z.ZodType<AnnotationListMutationMeta> = z.object({
  affectedPages: z.array(PageRefSchema),
  cacheDelta: CacheDeltaSchema.nullable(),
  opId: z.string(),
  undoable: z.boolean(),
  missingCharacters: z.array(z.string()).optional(),
  changedRefs: z.array(AnnotationRefSchema),
});

export const AnnotationCreateResultSchema: z.ZodType<AnnotationCreateResult> = z.object({
  annotation: AnnotationSchema,
  meta: AnnotationListMutationMetaSchema,
});

/** What an import and a copy answer: the annotations made, where each came from, what was left out. */
const annotationsMadeShape = {
  annotations: z.array(AnnotationSchema),
  refMap: z.array(z.object({ from: AnnotationRefSchema, to: AnnotationRefSchema })),
  dropped: z.array(
    z.object({
      ref: AnnotationRefSchema,
      field: z.string().optional(),
      reason: closed(
        z.enum([
          'unsupported-kind',
          'widget',
          'geospatial',
          'unknown-measure',
          'unsupported-action',
          'unsupported-value',
          'name-conflict',
          'parent-dropped',
          'parent-missing',
          'popup-taken',
        ]),
      ),
    }),
  ),
  meta: AnnotationListMutationMetaSchema,
};

export const AnnotationImportResultSchema: z.ZodType<AnnotationImportResult> = z.object(
  annotationsMadeShape,
) as z.ZodType<AnnotationImportResult>;

export const AnnotationCopyResultSchema: z.ZodType<AnnotationCopyResult> = z.object(
  annotationsMadeShape,
) as z.ZodType<AnnotationCopyResult>;

/** The engine's `/AP` verdict riding every update result (see engine-core
 *  `annotation/appearance.ts`). `changed` drives client raster invalidation. */
export const AppearanceOutcomeSchema: z.ZodType<AppearanceOutcome> = z.object({
  action: closed(z.enum(['preserved', 'regenerated', 'generation-unavailable', 'restored'])),
  changed: z.boolean(),
});

export const AnnotationUpdateResultSchema: z.ZodType<AnnotationUpdateResult> = z.object({
  annotation: AnnotationSchema,
  appearance: AppearanceOutcomeSchema,
  meta: AnnotationListMutationMetaSchema,
});

export const AnnotationDeleteResultSchema: z.ZodType<AnnotationDeleteResult> = z.object({
  meta: AnnotationListMutationMetaSchema,
});

/**
 * Stable public component names for the annotation wire model, so an OpenAPI
 * projection names each once (`Annotation`, not one type per response that
 * carries one), like `PdfActionWireComponents`.
 */
export const AnnotationWireComponents = {
  Annotation: AnnotationSchema,
  AnnotationRef: AnnotationRefSchema,
  AnnotationDraft: AnnotationDraftSchema,
  AnnotationPatch: AnnotationPatchSchema,
  PdfLinkTarget: PdfLinkTargetSchema,
  PdfLinkTargetWritable: PdfLinkTargetWritableSchema,
  PdfMeasurement: PdfMeasurementSchema,
  AnnotationList: AnnotationListSchema,
  AnnotationMutationMeta: AnnotationListMutationMetaSchema,
  AnnotationPosition: AnnotationPositionSchema,
  RichTextDocument: RichTextDocumentSchema,
  RichTextDocumentInput: RichTextDocumentInputSchema,
} as const satisfies Record<string, z.ZodType>;

/** What `page.annotations.reorder` takes on the wire. */
export const AnnotationReorderBodySchema = z
  .object({ refs: z.array(AnnotationRefSchema).min(1), position: AnnotationPositionSchema })
  .strict();

/** A stacking-order change: the page's annotations in their new order, as refs. */
export const AnnotationReorderResultSchema: z.ZodType<AnnotationReorderResult> = z.object({
  order: z.array(AnnotationRefSchema),
  meta: AnnotationListMutationMetaSchema,
});

/** A single-field write's meta: the envelope plus the fields and widgets it changed. */
export const FormMutationMetaSchema: z.ZodType<FormMutationMeta> = z.object({
  affectedPages: z.array(PageRefSchema),
  cacheDelta: CacheDeltaSchema.nullable(),
  opId: z.string(),
  undoable: z.boolean(),
  missingCharacters: z.array(z.string()).optional(),
  changedFields: z.array(FormFieldRefSchema),
  changedWidgets: z.array(FormWidgetSchema),
  redrawnWidgets: z.array(FormWidgetSchema),
});

/**
 * Stable public component names for the form wire model, so an OpenAPI
 * projection names each once (`FormField`, not one type per response that
 * carries one), like `AnnotationWireComponents`.
 */
export const FormWireComponents = {
  FormFieldRef: FormFieldRefSchema,
  FormField: FormFieldDTOSchema,
  FieldAssignment: FieldAssignmentSchema,
  FieldSignatureLock: FieldSignatureLockSchema,
  FormFieldFormat: FormFieldFormatSchema,
  FormFieldFormatWritable: FormFieldFormatWritableSchema,
  FormValueEntry: FormValueEntrySchema,
  FormFieldValue: FormFieldValueSchema,
  FormWidget: FormWidgetSchema,
  FormFieldDraft: FormFieldDraftSchema,
  FormFieldPatch: FormFieldPatchSchema,
  FieldPosition: FieldPositionSchema,
  WidgetPlacement: WidgetPlacementSchema,
  WidgetAnnotation: WidgetDeclaration.readSchema,
  WidgetPatch: WidgetPatchSchema,
  FormMutationMeta: FormMutationMetaSchema,
} as const satisfies Record<string, z.ZodType>;

export const FormSetValueResultSchema: z.ZodType<FormSetValueResult> = z.object({
  field: FormFieldDTOSchema,
  widgets: z.array(WidgetDTOSchema),
  meta: FormMutationMetaSchema,
}) as unknown as z.ZodType<FormSetValueResult>;

export const FormResetResultSchema: z.ZodType<FormResetResult> = z.object({
  fields: z.array(FormFieldDTOSchema),
  widgets: z.array(WidgetDTOSchema),
  meta: FormMutationMetaSchema,
}) as unknown as z.ZodType<FormResetResult>;

/** What `reset` takes on the wire: the fields to reset, or none for the whole form. */
export const FormResetBodySchema = z
  .object({ refs: z.array(FormFieldRefSchema).optional() })
  .strict();

/** What `updateWidget` takes on the wire: the widget patch (`PATCH …/form/widgets/{p}/{key}`). */
export const FormWidgetUpdateBodySchema = z.object({ patch: WidgetPatchSchema }).strict();

/** What a design import and a copy answer: the fields made, where each came from, what was left out. */
const fieldsMadeShape = {
  fields: z.array(FormFieldDTOSchema),
  widgets: z.array(WidgetDTOSchema),
  refMap: z.array(z.object({ from: FormFieldRefSchema, to: FormFieldRefSchema })),
  dropped: z.array(
    z.object({
      ref: FormFieldRefSchema.nullable(),
      widget: AnnotationRefSchema.optional(),
      field: z.string().optional(),
      reason: closed(
        z.enum([
          'name-conflict',
          'no-field',
          'unsupported-kind',
          'script-not-allowed',
          'unsupported-action',
        ]),
      ),
    }),
  ),
  calculationOrder: z.array(FormFieldRefSchema).optional(),
  meta: FormMutationMetaSchema,
};

export const FormImportResultSchema: z.ZodType<FormImportResult> = z.object(
  fieldsMadeShape,
) as unknown as z.ZodType<FormImportResult>;

export const FormCopyResultSchema: z.ZodType<FormCopyResult> = z.object(
  fieldsMadeShape,
) as unknown as z.ZodType<FormCopyResult>;

/** What each page of a repeat gets: one more widget of the field, or a new field. */
export const FormRepeatAsSchema = z.enum(['boxes', 'fields']);

/** What a repeat answers: what each page got, the field or the fields made, and the new widgets. */
export const FormRepeatResultSchema: z.ZodType<FormRepeatResult> = z.object({
  as: closed(FormRepeatAsSchema),
  fields: fieldsMadeShape.fields,
  widgets: fieldsMadeShape.widgets,
  dropped: fieldsMadeShape.dropped,
  calculationOrder: fieldsMadeShape.calculationOrder,
  meta: fieldsMadeShape.meta,
}) as unknown as z.ZodType<FormRepeatResult>;

export const FormValuesImportResultSchema: z.ZodType<FormValuesImportResult> = z.object({
  fields: z.array(FormFieldDTOSchema),
  widgets: z.array(WidgetDTOSchema),
  dropped: z.array(
    z.object({
      ref: FormFieldRefSchema,
      reason: closed(
        z.enum(['no-field', 'wrong-kind', 'value-not-allowed', 'locked', 'fill-not-allowed']),
      ),
    }),
  ),
  meta: FormMutationMetaSchema,
}) as unknown as z.ZodType<FormValuesImportResult>;

export const FormFieldCreateResultSchema: z.ZodType<FormFieldCreateResult> = z.object({
  field: FormFieldDTOSchema,
  widgets: z.array(WidgetDTOSchema),
  calculationOrder: z.array(FormFieldRefSchema).optional(),
  meta: FormMutationMetaSchema,
}) as unknown as z.ZodType<FormFieldCreateResult>;

export const FormFieldUpdateResultSchema: z.ZodType<FormFieldUpdateResult> = z.object({
  field: FormFieldDTOSchema,
  widgets: z.array(WidgetDTOSchema),
  calculationOrder: z.array(FormFieldRefSchema).optional(),
  meta: FormMutationMetaSchema,
}) as unknown as z.ZodType<FormFieldUpdateResult>;

export const FormWidgetUpdateResultSchema: z.ZodType<FormWidgetUpdateResult> = z.object({
  widget: WidgetDTOSchema,
  appearance: AppearanceOutcomeSchema,
  meta: FormMutationMetaSchema,
}) as unknown as z.ZodType<FormWidgetUpdateResult>;

/** What `forms.reorderWidgets` takes on the wire: the widgets of one page and where they go. */
export const FormWidgetsReorderBodySchema = z
  .object({ widgets: z.array(AnnotationRefSchema).min(1), position: AnnotationPositionSchema })
  .strict();

/** A widget stacking-order change: the page's widgets in their new order, as refs. */
export const FormWidgetsReorderResultSchema: z.ZodType<FormWidgetsReorderResult> = z.object({
  page: PageRefSchema,
  order: z.array(AnnotationRefSchema),
  meta: FormMutationMetaSchema,
});

export const FormFieldDeleteResultSchema: z.ZodType<FormFieldDeleteResult> = z.object({
  calculationOrder: z.array(FormFieldRefSchema).optional(),
  meta: FormMutationMetaSchema,
});

/** What `forms.reorderCalculations` takes on the wire: the fields and where they go. */
export const FormCalculationsReorderBodySchema = z
  .object({ fields: z.array(FormFieldRefSchema).min(1), position: FieldPositionSchema })
  .strict();

/** A calculation-order change: the form's whole new order. */
export const FormCalculationsReorderResultSchema: z.ZodType<FormCalculationsReorderResult> =
  z.object({
    calculationOrder: z.array(FormFieldRefSchema),
    meta: FormMutationMetaSchema,
  });

export const FormWidgetLinkResultSchema: z.ZodType<FormWidgetLinkResult> = z.object({
  field: FormFieldDTOSchema,
  widgets: z.array(WidgetDTOSchema),
  meta: FormMutationMetaSchema,
}) as unknown as z.ZodType<FormWidgetLinkResult>;

export const FormWidgetDeleteResultSchema: z.ZodType<FormWidgetDeleteResult> = z.object({
  widget: AnnotationRefSchema,
  page: PageRefSchema,
  field: FormFieldDTOSchema.nullable(),
  meta: FormMutationMetaSchema,
}) as unknown as z.ZodType<FormWidgetDeleteResult>;

export const FormWidgetRestoreResultSchema: z.ZodType<FormWidgetRestoreResult> = z.object({
  field: FormFieldDTOSchema.nullable(),
  widgets: z.array(WidgetDTOSchema),
  meta: FormMutationMetaSchema,
}) as unknown as z.ZodType<FormWidgetRestoreResult>;

export const FormRepairResultSchema: z.ZodType<FormRepairResult> = z.object({
  acroformCreated: z.boolean(),
  fieldsLinked: z.number().int().nonnegative(),
  widgetsLinked: z.number().int().nonnegative(),
  fieldsUnrepairable: z.number().int().nonnegative(),
  appearancesBaked: z.number().int().nonnegative(),
  needsAppearancesCleared: z.boolean(),
  meta: MutationMetaSchema,
});

/**
 * A PDF box in PDF user space as a `PdfRect` (`{ left, bottom, right, top }`,
 * y-up edges, un-rotated, not origin-normalized). Re-exported from the
 * canonical geometry schema so the wire and the runtime agree.
 */
export { PdfRectSchema };

/** A page's five boxes in page space: measured from the top-left of the crop box. */
export const PageBoxesSchema: z.ZodType<PageBoxes> = z.object({
  media: PageBoxSchema,
  crop: PageBoxSchema,
  bleed: PageBoxSchema,
  trim: PageBoxSchema,
  art: PageBoxSchema,
});

/**
 * Pure geometry for one page (`pages.list()` element). No annotation
 * liveness — that lives on annotation reads and the manifest.
 */
export const PageLayoutSchema: z.ZodType<PageLayout> = z.object({
  index: z.number().int().nonnegative(),
  ref: PageRefSchema,
  label: z.string().nullable(),
  size: PdfSizeSchema,
  rotation: PdfRotationSchema,
  userUnit: z.number().positive(),
  tabOrder: closed(z.enum(['rows', 'columns', 'structure', 'annotations', 'widgets'])).nullable(),
  boxes: PageBoxesSchema,
  pdfCropBox: PdfRectSchema,
  actions: PdfPageActionsSchema.optional(),
  viewports: z.array(PageMeasurementViewportSchema).optional(),
});

export const PageFlattenResultSchema: z.ZodType<PageFlattenResult> = z.object({
  pages: z.array(PageRefSchema),
  usage: closed(z.enum(['display', 'print'])),
  results: z.array(
    z.object({
      page: PageRefSchema,
      status: closed(z.enum(['applied', 'unchanged'])),
    }),
  ),
  meta: MutationMetaSchema,
});

/** See `AnnotationFlattenResult`. */
export const AnnotationFlattenResultSchema: z.ZodType<AnnotationFlattenResult> = z.object({
  page: PageRefSchema,
  usage: closed(z.enum(['display', 'print'])),
  results: z.array(
    z.object({
      ref: AnnotationRefSchema,
      status: closed(z.enum(['applied', 'unchanged'])),
    }),
  ),
  meta: MutationMetaSchema,
});

/** `annotations.flatten` input — see `AnnotationFlattenInput`. */
export const AnnotationFlattenInputSchema: z.ZodType<AnnotationFlattenInput> = z.object({
  refs: z.array(AnnotationRefSchema).min(1),
  usage: z.enum(['display', 'print']),
});

/** `annotations.exportAppearance` input — see `AnnotationAppearanceExportInput`. */
export const AnnotationAppearanceExportInputSchema: z.ZodType<AnnotationAppearanceExportInput> =
  z.object({
    refs: z.array(AnnotationRefSchema).min(1),
  });

/** `doc.annotations.export` selection — see `AnnotationExportSelection`. */
export const AnnotationExportSelectionSchema: z.ZodType<AnnotationExportSelection> = z
  .object({
    refs: z.array(AnnotationRefSchema).optional(),
    pages: z.array(PageRefSchema).optional(),
    include: z.enum(['references', 'threads']).optional(),
  })
  .strict();

/**
 * The body of a POST annotation export: the pins a GET's token carries and
 * the selection, for one a URL can't carry.
 */
export const AnnotationsExportRequestSchema = z
  .object({
    annotationsVersion: z.number().int().positive(),
    layoutVersion: z.number().int().positive(),
    selection: AnnotationExportSelectionSchema,
  })
  .strict();

/** Where an import puts each page of a bundle — see `BundleImportPages`. */
const BundleImportPagesSchema = z.union([
  z.literal('same'),
  z.literal('by-position'),
  z.array(z.object({ from: PageRefSchema, to: PageRefSchema }).strict()),
]);

/** `doc.forms.export` selection — see `FormExportSelection`. */
export const FormExportSelectionSchema: z.ZodType<FormExportSelection> = z
  .object({
    fields: z.array(FormFieldRefSchema).optional(),
    pages: z.array(PageRefSchema).optional(),
  })
  .strict();

/**
 * The body of a POST form export: the pins a GET's token carries and the
 * selection, for one a URL can't carry.
 */
export const FormExportRequestSchema = z
  .object({
    formsVersion: z.number().int().positive(),
    layoutVersion: z.number().int().positive(),
    selection: FormExportSelectionSchema,
  })
  .strict();

/** `doc.forms.import` options on the wire; the `opId` is the `Idempotency-Key` header. */
export const FormImportOptionsSchema: z.ZodType<Omit<FormImportOptions, 'opId'>> = z
  .object({
    pages: BundleImportPagesSchema.optional(),
    attribution: z.enum(['restore', 'stamp']).optional(),
    values: z.boolean().optional(),
  })
  .strict();

/** `doc.forms.importValues` options on the wire. */
export const FormValuesImportOptionsSchema: z.ZodType<Omit<FormValuesImportOptions, 'opId'>> = z
  .object({ attribution: z.enum(['restore', 'stamp']).optional() })
  .strict();

/** A form bundle's envelope: its rows are the worker's to check, as an annotation bundle's. */
const FormBundleEnvelopeSchema = z
  .object({
    format: z.literal('embedpdf/form'),
    version: z.literal(1),
    pages: z.array(z.unknown()),
    fields: z.array(z.unknown()),
    widgets: z.array(z.unknown()),
    calculationOrder: z.array(z.unknown()),
  })
  .strict();

/** The `body` part of a form import request. */
export const FormImportBodySchema: z.ZodType<FormImportBody> = z
  .object({ bundle: FormBundleEnvelopeSchema, options: FormImportOptionsSchema })
  .strict() as unknown as z.ZodType<FormImportBody>;

/** The `body` part of a form values import request. */
export const FormValuesImportBodySchema: z.ZodType<FormValuesImportBody> = z
  .object({ bundle: FormBundleEnvelopeSchema, options: FormValuesImportOptionsSchema })
  .strict() as unknown as z.ZodType<FormValuesImportBody>;

/** `doc.annotations.import` options on the wire; the `opId` is the `Idempotency-Key` header. */
export const AnnotationImportOptionsSchema: z.ZodType<Omit<AnnotationImportOptions, 'opId'>> = z
  .object({
    pages: BundleImportPagesSchema.optional(),
    attribution: z.enum(['restore', 'stamp']).optional(),
  })
  .strict();

/**
 * The `body` part of an import request. Only its envelope is checked
 * here: the bundle's pages and items are the worker's to check, against the
 * limits and each kind's create schema.
 */
export const AnnotationImportBodySchema: z.ZodType<AnnotationImportBody> = z
  .object({
    bundle: z
      .object({
        format: z.literal('embedpdf/annotations'),
        version: z.literal(1),
        pages: z.array(z.unknown()),
        items: z.array(z.unknown()),
      })
      .strict(),
    options: AnnotationImportOptionsSchema,
  })
  .strict() as unknown as z.ZodType<AnnotationImportBody>;

export const PageFlattenInputSchema: z.ZodType<PageFlattenInput> = z.object({
  pages: z.array(PageRefSchema),
  usage: z.enum(['display', 'print']),
});

const redactionApplyScopeObject = z.object({
  pages: z.array(PageRefSchema).optional(),
  annotations: z.array(AnnotationRefSchema).optional(),
});

const namesOneScope = (scope: z.infer<typeof redactionApplyScopeObject>): boolean =>
  (scope.pages === undefined) !== (scope.annotations === undefined);

/**
 * `{ pages }` or `{ annotations }`: one object with exactly one of the two,
 * so the wire has no untagged union (the API reference labels variants by a
 * discriminating literal, and a scope has none to add).
 */
export const RedactionApplyScopeSchema: z.ZodType<RedactionApplyScope> =
  redactionApplyScopeObject.refine(namesOneScope, {
    message: 'exactly one of pages or annotations',
  }) as unknown as z.ZodType<RedactionApplyScope>;

/** The scope a request names, which refuses a field it doesn't know. */
export const RedactionApplyScopeInputSchema: z.ZodType<RedactionApplyScope> =
  redactionApplyScopeObject.strict().refine(namesOneScope, {
    message: 'exactly one of pages or annotations',
  }) as unknown as z.ZodType<RedactionApplyScope>;

export const RedactionApplyResultSchema: z.ZodType<RedactionApplyResult> = z.object({
  scope: RedactionApplyScopeSchema,
  results: z.array(
    z.object({
      page: PageRefSchema,
      status: closed(z.enum(['applied', 'unchanged'])),
      removedAnnotationCount: z.number().int().nonnegative(),
    }),
  ),
  removedAnnotationCount: z.number().int().nonnegative(),
  meta: MutationMetaSchema,
});

/**
 * Snapshot of every page in display order. Pages are addressed by
 * `pageObjectNumber` everywhere except the per-element `index`, which is
 * display order and intentionally not an identity. Carries geometry only.
 */
/** See `NamedPageEntry`: decoded key + what it resolves to. */
export const NamedPageEntrySchema: z.ZodType<NamedPageEntry> = z.object({
  name: z.string(),
  target: closed(
    z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('page'), page: PageRefSchema }),
      z.object({ kind: z.literal('template'), objectNumber: z.number().int().positive() }),
      z.object({ kind: z.literal('dangling') }),
    ]),
  ),
});

/** See `PageLabelSection`: pages numbered together. */
export const PageLabelSectionSchema: z.ZodType<PageLabelSection> = z.object({
  firstPage: z.number().int().nonnegative(),
  style: closed(
    z.enum(['decimal', 'upperRoman', 'lowerRoman', 'upperLetters', 'lowerLetters']),
  ).nullable(),
  firstNumber: z.number().int(),
  prefix: z.string(),
});

export const PageListSnapshotSchema: z.ZodType<PageListSnapshot> = z.object({
  pageCount: z.number().int().nonnegative(),
  pages: z.array(PageLayoutSchema),
  labels: z.array(PageLabelSectionSchema),
  namedPages: z.array(NamedPageEntrySchema),
});

/**
 * The page list and the viewport, named once: every page op's answer, a
 * scale's and a page name's carry the whole list, like `OutlineWireComponents`.
 */
export const PageWireComponents = {
  PageListSnapshot: PageListSnapshotSchema,
  PageMeasurementViewport: PageMeasurementViewportSchema,
} as const satisfies Record<string, z.ZodType>;

/** `pages.setName` input — see `PageNameInput`. */
export const PageNameInputSchema: z.ZodType<PageNameInput> = z.object({
  name: z.string().min(1),
  page: PageRefSchema,
  replace: z.string().min(1).optional(),
});

/** `pages.removeName` input — see `PageRemoveNameInput`. */
export const PageRemoveNameInputSchema: z.ZodType<PageRemoveNameInput> = z.object({
  name: z.string().min(1),
});

/**
 * Page reorder result. No per-page revision is bumped (they survive a page
 * reorder). The whole new order is returned so callers swap their snapshot.
 */
export const PageReorderResultSchema: z.ZodType<PageReorderResult> = z.object({
  pages: z.array(PageRefSchema),
  layout: PageListSnapshotSchema,
  meta: MutationMetaSchema,
});

/** Named-page mutation result — layout-shaped, see `PageNameResult`. */
export const PageNameResultSchema: z.ZodType<PageNameResult> = z.object({
  layout: PageListSnapshotSchema,
  meta: MutationMetaSchema,
});

/**
 * Page rotate result. Rotation is presentation metadata over normalized
 * content: nothing per-page invalidates; the new `layout` carries the
 * rotation values (see `PageRotateResult`).
 */
export const PageRotateResultSchema: z.ZodType<PageRotateResult> = z.object({
  layout: PageListSnapshotSchema,
  meta: MutationMetaSchema,
});

/**
 * Page delete result. Deleted page object numbers are retired (never recycled); surviving
 * pages keep identity + revisions (see `PageDeleteResult`).
 */
export const PageDeleteResultSchema: z.ZodType<PageDeleteResult> = z.object({
  layout: PageListSnapshotSchema,
  meta: MutationMetaSchema,
});

/**
 * What blank pages to make (`PageInsertBlankSpec`). `size` is in PDF points
 * (un-rotated); `count` shares the contract cap with the worker so a request
 * the schema accepts cannot then fail the worker's own guard.
 */
export const PageInsertBlankSpecSchema = z.object({
  size: z.object({
    width: z.number().positive().finite(),
    height: z.number().positive().finite(),
  }),
  count: z.number().int().min(1).max(PAGE_INSERT_BLANK_MAX_COUNT).optional(),
});

/**
 * Page extract input: the pages to export, in the order they should appear,
 * and `pages.extract()`'s options (`PageExtractOptions`).
 */
export const PageExtractInputSchema: z.ZodType<PageExtractInput> = z
  .object({
    pages: z.array(PageRefSchema).min(1),
    flatten: z
      .object({ usage: z.enum(['display', 'print']).optional() })
      .strict()
      .optional(),
    includeAnnotations: z.boolean().optional(),
    includeFormFields: z.boolean().optional(),
  })
  .strict();

/**
 * Page insert result — shared by bytes-insert and blank-insert: the fresh
 * page object numbers in insertion order plus the full new layout (see `PageInsertResult`).
 */
export const PageInsertResultSchema: z.ZodType<PageInsertResult> = z.object({
  insertedPages: z.array(PageRefSchema),
  layout: PageListSnapshotSchema,
  meta: MutationMetaSchema,
});

/** Page restore result: the pages an undo brought back (see `PageRestoreResult`). */
export const PageRestoreResultSchema: z.ZodType<PageRestoreResult> = z.object({
  pages: z.array(PageRefSchema),
  layout: PageListSnapshotSchema,
  meta: MutationMetaSchema,
});

/** See `AttachmentMutationMeta`. */
export const AttachmentMutationMetaSchema: z.ZodType<AttachmentMutationMeta> = z.object({
  affectedPages: z.array(PageRefSchema),
  cacheDelta: CacheDeltaSchema.nullable(),
  opId: z.string(),
  undoable: z.boolean(),
  missingCharacters: z.array(z.string()).optional(),
  changedRefs: z.array(AttachmentRefSchema),
});

export const AttachmentCreateResultSchema: z.ZodType<AttachmentCreateResult> = z.object({
  attachment: AttachmentSchema,
  meta: AttachmentMutationMetaSchema,
});

export const AttachmentRestoreResultSchema: z.ZodType<AttachmentRestoreResult> = z.object({
  attachment: AttachmentSchema,
  meta: AttachmentMutationMetaSchema,
});

export const AttachmentDeleteResultSchema: z.ZodType<AttachmentDeleteResult> = z.object({
  meta: AttachmentMutationMetaSchema,
});

/** See `AttachmentList`. */
export const AttachmentListSchema: z.ZodType<AttachmentList> = z.object({
  attachments: z.array(AttachmentSchema),
});

/** Embedded files (`doc.attachments`): the models the OpenAPI projection names. */
export const AttachmentWireComponents = {
  AttachmentRef: AttachmentRefSchema,
  AttachmentFileInfo: AttachmentFileInfoSchema,
  Attachment: AttachmentSchema,
  AttachmentList: AttachmentListSchema,
  AttachmentFileBase: AttachmentFileBaseSchema,
  AttachmentMutationMeta: AttachmentMutationMetaSchema,
} as const satisfies Record<string, z.ZodType>;

/**
 * Metadata write result: the re-read `metadata`. On the cloud,
 * `meta.cacheDelta` advances only `docVersion` and `metadataVersion`.
 */
export const MetadataUpdateResultSchema: z.ZodType<MetadataUpdateResult> = z.object({
  metadata: DocumentMetadataSchema,
  meta: MutationMetaSchema,
});

export const CustomMetadataUpdateResultSchema: z.ZodType<CustomMetadataUpdateResult> = z.object({
  custom: CustomMetadataSchema,
  meta: MutationMetaSchema,
});

/** The meta of every outline write: `MutationMeta` and the items it touched. */
export const OutlineMutationMetaSchema: z.ZodType<OutlineMutationMeta> = z.object({
  affectedPages: z.array(PageRefSchema),
  cacheDelta: CacheDeltaSchema.nullable(),
  opId: z.string(),
  undoable: z.boolean(),
  missingCharacters: z.array(z.string()).optional(),
  changedRefs: z.array(OutlineItemRefSchema),
});

/** One parent's children as a write left them; `parent: null` is the top level. */
export const OutlineOrderSchema: z.ZodType<OutlineOrder> = z.object({
  parent: OutlineItemRefSchema.nullable(),
  children: z.array(OutlineItemRefSchema),
});

export const OutlineCreateResultSchema: z.ZodType<OutlineCreateResult> = z.object({
  item: OutlineItemSchema,
  order: OutlineOrderSchema,
  meta: OutlineMutationMetaSchema,
});

export const OutlineUpdateResultSchema: z.ZodType<OutlineUpdateResult> = z.object({
  item: OutlineItemSchema,
  meta: OutlineMutationMetaSchema,
});

export const OutlineMoveResultSchema: z.ZodType<OutlineMoveResult> = z.object({
  orders: z.array(OutlineOrderSchema),
  meta: OutlineMutationMetaSchema,
});

export const OutlineDeleteResultSchema: z.ZodType<OutlineDeleteResult> = z.object({
  meta: OutlineMutationMetaSchema,
});

export const OutlineRestoreResultSchema: z.ZodType<OutlineRestoreResult> = z.object({
  items: z.array(OutlineItemSchema),
  order: OutlineOrderSchema,
  meta: OutlineMutationMetaSchema,
});

/**
 * Stable public component names for the outline wire model, so an OpenAPI
 * projection names each once (`OutlineItem`, not one type per response or op
 * that carries one), like `AnnotationWireComponents`.
 */
export const OutlineWireComponents = {
  OutlineItemRef: OutlineItemRefSchema,
  OutlineItem: OutlineItemSchema,
  DocumentOutline: DocumentOutlineSchema,
  OutlineItemDraft: OutlineItemDraftSchema,
  OutlineItemPatch: OutlineItemPatchSchema,
  OutlinePosition: OutlinePositionSchema,
  OutlineOrder: OutlineOrderSchema,
  OutlineMutationMeta: OutlineMutationMetaSchema,
} as const satisfies Record<string, z.ZodType>;

// ---------------------------------------------------------------------------
// Fonts: a document's font list, a program's facts, and a resolve.

const fontProgramShape = {
  displaySha256: z.string().nullable(),
  sourceSha256: z.string().nullable(),
  embedded: closed(z.enum(['whole', 'subset', 'none'])),
  format: closed(z.enum(['truetype', 'opentype', 'cff', 'type1', 'type3'])).nullable(),
  embeddingPermission: closed(z.enum(['installable', 'editable', 'preview-and-print'])).nullable(),
  canDownload: z.boolean(),
};

/** A font file: by the hash of the file a browser loads, and of the one the PDF holds. */
const FontProgramSchema: z.ZodType<FontProgram> = z.object(fontProgramShape);

/** A font that can be named in a document. */
const FontSchema: z.ZodType<Font> = z.object({
  name: z.string(),
  source: closed(z.enum(['standard', 'engine', 'document'])),
  builtIn: z.boolean(),
  familyName: z.string(),
  weight: z.number().int(),
  italic: z.boolean(),
  postScriptName: z.string().nullable(),
  canChoose: z.boolean(),
  restrictions: z.array(
    closed(
      z.enum([
        'subset',
        'not-embedded',
        'preview-and-print',
        'unsupported-format',
        'no-unicode-map',
        'not-served',
      ]),
    ),
  ),
  programs: z.array(FontProgramSchema),
});

/** `GET …/fonts@{fontsVersion,serverFonts}`: `doc.fonts.list()`. */
export const FontListSchema: z.ZodType<FontList> = z.object({
  fonts: z.array(FontSchema),
  fallbacks: z.array(z.string()),
  lastResort: FontProgramSchema,
});

/** `GET …/font-programs/{displaySha256}`: `doc.fonts.getProgram()`. */
export const FontProgramInfoSchema: z.ZodType<FontProgramInfo> = z.object({
  ...fontProgramShape,
  covers: z.array(
    z.object({ start: z.number().int().nonnegative(), count: z.number().int().positive() }),
  ),
  ascent: z.number(),
  descent: z.number(),
});

/**
 * A run of text and the font it asks for: by name (`fontFamily`), as a box
 * does, or by face (`family`, `weight`, `italic`), as rich text does. One
 * object with exactly one of the two, so the projection has no untagged union.
 */
const FontResolveRunSchema = z
  .object({
    text: z.string().max(65_536),
    fontFamily: z.string().optional(),
    family: z.string().optional(),
    weight: z.number().optional(),
    italic: z.boolean().optional(),
  })
  .strict()
  .refine(
    (run) =>
      run.fontFamily !== undefined
        ? run.family === undefined && run.weight === undefined && run.italic === undefined
        : run.family !== undefined && run.weight !== undefined && run.italic !== undefined,
    { message: 'a run names its font by fontFamily, or by family, weight and italic' },
  ) as unknown as z.ZodType<FontResolveRun>;

/** The body of `POST …/fonts/resolve`. */
export const FontResolveRequestSchema: z.ZodType<FontResolveRequest> = z
  .object({
    annotation: AnnotationRefSchema.optional(),
    runs: z.array(FontResolveRunSchema).max(1_000),
  })
  .strict();

/** A run as `resolve` answers it: the font a write draws it in, and the fallbacks behind it. */
const ResolvedFontRunSchema: z.ZodType<ResolvedFontRun> = z.object({
  font: z.string(),
  weight: z.number(),
  italic: z.boolean(),
  substituted: z.boolean(),
  program: z.string().nullable(),
  fallbacks: z.array(z.string()),
});

/** `POST …/fonts/resolve`: `doc.fonts.resolve()`. */
export const FontResolutionSchema: z.ZodType<FontResolution> = z.object({
  runs: z.array(ResolvedFontRunSchema),
  missingCharacters: z.array(z.string()),
});

/**
 * Stable public component names for the fonts wire model, so an OpenAPI
 * projection names each once, like `OutlineWireComponents`.
 */
export const FontWireComponents = {
  FontProgram: FontProgramSchema,
  Font: FontSchema,
  FontList: FontListSchema,
  FontProgramInfo: FontProgramInfoSchema,
  FontResolveRun: FontResolveRunSchema,
  FontResolveRequest: FontResolveRequestSchema,
  ResolvedFontRun: ResolvedFontRunSchema,
  FontResolution: FontResolutionSchema,
} as const satisfies Record<string, z.ZodType>;

// ---------------------------------------------------------------------------
// Digital signatures: the JSON forms of the two-phase signing DTOs.
//
// `SignaturePrepared.digest` and `SignatureCompleteInput.cms` are bytes;
// `JSON.stringify` turns a typed array into an index-keyed object, which
// the completion gate then rejects. These codecs are the one definition
// the HTTP bodies and the server's durable `prepared_json` share.
// ---------------------------------------------------------------------------

export { fromBase64, toBase64 };

const Base64Schema = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/, 'base64');

export const DocumentVersionRefSchema: z.ZodType<DocumentVersionRef> = z.object({
  baseSha256: z.string().regex(/^[0-9a-f]{64}$/),
  editsVersion: z.number().int().nonnegative(),
});

export const ByteRangeSchema = z.tuple([
  z.number().int().nonnegative(),
  z.number().int().nonnegative(),
  z.number().int().nonnegative(),
  z.number().int().nonnegative(),
]);

/** `SignaturePrepared` with the digest as base64. */
export const SignaturePreparedWireSchema = z.object({
  signingId: z.string().min(1),
  digest: Base64Schema,
  algorithm: closed(z.enum(['sha256', 'sha384', 'sha512'])),
  byteRange: ByteRangeSchema,
  contentsSizeBytes: z.number().int().positive(),
  subFilter: z.string(),
  expectedVersion: DocumentVersionRefSchema,
  expiresAt: IsoDateTimeSchema.nullable(),
  /** The field the engine made for a document timestamp prepared with none. */
  field: FormFieldRefSchema.optional(),
});
export type SignaturePreparedWire = z.infer<typeof SignaturePreparedWireSchema>;

export function encodePrepared(prepared: SignaturePrepared): SignaturePreparedWire {
  return { ...prepared, digest: toBase64(prepared.digest) };
}

export function decodePrepared(wire: SignaturePreparedWire): SignaturePrepared {
  return {
    ...wire,
    digest: fromBase64(wire.digest),
    subFilter: wire.subFilter as SignaturePrepared['subFilter'],
  };
}

/** The JSON body of a completion: the CMS as base64 beside the fence. */
export const SignatureCompleteBodySchema = z.object({
  cms: Base64Schema.refine((v) => v.length > 0, 'cms is required'),
  expectedVersion: DocumentVersionRefSchema,
});
export type SignatureCompleteBody = z.infer<typeof SignatureCompleteBodySchema>;

/**
 * A document's validation data with each entry as base64, as a completion
 * carries its CMS: the certificates, OCSP responses and CRLs the file holds.
 */
export const ValidationInfoWireSchema = z.object({
  certificates: z.array(Base64Schema),
  ocspResponses: z.array(Base64Schema),
  crls: z.array(Base64Schema),
});
export type ValidationInfoWire = z.infer<typeof ValidationInfoWireSchema>;

export function encodeValidationInfo(info: ValidationInfo): ValidationInfoWire {
  return {
    certificates: info.certificates.map(toBase64),
    ocspResponses: info.ocspResponses.map(toBase64),
    crls: info.crls.map(toBase64),
  };
}

export function decodeValidationInfo(wire: ValidationInfoWire): ValidationInfo {
  return {
    certificates: wire.certificates.map(fromBase64),
    ocspResponses: wire.ocspResponses.map(fromBase64),
    crls: wire.crls.map(fromBase64),
  };
}

/** The JSON body that stores validation data: the entries to add, each as base64. */
export const ValidationInfoAddBodySchema = z.object({
  certificates: z.array(Base64Schema).optional(),
  ocspResponses: z.array(Base64Schema).optional(),
  crls: z.array(Base64Schema).optional(),
});
export type ValidationInfoAddBody = z.infer<typeof ValidationInfoAddBodySchema>;

/** What storing validation data answers: how many entries of each kind were new. */
export const ValidationInfoAddResultSchema: z.ZodType<ValidationInfoAddResult> = z.object({
  added: z.object({
    certificates: z.number().int().nonnegative(),
    ocspResponses: z.number().int().nonnegative(),
    crls: z.number().int().nonnegative(),
  }),
  meta: MutationMetaSchema,
});

// ---------------------------------------------------------------------------
// Digital signatures: the read-side DTOs, the prepare body, the analysis
// query, and the version catalog.
// ---------------------------------------------------------------------------

const DocMdpPermissionSchema = closed(z.union([z.literal(1), z.literal(2), z.literal(3)]));
const ModificationLevelSchema = closed(z.enum(['none', 'lta', 'fill', 'annotate']));
const DigestAlgorithmSchema = closed(z.enum(['sha1', 'sha256', 'sha384', 'sha512']));

export const FieldLockSpecSchema: z.ZodType<FieldLockSpec> = z.object({
  action: closed(z.enum(['all', 'include', 'exclude'])),
  fields: z.array(z.string()),
  permission: DocMdpPermissionSchema.optional(),
});

export const SignatureSeedValueSchema: z.ZodType<SignatureSeedValue> = z.object({
  parserVersion: z.number().int().nullable(),
  parserVersionRequired: z.boolean(),
  mdp: closed(z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)])).nullable(),
  filter: z.string().nullable(),
  filterRequired: z.boolean(),
  subFilters: z.array(z.string()),
  subFiltersRequired: z.boolean(),
  digestMethods: z.array(z.string()),
  digestMethodsRequired: z.boolean(),
  reasons: z.array(z.string()),
  reasonsRequired: z.boolean(),
  unsupportedRequired: z.boolean(),
});

export const SignatureDTOSchema: z.ZodType<Signature> = z.object({
  index: z.number().int().nonnegative(),
  field: FormFieldRefSchema,
  fieldName: z.string(),
  widget: FormFieldWidgetSchema.nullable(),
  signed: z.boolean(),
  kind: closed(z.enum(['signature', 'timestamp'])),
  filter: z.string().nullable(),
  subFilter: z.string().nullable(),
  byteRange: ByteRangeSchema.nullable(),
  contentsSizeBytes: z.number().int().nonnegative(),
  coverage: closed(z.enum(['whole-revision', 'partial', 'malformed'])).nullable(),
  revisionIndex: z.number().int().nonnegative().nullable(),
  signer: z.object({
    name: z.string().nullable(),
    reason: z.string().nullable(),
    location: z.string().nullable(),
    contactInfo: z.string().nullable(),
    signedAt: IsoDateTimeSchema.nullable(),
  }),
  docMdp: DocMdpPermissionSchema.nullable(),
  catalogCertification: z.boolean(),
  fieldMdp: FieldLockSpecSchema.nullable(),
  lock: FieldLockSpecSchema.nullable(),
  seedValue: SignatureSeedValueSchema.nullable(),
});

/**
 * Signature models with a stable public name (see `DocumentWireComponents`).
 * Named, a signature's `fieldMdp.permission` points to its own schema, not to
 * the nullable `docMdp` beside it.
 */
export const SignatureWireComponents = {
  DocMdpPermission: DocMdpPermissionSchema,
  FieldLockSpec: FieldLockSpecSchema,
} as const satisfies Record<string, z.ZodType>;

export const DocumentProtectionSchema: z.ZodType<DocumentProtection> = z.object({
  enforced: ModificationLevelSchema.nullable(),
  judged: ModificationLevelSchema.nullable(),
  certification: z
    .object({ signatureIndex: z.number().int().nonnegative(), permission: DocMdpPermissionSchema })
    .nullable(),
  fieldLocks: z.array(
    z.object({
      signatureIndex: z.number().int().nonnegative(),
      source: closed(z.enum(['fieldmdp', 'lock'])),
      spec: FieldLockSpecSchema,
    }),
  ),
  policyVersion: z.number().int(),
});

export const PdfRevisionSchema: z.ZodType<PdfRevision> = z.object({
  index: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  xrefOffset: z.number().int().nonnegative(),
  signatureIndex: z.number().int().nonnegative().nullable(),
});

export const SignatureSnapshotSchema: z.ZodType<SignatureSnapshot> = z.object({
  chainValid: z.boolean(),
  revisions: z.array(PdfRevisionSchema),
  signatures: z.array(SignatureDTOSchema),
  protection: DocumentProtectionSchema,
});

export const BaseVersionInfoSchema: z.ZodType<BaseVersionInfo> = z.object({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  sizeBytes: z.number().int().nonnegative(),
});

export const SignatureCompleteResultSchema: z.ZodType<SignatureCompleteResult> = z.object({
  status: closed(z.enum(['completed', 'already-completed'])),
  signature: SignatureDTOSchema,
  version: BaseVersionInfoSchema,
  previous: DocumentVersionRefSchema,
  protection: DocumentProtectionSchema,
  meta: MutationMetaSchema,
});

export const SignatureCancelResultSchema: z.ZodType<SignatureCancelResult> = z.object({
  status: closed(z.enum(['cancelled', 'already-completed', 'unknown'])),
});

const ChangeFindingSchema = z.object({
  rule: z.string(),
  verdict: closed(z.enum(['permitted', 'forbidden', 'incomplete'])),
  objectNumber: z.number().int().nonnegative(),
  edge: z.string().optional(),
  detail: z.string().optional(),
});

const AnalysisDetailSchema = z.enum(['summary', 'full']);

/** The analysis: one verdict (`current`) with its findings, the restrictions it was judged under, and facts about the revisions in between. */
export const ChangeAnalysisSchema = z.object({
  mode: closed(z.enum(['authoritative', 'exploratory'])),
  policyVersion: z.number().int(),
  basis: z.object({
    version: BaseVersionInfoSchema,
    editsVersion: z.number().int().nonnegative(),
    source: closed(z.enum(['persisted', 'working-copy'])),
  }),
  since: z.object({
    revisionIndex: z.number().int().nonnegative(),
    signatureIndex: z.number().int().nonnegative().nullable(),
  }),
  until: z.object({ revisionIndex: z.number().int().nonnegative() }),
  restrictions: z.array(
    z.object({
      signatureIndex: z.number().int().nonnegative(),
      revisionIndex: z.number().int().nonnegative(),
      source: closed(z.enum(['docmdp', 'fieldmdp', 'lock'])),
      own: z.boolean(),
      permission: closed(z.union([z.literal(1), z.literal(2), z.literal(3)])).optional(),
      fields: z.unknown().optional(),
    }),
  ),
  current: z.object({
    verdict: closed(z.enum(['unchanged', 'permitted', 'forbidden', 'indeterminate'])),
    complete: z.boolean(),
    primary: ChangeFindingSchema.optional(),
    findings: z.array(ChangeFindingSchema),
    method: closed(z.enum(['net-state', 'net-state+replay'])),
  }),
  later: z.object({
    revisionCount: z.number().int().nonnegative(),
    undoneObjectNumbers: z.array(z.number().int().nonnegative()),
  }),
  /** Equals `current.verdict`. */
  verdict: closed(z.enum(['unchanged', 'permitted', 'forbidden', 'indeterminate'])),
  /** The step DTOs are large and evolving; carried verbatim. */
  steps: z.array(z.unknown()),
}) as unknown as z.ZodType<ChangeAnalysis>;

const SignatureSignerInputSchema = z.object({
  name: z.string().optional(),
  reason: z.string().optional(),
  location: z.string().optional(),
  contactInfo: z.string().optional(),
  signedAt: IsoDateTimeSchema.optional(),
});

/**
 * The `body` part of a visual signature fill: which part holds the mark (a
 * PNG, a JPEG or a one-page PDF), or `null` to take the field's mark out.
 */
export const SignatureAppearanceBodySchema = z.object({
  resources: FieldAppearanceResourceKeysSchema,
});
export type SignatureAppearanceBody = z.infer<typeof SignatureAppearanceBodySchema>;

/**
 * The `body` part of a prepare: `SignaturePrepareInput` with the
 * appearance artwork named by the key of its part instead of inline bytes.
 */
export const SignaturePrepareBodySchema = z.object({
  /** Left out only for a document timestamp: the engine then makes the field. */
  field: FormFieldRefSchema.optional(),
  kind: z.enum(['signature', 'timestamp']).optional(),
  subFilter: z.enum(['adbe.pkcs7.detached', 'ETSI.CAdES.detached']).optional(),
  digest: z.enum(['sha256', 'sha384', 'sha512']).optional(),
  contentsSizeBytes: z.number().int().positive().optional(),
  signer: SignatureSignerInputSchema.optional(),
  certify: z.object({ permission: DocMdpPermissionSchema }).optional(),
  lock: FieldLockSpecSchema.optional(),
  resources: AppearanceResourceKeysSchema.optional(),
});
export type SignaturePrepareBody = z.infer<typeof SignaturePrepareBodySchema>;

const optionalIndex = z.coerce.number().int().nonnegative().optional();

/** Layer analysis query (the current form): exactly one `since.*`; the working copy is the end. */
export const LayerAnalysisQuerySchema = z
  .object({
    'since.signature': optionalIndex,
    'since.revision': optionalIndex,
    level: ModificationLevelSchema.optional(),
    detail: AnalysisDetailSchema.optional(),
  })
  .refine((q) => (q['since.signature'] === undefined) !== (q['since.revision'] === undefined), {
    message: 'exactly one of since.signature / since.revision is required',
  });
export type LayerAnalysisQuery = z.infer<typeof LayerAnalysisQuerySchema>;

/**
 * The query of a stored version's signature list: `engine`, the `signatures` engine value the
 * caller read from `/head`. The answer is cached under the server's own value, and never
 * refused under another or under none.
 */
export const VersionSignaturesQuerySchema = z.object({ engine: z.string().optional() });
export type VersionSignaturesQuery = z.infer<typeof VersionSignaturesQuerySchema>;

/**
 * Version analysis query: as the layer's, plus `until` (a revision index; default the last) and
 * `engine`. A query parameter this schema doesn't name is dropped, so the `policy` a client of
 * 3.0 to 3.2 sends is read past.
 */
export const VersionAnalysisQuerySchema = z
  .object({
    'since.signature': optionalIndex,
    'since.revision': optionalIndex,
    until: optionalIndex,
    level: ModificationLevelSchema.optional(),
    detail: AnalysisDetailSchema.optional(),
    /**
     * The `analysis` engine value the caller read from `/head`: what the answer is computed
     * with besides the file. The answer is cached under the server's own value, and never
     * refused under another or under none.
     */
    engine: z.string().optional(),
  })
  .refine((q) => (q['since.signature'] === undefined) !== (q['since.revision'] === undefined), {
    message: 'exactly one of since.signature / since.revision is required',
  });
export type VersionAnalysisQuery = z.infer<typeof VersionAnalysisQuerySchema>;

export function analyzeInputFromQuery(
  query: LayerAnalysisQuery | VersionAnalysisQuery,
  until: AnalyzeInput['until'],
): AnalyzeInput {
  const since =
    query['since.signature'] !== undefined
      ? { signatureIndex: query['since.signature'] }
      : { revisionIndex: query['since.revision'] ?? 0 };
  return {
    since,
    ...(until !== undefined ? { until } : {}),
    ...(query.level !== undefined ? { exploratoryLevel: query.level } : {}),
    ...(query.detail !== undefined ? { detail: query.detail } : {}),
  };
}

/** One of a layer's versions: the upload, or one its signatures made. */
export const LayerVersionSchema = z.object({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  sizeBytes: z.number().int().nonnegative(),
  number: z.number().int().positive(),
  parentSha256: z.string().nullable(),
  producer: closed(z.enum(['upload', 'signature'])),
  signingId: z.string().nullable(),
  createdAt: IsoDateTimeSchema,
});
export type LayerVersion = z.infer<typeof LayerVersionSchema>;

export const LayerVersionsSchema = z.object({
  /** The layer's base: the upload, or the version its last signature made. */
  baseSha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** Oldest first: the upload, then the versions the layer's signatures made. */
  versions: z.array(LayerVersionSchema),
});
export type LayerVersions = z.infer<typeof LayerVersionsSchema>;

export { DigestAlgorithmSchema, ModificationLevelSchema };

export const PageScaleResultSchema = z.object({
  page: PageRefSchema,
  layout: PageListSnapshotSchema,
  meta: MutationMetaSchema,
});
