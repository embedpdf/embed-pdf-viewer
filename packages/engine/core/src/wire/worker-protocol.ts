import type { AnnotationList } from '../annotation/AnnotationList';
import type { AnnotationFamily } from '../annotation/family';
import type { AnnotationDraft, AnnotationPatch } from '../annotation/kinds';
import type { WidgetPatch } from '../annotation/kinds/widget';
import type { WireAnnotationResources } from '../annotation/resources';
import type { AnnotationActor, AnnotationAuthority, ChangeAuthority } from '../auth/scope';
import type {
  AnnotationAppearanceMode,
  AnnotationAppearanceRenderOptions,
  AnnotationAppearancesResult,
} from '../dto/AnnotationRender';
import type { Attachment, AttachmentRef } from '../dto/Attachment';
import type { CustomMetadata } from '../dto/CustomMetadata';
import type { CustomMetadataPatch } from '../dto/CustomMetadataPatch';
import type { CodePointRange, FontResolveRun } from '../dto/DocumentFonts';
import type { DocumentMetadata } from '../dto/DocumentMetadata';
import type { DocumentOutline } from '../dto/DocumentOutline';
import type { FontIdentityInfo } from '../dto/FontSpec';
import type { PdfMeasure, PageMeasurementViewport } from '../dto/Measure';
import type { MetadataPatch } from '../dto/MetadataPatch';
import type { PageExtractFlatten } from '../dto/PageExtract';
import type { PageGeometrySnapshot } from '../dto/PageGeometrySnapshot';
import type { PageListSnapshot } from '../dto/PageListSnapshot';
import type { PageNetworkRenderFormat, PageRaster, PageRenderOptions } from '../dto/PageRender';
import type { PageTextSnapshot } from '../dto/PageTextSnapshot';
import type { DocumentActionsSnapshot } from '../dto/PdfAction';
import type { PdfSaveMode } from '../dto/PdfSaveMode';
import type { PieceInfoPatch, PieceInfoSnapshot } from '../dto/PieceInfo';
import type { PieceInfoDeleteResult, PieceInfoUpdateResult } from '../engine/PieceInfoService';
import type { SerializedEngineError } from '../errors/EngineError';
import type {
  EngineFontFacts,
  FallbackTier,
  FontListFacts,
  ResolvedRunFacts,
} from '../fonts/fontList';
import type { FormFieldDraft, WidgetPlacement } from '../forms/draft';
import type { FormFieldPatch } from '../forms/patch';
import type { FormSnapshot } from '../forms/snapshot';
import type { FormFieldValue } from '../forms/value';
import type { AnnotationRef } from '../identity/AnnotationRef';
import type { FormFieldRef } from '../identity/FormFieldRef';
import type { ObjectNumberRange } from '../identity/ObjectNumbers';
import type { PageRef } from '../identity/PageRef';
import type { AnnotationFlattenResult } from '../mutation/AnnotationFlattenResult';
import type {
  AnnotationCreateResult,
  AnnotationDeleteResult,
  AnnotationReorderResult,
  AnnotationUpdateResult,
} from '../mutation/AnnotationMutationResults';
import type { Change, ChangeItem, ChangeResult, RecordedChange } from '../mutation/Change';
import type { CustomMetadataUpdateResult } from '../mutation/CustomMetadataUpdateResult';
import type {
  FormFieldCreateResult,
  FormFieldDeleteResult,
  FormFieldUpdateResult,
  FormRepairResult,
  FormResetResult,
  FormSetValueResult,
  FormWidgetLinkResult,
  FormWidgetsReorderResult,
  FormCalculationsReorderResult,
  FormWidgetUpdateResult,
  FormWidgetDeleteResult,
} from '../mutation/FormMutationResults';
import type { AnnotationPosition, FieldPosition } from '../mutation/ListPosition';
import type { MetadataUpdateResult } from '../mutation/MetadataUpdateResult';
import type { PageFlattenResult, PageFlattenUsage } from '../mutation/PageFlattenResult';
import type { PageNameResult } from '../mutation/PageNameResult';
import type { PageScaleResult } from '../mutation/PageScaleResult';
import type { RedactionApplyResult, RedactionApplyScope } from '../mutation/RedactionApplyResult';
import type { Coordinates, PageCoordinates } from '../pageSpace/coordinates';
import type { WorkingSetPage } from '../scheduling/facts';
import type { SearchRequest, SearchSlice } from '../search/types';
import type { AnalyzeInput, ChangeAnalysis } from '../signature/analysis/types';
import type {
  BaseVersionInfo,
  DigestAlgorithm,
  DocumentProtection,
  SignatureCancelResult,
  SignatureCompleteInput,
  SignatureCompleteResult,
  Signature,
  SignaturePrepareInput,
  SignaturePrepared,
  SignatureSnapshot,
  SignedDocumentPolicy,
  ValidationInfoAddResult,
} from '../signature/types';
import type { SyncCheckpoint, SyncCheckpointChanges } from '../sync/checkpoint';
import type { SyncAuthorContext } from '../sync/rights';
import type {
  SyncAnswer,
  SyncApplyResult,
  SyncBase,
  SyncKey,
  SyncRecord,
  SyncSubmission,
} from '../sync/types';
import type { WireAnnotationBundle } from '../transfer/AnnotationBundle';
import type { AnnotationImportResult } from '../transfer/annotationImport';
import type { BundleImportPages, ResourceId } from '../transfer/bundle';
import type { BundleLimits } from '../transfer/bundleLimits';
import type { AnnotationExportSelection } from '../transfer/exportSelection';
import type { WireFormBundle } from '../transfer/FormBundle';
import type { FormExportSelection } from '../transfer/formExport';
import type { FormImportResult, FormValuesImportResult } from '../transfer/formImport';

/**
 * Wire protocol used between an Engine-side queue and any Worker host
 * (browser Web Worker, Node worker_thread, inline). Cloud HTTP traffic
 * uses a different envelope; this is purely the worker boundary.
 *
 * Identical between @embedpdf/engine and @cloudpdf/server because
 * the WorkerHost dispatch logic is the same on both sides — only the
 * underlying PdfRuntimeModule (WASM vs native) differs.
 */
export type WorkerJobId = number;

/**
 * What a job does to its document: part of every job request's definition,
 * so the one fact has one home. The worker queue keeps each document's jobs
 * in the order this asks for, and the worker closes parsed pages a write may
 * have changed.
 *
 * - `read`: changes nothing. It sees every write asked before it, and may see
 *   one asked after it.
 * - `snapshot`: reads the document as of its call, so writes asked after it
 *   wait for it (saving, exporting, preparing a signing).
 * - `session`: changes the session, not the document, so writes asked after it
 *   wait for it (font settings, cancelling a signing). Reads don't.
 * - `write`: changes the document, but no page's content (annotations, forms,
 *   metadata, attachments, names).
 * - `contentWrite`: may change what pages show (page edits, flattening,
 *   redaction, a completed signing).
 * - `runtimeWrite`: changes the runtime, for every document (fonts).
 * - `open`: opens the document, or unlocks it; everything after it waits.
 * - `close`: closes the document, or one layer of it, after everything before it.
 */
export type RequestEffect =
  | 'read'
  | 'snapshot'
  | 'session'
  | 'write'
  | 'contentWrite'
  | 'runtimeWrite'
  | 'open'
  | 'close';

/** What every document write request may carry besides its own fields. */
export interface WriteJobFields {
  /**
   * The write's id (`WriteOptions.opId`, or the one minted for it). The
   * worker answers a second job with the same id from the first one's
   * outcome, and keys what undoing the write needs under it.
   */
  opId: string;
  /**
   * The first object number the objects the write makes for itself may take
   * (appearance streams, fonts). The worker raises the layer's last object
   * number to just below it before the write runs. A caller that hands
   * object numbers to editing sessions keeps them all below it, so the
   * write's own objects never land on one.
   */
  objectNumberFloor?: number;
  /**
   * Set when no `doc.sync.onChange` handler listened when the write was
   * asked for. The worker keeps the records but transfers no outgoing bytes.
   */
  syncSendsNothing?: boolean;
  /** A local edit that would enqueue a submission must also be allowed to deliver it. */
  syncDeliveryError?: SerializedEngineError;
}

export interface OpenFatMemoryWorkerRequest {
  kind: 'open.fatMem';
  effect: 'open';
  jobId: WorkerJobId;
  docId: string;
  bytes: ArrayBuffer;
  password: string | null;
  /** Default `protect`. */
  signedDocumentPolicy?: SignedDocumentPolicy;
  /**
   * Who decides which object numbers a create may name. `'session'` (the
   * default) hands numbers out itself (`objectNumbers.reserve`, and
   * `reserveObjectNumbers` here) and refuses a create naming one it doesn't
   * hold. `'caller'` trusts the caller, which checked every number before
   * sending the job (a server that hands numbers to editing sessions).
   */
  objectNumbers?: 'session' | 'caller';
  /** Object numbers to hand this session as it opens (`'session'` only); the result has them. */
  reserveObjectNumbers?: number;
  /** Prefix for names and keys generated for new annotations. */
  annotationNamePrefix?: string;
  /** Keep the document's sync: its keys, and the records of each local write. */
  sync?: SyncOpenRequest;
}

export type LayerOpenSource =
  | { kind: 'fresh' }
  | { kind: 'raw-delta'; bytes: ArrayBuffer }
  | { kind: 'artifact'; bytes: ArrayBuffer }
  | { kind: 'artifact-file'; path: string };

export interface OpenLayerMemoryBaseWorkerRequest {
  kind: 'open.layerMemBase';
  effect: 'open';
  jobId: WorkerJobId;
  docId: string;
  /**
   * Omit for a handle whose docId already uniquely identifies the layer
   * session. Cloud layer sessions supply a real layer name when multiple
   * layer views must live under one docId.
   */
  layerName?: string;
  baseKey: string;
  baseBytes: ArrayBuffer;
  layer: LayerOpenSource;
  password: string | null;
  signedDocumentPolicy?: SignedDocumentPolicy;
  /**
   * SHA-256 (hex) of the base bytes, when the caller already holds a
   * verified one. Saves the runtime a full pass over the file; an identity
   * claim only (a wrong value breaks the caller's own layer artifacts).
   */
  baseSha256?: string;
  /**
   * Who decides which object numbers a create may name. `'session'` (the
   * default) hands numbers out itself (`objectNumbers.reserve`, and
   * `reserveObjectNumbers` here) and refuses a create naming one it doesn't
   * hold. `'caller'` trusts the caller, which checked every number before
   * sending the job (a server that hands numbers to editing sessions).
   */
  objectNumbers?: 'session' | 'caller';
  /** Object numbers to hand this session as it opens (`'session'` only); the result has them. */
  reserveObjectNumbers?: number;
  /** Prefix for names and keys generated for new annotations. */
  annotationNamePrefix?: string;
  /** Keep the document's sync: its keys, and the records of each local write. */
  sync?: SyncOpenRequest;
}

export interface OpenLayerFileBaseWorkerRequest {
  kind: 'open.layerFileBase';
  effect: 'open';
  jobId: WorkerJobId;
  docId: string;
  /**
   * Omit for the base-view session. Supplying a name opens a separate
   * layer session under the same docId.
   */
  layerName?: string;
  baseKey: string;
  basePath: string;
  layer: LayerOpenSource;
  password: string | null;
  signedDocumentPolicy?: SignedDocumentPolicy;
  /** See `OpenLayerMemoryBaseWorkerRequest.baseSha256`. */
  baseSha256?: string;
  /**
   * Who decides which object numbers a create may name. `'session'` (the
   * default) hands numbers out itself (`objectNumbers.reserve`, and
   * `reserveObjectNumbers` here) and refuses a create naming one it doesn't
   * hold. `'caller'` trusts the caller, which checked every number before
   * sending the job (a server that hands numbers to editing sessions).
   */
  objectNumbers?: 'session' | 'caller';
  /** Object numbers to hand this session as it opens (`'session'` only); the result has them. */
  reserveObjectNumbers?: number;
  /** Prefix for names and keys generated for new annotations. */
  annotationNamePrefix?: string;
  /** Keep the document's sync: its keys, and the records of each local write. */
  sync?: SyncOpenRequest;
}

/** What a session that keeps its sync is opened with. */
export interface SyncOpenRequest {
  order: 'client' | 'server';
  /** The session the records of its local writes carry, as its events name it. */
  session: string;
  /** Current writer and grants are supplied by the opener, independently of the stored data.
   * Only after the worker checks access and identifies the base can the opener load storage. */
  recovery?: {
    readonly userId: string;
    readonly scope: readonly string[];
  };
}

/**
 * What one write of a session that keeps its sync sends: the records of the
 * annotations it wrote, and the bytes the records name, each once.
 */
export interface SyncWriteFacts {
  /** A server submission committed. The sender reads its bytes with sync.pending. */
  enqueued?: true;
  opId: string;
  /**
   * The file the records belong to, as the document is on it now. Left out
   * when no handler listened as the write was asked for
   * (`syncSendsNothing`): the records reach no one.
   */
  base?: SyncBase;
  records: SyncRecord[];
  resources: Record<ResourceId, ArrayBuffer>;
  /**
   * The writes that brought the document in line with what stands after the
   * local write (what waited for an annotation it brought back, shown), in
   * page space: published as the sessions' whose records they show.
   */
  settled: SyncWrittenItem[];
}

/** One write sync made, as its change item says, and the session whose record it shows. */
export interface SyncWrittenItem<C extends Coordinates = PageCoordinates> {
  session: string;
  item: ChangeItem<C>;
}

export type OpenWorkerRequest =
  | OpenFatMemoryWorkerRequest
  | OpenLayerMemoryBaseWorkerRequest
  | OpenLayerFileBaseWorkerRequest;

// ---------------------------------------------------------------------------
// Digital signatures (read side) and the saved version.
// ---------------------------------------------------------------------------

export interface SignaturesListWorkerRequest {
  kind: 'signatures.list';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  /**
   * Read the session's working copy (its unsaved state as one more revision
   * over the loaded bytes) instead of the loaded bytes. The cloud server
   * sets it: its layer sessions keep every committed edit in memory, so the
   * layer's durable state is the working copy. No-op without unsaved edits.
   */
  workingCopy?: boolean;
}

export interface SignaturesContentsWorkerRequest {
  kind: 'signatures.contents';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  ref: FormFieldRef;
}

export interface SignaturesDigestWorkerRequest {
  kind: 'signatures.digest';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  ref: FormFieldRef;
  algorithm: DigestAlgorithm;
}

export interface SignaturesRevisionBytesWorkerRequest {
  kind: 'signatures.revisionBytes';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  revisionIndex: number;
}

export interface DocumentVersionWorkerRequest {
  kind: 'document.version';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
}

export interface SignaturesPrepareWorkerRequest {
  kind: 'signatures.prepare';
  effect: 'snapshot';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  input: SignaturePrepareInput;
  /** Who signs and their grants: the field must be theirs to sign. */
  authority: ChangeAuthority;
}

export interface SignaturesCompleteWorkerRequest extends WriteJobFields {
  kind: 'signatures.complete';
  effect: 'contentWrite';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  input: SignatureCompleteInput;
  artifactPath?: string;
  /** Who signs and their grants: the field must still be theirs to sign. */
  authority: ChangeAuthority;
}

export interface SignaturesCancelWorkerRequest {
  kind: 'signatures.cancel';
  effect: 'session';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  signingId: string;
}

export interface SignaturesValidationInfoWorkerRequest {
  kind: 'signatures.validationInfo';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
}

/** Store validation data; see `DocumentSignaturesService.addValidationInfo`. */
export interface SignaturesAddValidationInfoWorkerRequest extends WriteJobFields {
  kind: 'signatures.addValidationInfo';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  certificates: ArrayBuffer[];
  ocspResponses: ArrayBuffer[];
  crls: ArrayBuffer[];
  artifactPath?: string;
}

export interface SignaturesAnalyzeWorkerRequest {
  kind: 'signatures.analyze';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  input: AnalyzeInput;
}

/**
 * Session-less: install a CMS into a signing candidate file and verify the
 * result. The server rebuilds the candidate (base ⊕ durable tail) on
 * whichever replica completes the signing, so this never addresses a
 * session: the file is patched in place, opened into a transient session
 * for the checks, and closed. The caller keeps the sealed file.
 */
export interface SignaturesFinalizeCandidateWorkerRequest {
  kind: 'signatures.finalizeCandidate';
  effect: 'read';
  jobId: WorkerJobId;
  /** The candidate on the worker's filesystem; its /Contents hole is patched in place. */
  path: string;
  /** The /ByteRange the prepare reported — the fence every check is made against. */
  byteRange: [number, number, number, number];
  /** The reserved /Contents size the prepare reported (the hole holds twice as many hex digits). */
  contentsSizeBytes: number;
  fieldObjectNumber: number;
  /** The detached CMS over the prepared digest. */
  cms: ArrayBuffer;
  password?: string | null;
}

export interface MetadataReadWorkerRequest {
  kind: 'metadata.read';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
}

export interface MetadataUpdateWorkerRequest extends WriteJobFields {
  kind: 'metadata.update';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  patch: MetadataPatch;
  artifactPath?: string;
}

export interface MetadataReadCustomWorkerRequest {
  kind: 'metadata.readCustom';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
}

export interface MetadataUpdateCustomWorkerRequest extends WriteJobFields {
  kind: 'metadata.updateCustom';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  patch: CustomMetadataPatch;
  artifactPath?: string;
}

export interface ActionsReadWorkerRequest {
  kind: 'actions.read';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
}

/** The document's outline: every item, depth first (no page is loaded). */
export interface OutlineReadWorkerRequest {
  kind: 'outline.read';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
}

/**
 * The annotations of the given pages, or of every page: a raw read off the
 * document (no page is loaded), one snapshot per page.
 */
export interface AnnotationsListWorkerRequest {
  kind: 'annotations.list';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  /** In the order to list them; every page when omitted. */
  pages?: PageRef[];
}

/**
 * Batch-render every appearance stream of one family on a page. Acquires a
 * `pagePtr`, iterates `/Annots`, and renders each annotation's `/AP` via
 * `EPDF_RenderAnnotBitmap` into its own raster. Read-only.
 */
export interface AnnotationsRenderAppearancesWorkerRequest {
  kind: 'annotations.renderAppearances';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
  /** The page's annotations except widgets, or its widgets (`page.forms`). */
  family: AnnotationFamily;
  options?: AnnotationAppearanceRenderOptions;
}

export interface AnnotationsCreateWorkerRequest<
  C extends Coordinates = PageCoordinates,
> extends WriteJobFields {
  kind: 'annotations.create';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
  draft: AnnotationDraft<C>;
  /** The object number the annotation gets; the next free one when absent. */
  objectNumber?: number;
  /**
   * The bytes beside the draft, by role. The producer puts each buffer on
   * the wirePack transfer list (zero-copy, same convention as `PageRaster`).
   */
  resources?: WireAnnotationResources;
  artifactPath?: string;
  /** The creator's identity and grants. A popup may also edit its note's open flag. */
  authority: AnnotationAuthority;
}

export interface AnnotationsUpdateWorkerRequest<
  C extends Coordinates = PageCoordinates,
> extends WriteJobFields {
  kind: 'annotations.update';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  ref: AnnotationRef;
  patch: AnnotationPatch<C>;
  /** The bytes beside the patch, by role — see the create request. */
  resources?: WireAnnotationResources;
  artifactPath?: string;
  /**
   * Who the update acts for and what they may do, checked against the
   * annotation inside the write. Its identity refreshes
   * /EMBD_Metadata/UpdatedBy; UserID, GroupID and CreatedBy stay unless the
   * patch reassigns the group.
   */
  authority: AnnotationAuthority;
}

/**
 * One change (`doc.apply`): its ops in order, as one transaction, or the
 * reverse of an earlier write (`{ undoOf }`). Each op is checked as its
 * single verb's job checks it, inside the write.
 *
 * A change stays in page space across the worker, both ways: each op's places
 * turn into the file's coordinates right before it runs, and its answer's
 * back right after, against the document as it is then. An earlier op of the
 * same change can add, remove or put back a page a later one names.
 */
export interface DocumentApplyWorkerRequest extends WriteJobFields {
  kind: 'document.apply';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  /** The ops, with their bytes by role on the transfer list, as the single verbs send them. */
  change: Change<PageCoordinates, WireAnnotationResources>;
  /**
   * Who the change acts for, what they may do and what the document's
   * signatures forbid, checked inside the write against each op (the ops of
   * an undo included) and each annotation an op creates, changes or removes.
   * Creates stamp its identity, in the group the draft names; an undo needs
   * its user to be the one who made the change.
   */
  authority: ChangeAuthority;
  artifactPath?: string;
}

/**
 * What the engine kept of a change so it can undo it, as it crosses the
 * worker boundary: who made it and the steps that reverse it. Its steps are
 * the engine's own; a caller stores them and hands them back, never reads
 * them.
 */
export interface ChangeRecordPayload {
  readonly userId: string | null;
  readonly steps: readonly unknown[];
}

/** One change of a server request (see `DocumentApplyChangesWorkerRequest`). */
export interface ServerChange {
  opId: string;
  /** Its ops (a single-verb route's one op, an import's among them), or an undo. */
  change: RecordedChange<PageCoordinates, WireAnnotationResources>;
  /** Who the change acts for (see `DocumentApplyWorkerRequest.authority`). */
  authority: ChangeAuthority;
  /**
   * For an undo of a change outside this request: the record that change
   * left, or null when it left none (it was refused, or wrote nothing). The
   * caller checked who may undo it and that nothing ended undo since. An undo
   * of an earlier change of the same request leaves it out: the job keeps
   * the records of its own changes.
   */
  record?: ChangeRecordPayload | null;
}

/**
 * A server request's changes, as one job: each runs in its own layer
 * transaction, committed or rolled back on its own, in order. A refusal is
 * that change's answer; anything else fails the job. The job saves one
 * artifact for the changes that applied. Page space both ways, each op
 * converted as it runs (see `DocumentApplyWorkerRequest`).
 */
export interface DocumentApplyChangesWorkerRequest {
  kind: 'document.applyChanges';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  changes: ServerChange[];
  /** See `WriteJobFields.objectNumberFloor`. */
  objectNumberFloor?: number;
  /** The limits a copy inside the document must stay within; the defaults otherwise. */
  limits?: BundleLimits;
  artifactPath?: string;
}

/** What one change of a server request answered. */
export type ServerChangeOutcome =
  | {
      opId: string;
      status: 'applied';
      result: ChangeResult;
      /** What undoes it, for the caller to keep; null when nothing can. */
      record: ChangeRecordPayload | null;
    }
  | { opId: string; status: 'refused'; error: SerializedEngineError };

export interface AnnotationsDeleteWorkerRequest extends WriteJobFields {
  kind: 'annotations.delete';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  ref: AnnotationRef;
  /**
   * Who the delete acts for and what they may do, checked inside the write
   * against the annotation and everything deleted with it (`deletedWith`).
   */
  authority: AnnotationAuthority;
  artifactPath?: string;
}

/** Flatten a chosen set of one page's annotations into its content — see
 *  `AnnotationFlattenInput`. A content + annotation mutation of that page. */
export interface AnnotationsFlattenWorkerRequest extends WriteJobFields {
  kind: 'annotations.flatten';
  effect: 'contentWrite';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
  refs: AnnotationRef[];
  usage: PageFlattenUsage;
  artifactPath?: string;
}

/** Flatten a chosen set of one page's annotation appearances into a new
 *  single-page PDF (bytes). A read: no artifact, no revision. */
export interface AnnotationsExportAppearanceWorkerRequest {
  kind: 'annotations.exportAppearance';
  effect: 'snapshot';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
  refs: AnnotationRef[];
}

/** Annotations and their resources as one bundle (`doc.annotations.export`). A read. */
export interface AnnotationsExportWorkerRequest {
  kind: 'annotations.export';
  effect: 'snapshot';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  selection: AnnotationExportSelection;
  /** The limits the bundle must stay within; the defaults otherwise. */
  limits?: BundleLimits;
}

/**
 * A bundle's annotations, created as one change (`doc.annotations.import`).
 * The producer puts each resource's buffer on the transfer list. The bundle
 * stays in page space on its way in: the import measures each item on the
 * page it goes to, which only the import works out.
 */
export interface AnnotationsImportWorkerRequest extends WriteJobFields {
  kind: 'annotations.import';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  bundle: WireAnnotationBundle;
  pages?: BundleImportPages;
  attribution: 'restore' | 'stamp';
  /**
   * The session: who `'stamp'` attributes each annotation to, as on create,
   * and whose user `'restore'` records as `importedBy`.
   */
  actor?: AnnotationActor;
  /** The limits the bundle must stay within; the defaults otherwise. */
  limits?: BundleLimits;
  artifactPath?: string;
}

/**
 * Records written elsewhere, applied to a session that keeps its sync
 * (`doc.sync.apply`). Each resource's buffer is on the transfer
 * list. Records are page space, as the records of local writes are.
 */
export interface SyncApplyWorkerRequest extends WriteJobFields {
  kind: 'sync.apply';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  /** The file the records belong to: refused, with nothing applied, when the document is on another. */
  base: SyncBase;
  /** Check records inside the write. Omitted for a trusted restore. */
  author?: SyncAuthorContext;
  records: SyncRecord[];
  resources: Record<ResourceId, ArrayBuffer>;
  /** The limits the records must stay within; the defaults otherwise. */
  limits?: BundleLimits;
  artifactPath?: string;
}

/** Read a detached copy of all unanswered submissions in commit order. */
export interface SyncPendingWorkerRequest {
  kind: 'sync.pending';
  effect: 'snapshot';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
}

/** Settle one submission in the same transaction as the PDF changes it causes. */
export interface SyncAnswerWorkerRequest extends WriteJobFields {
  kind: 'sync.answer';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  answer: SyncAnswer;
}

/** Everything that differs from the file as opened, as records (`doc.sync.snapshot`). */
export interface SyncSnapshotWorkerRequest {
  kind: 'sync.snapshot';
  effect: 'snapshot';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
}

/**
 * The key of the annotation `ref` names (`doc.sync.keyOf`): a read of its
 * page, which reads that page's keys the first time one is asked for.
 */
export interface SyncKeyOfWorkerRequest {
  kind: 'sync.keyOf';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  /** `ref`'s page: the read is ranked as other reads of that page are. */
  page: PageRef;
  ref: AnnotationRef;
}

/**
 * The annotation the document shows under `key` (`doc.sync.refOf`): a read
 * of the key's page, which reads that page's keys the first time one is
 * asked for.
 */
export interface SyncRefOfWorkerRequest {
  kind: 'sync.refOf';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  /** The key's page: the read is ranked as other reads of that page are. */
  page: PageRef;
  key: SyncKey;
}

/** An annotation's `appearance` resource: its drawing, as a one-page PDF (bytes). A read. */
export interface AnnotationsReadAppearanceWorkerRequest {
  kind: 'annotations.readAppearance';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
  ref: AnnotationRef;
}

/** A page's annotations' stacking order: `refs` go together to `position`. */
export interface AnnotationsReorderWorkerRequest extends WriteJobFields {
  kind: 'annotations.reorder';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
  refs: AnnotationRef[];
  position: AnnotationPosition;
  /** Who the reorder acts for and what they may do: checked against each annotation, inside the write. */
  authority: AnnotationAuthority;
  artifactPath?: string;
}

/**
 * Complete reconciled form snapshot. Cheap between mutations: the worker
 * caches the underlying EPDFForm model keyed on the session's mutation
 * counter and rebuilds only after a write.
 */
export interface FormsListWorkerRequest {
  kind: 'forms.list';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
}

export interface FormsSetValueWorkerRequest extends WriteJobFields {
  kind: 'forms.setValue';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  ref: FormFieldRef;
  value: FormFieldValue;
  artifactPath?: string;
  /** Who the write acts for and their grants, checked field by field inside the write. */
  authority: ChangeAuthority;
}

export interface FormsResetWorkerRequest extends WriteJobFields {
  kind: 'forms.reset';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  /** The fields to reset; absent resets the whole form. */
  refs?: FormFieldRef[];
  artifactPath?: string;
  /** Who the write acts for and their grants, checked field by field inside the write. */
  authority: ChangeAuthority;
}

/** `doc.forms.export`: the fields a selection takes, as a bundle. A snapshot read. */
export interface FormsExportWorkerRequest {
  kind: 'forms.export';
  effect: 'snapshot';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  selection: FormExportSelection;
  /** The limits the bundle must stay within; the defaults otherwise. */
  limits?: BundleLimits;
}

/** `doc.forms.import`: a bundle's design, as one change (see `FormImportOp`). */
export interface FormsImportWorkerRequest extends WriteJobFields {
  kind: 'forms.import';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  /** Page space; each resource on the transfer list. */
  bundle: WireFormBundle;
  pages?: BundleImportPages;
  attribution: 'restore' | 'stamp';
  values: boolean;
  /**
   * Who imports and their grants: whom `'stamp'` makes the creator, whose
   * user `'restore'` records as `importedBy`, and who may put the fields in
   * which groups.
   */
  authority: ChangeAuthority;
  limits?: BundleLimits;
  /** Whether the caller holds `doc.forms.script`: without it, scripts, submits and links are left out. */
  mayScript: boolean;
  artifactPath?: string;
}

/** `doc.forms.importValues`: a bundle's values, as one change (see `FormImportOp`). */
export interface FormsImportValuesWorkerRequest extends WriteJobFields {
  kind: 'forms.importValues';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  bundle: WireFormBundle;
  /** Unused: a fill records nobody (see `FormValuesImportOptions.attribution`). */
  attribution: 'restore' | 'stamp';
  /** Who imports and their grants: which fields they may fill. */
  authority: ChangeAuthority;
  limits?: BundleLimits;
  artifactPath?: string;
}

export interface FormsRepairWorkerRequest extends WriteJobFields {
  kind: 'forms.repair';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  bakeAppearances?: boolean;
  artifactPath?: string;
}

export interface FormsCreateFieldWorkerRequest<
  C extends Coordinates = PageCoordinates,
> extends WriteJobFields {
  kind: 'forms.createField';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  draft: FormFieldDraft<C>;
  /** The field's object number; the next free one when absent. */
  objectNumber?: number;
  /** Its widgets' object numbers, in `draft.widgets` order; the next free ones when absent. */
  widgetObjectNumbers?: number[];
  artifactPath?: string;
  /**
   * Who creates the field (stamped as its creator, and whose group it goes
   * in by default) and their grants: which groups they may put it in.
   */
  authority: ChangeAuthority;
}

export interface FormsUpdateFieldWorkerRequest extends WriteJobFields {
  kind: 'forms.updateField';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  ref: FormFieldRef;
  patch: FormFieldPatch;
  artifactPath?: string;
  /** Who changes the field and their grants: which group they may move it to. */
  authority: ChangeAuthority;
}

/**
 * Draw a mark into every widget of an unsigned signature field (the visual
 * fill), or take it out again.
 */
export interface FormsSetSignatureAppearanceWorkerRequest extends WriteJobFields {
  kind: 'forms.setSignatureAppearance';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  ref: FormFieldRef;
  /**
   * A mark passed as its bytes (PNG, JPEG or a one-page PDF); `null` takes
   * the field's mark out. A request carries this or `pdf`.
   */
  appearance?: ArrayBuffer | null;
  /** A mark passed as `{ pdf }`: its bytes, read as a one-page PDF and nothing else. */
  pdf?: ArrayBuffer;
  artifactPath?: string;
  /** Who draws the look and their grants: the field must be theirs to sign. */
  authority: ChangeAuthority;
}

export interface FormsDeleteFieldWorkerRequest extends WriteJobFields {
  kind: 'forms.deleteField';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  ref: FormFieldRef;
  artifactPath?: string;
}

export interface FormsAddWidgetWorkerRequest<
  C extends Coordinates = PageCoordinates,
> extends WriteJobFields {
  kind: 'forms.addWidget';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  ref: FormFieldRef;
  placement: WidgetPlacement<C>;
  /** The new widget's object number; the next free one when absent. */
  objectNumber?: number;
  /** Where a merged field's widget moves when it splits; the next free one when absent. */
  splitObjectNumber?: number;
  artifactPath?: string;
}

export interface FormsDetachWidgetWorkerRequest extends WriteJobFields {
  kind: 'forms.detachWidget';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  ref: FormFieldRef;
  widget: AnnotationRef;
  artifactPath?: string;
}

/** A widget leaves its page, and its field when it has one. */
export interface FormsDeleteWidgetWorkerRequest extends WriteJobFields {
  kind: 'forms.deleteWidget';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  widget: AnnotationRef;
  artifactPath?: string;
}

/** The form's calculation order: `fields` go together to `position`. */
export interface FormsReorderCalculationsWorkerRequest extends WriteJobFields {
  kind: 'forms.reorderCalculations';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  fields: FormFieldRef[];
  position: FieldPosition;
  artifactPath?: string;
}

/** A page's widgets' stacking order: `widgets` go together to `position`. */
export interface FormsReorderWidgetsWorkerRequest extends WriteJobFields {
  kind: 'forms.reorderWidgets';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
  widgets: AnnotationRef[];
  position: AnnotationPosition;
  artifactPath?: string;
}

export interface FormsUpdateWidgetWorkerRequest<
  C extends Coordinates = PageCoordinates,
> extends WriteJobFields {
  kind: 'forms.updateWidget';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  widget: AnnotationRef;
  patch: WidgetPatch<C>;
  artifactPath?: string;
}

export interface PagesListWorkerRequest {
  kind: 'pages.list';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
}

/**
 * Per-page plain-text extraction. Acquires a pagePtr and runs PDFium's
 * `FPDFText_LoadPage` → `FPDFText_GetText` chain: a slow-path per-page
 * read keyed by indirect object number.
 */
export interface PagesTextWorkerRequest {
  kind: 'pages.text';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
}

export interface PagesGeometryWorkerRequest {
  kind: 'pages.geometry';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
}

/**
 * A search request as the worker runs it: the request plus `skip`, a trusted
 * absolute resume position (scan-order pages already searched). For callers
 * that pin content versions themselves — the cloud wire pins the search
 * content epoch in the URL, so its routes resume by position alone.
 * Everyone else uses `cursor`, which also guards against changes between
 * batches; `cursor` takes precedence when both are set.
 */
export interface SearchScanRequest extends SearchRequest {
  skip?: number;
}

/**
 * One budgeted search batch (see `DocumentSearchService`). Read-only: the
 * worker's per-page corpus cache is version-keyed on the session mutation
 * counter, so repeated batches between mutations reuse extracted text.
 */
export interface SearchQueryWorkerRequest {
  kind: 'search.query';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  request: SearchScanRequest;
}

export interface PagesRenderWorkerRequest<C extends Coordinates = PageCoordinates> {
  kind: 'pages.render';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
  options?: PageRenderOptions<C>;
}

/**
 * One-shot file render — open the base document from a file path, render
 * one page by display index, close. No session is bound (the ingestion
 * `runAdHoc` pattern, like `document.probeSecurityFile`): this is the
 * derived-artifact warmer's producer, used when no live document session
 * exists yet. The payload reports the page's durable object number so the
 * caller can key the artifact it persists.
 */
export interface DocumentRenderPageFileWorkerRequest {
  kind: 'document.renderPageFile';
  effect: 'read';
  jobId: WorkerJobId;
  path: string;
  password: string | null;
  /** Display index (0-based) — ingest knows "first page", not object numbers. */
  pageIndex: number;
  options?: PageRenderOptions;
}

/**
 * Encode instruction for the `*.renderEncoded` request family. Cloud-server
 * surface (like the file-path ops): the server worker injects an image
 * encoder into its `WorkerHost`, so the raster is encoded where IT is
 * produced and only the compressed image crosses the engine boundary —
 * kilobytes over the host IPC pipe instead of a megabytes-scale rgba
 * copy. Engines without an injected encoder (browser/local workers, which
 * encode via canvas instead) reject these kinds with `NotImplemented`.
 * Policy stays caller-side: format and quality always arrive in the
 * request; the engine plane holds no image-policy defaults.
 */
export interface RenderEncode {
  format: PageNetworkRenderFormat;
  quality?: number;
}

/** An encoded render result. `width`/`height` are the source raster's output
 *  dimensions (they feed the advisory image-dimension headers). `bytes` must
 *  own its buffer — it rides the transfer manifest zero-copy, so a pooled
 *  view (e.g. a Node `Buffer` slab slice) would detach unrelated data. */
export interface EncodedImageWire {
  mimeType: string;
  width: number;
  height: number;
  bytes: Uint8Array;
}

export interface PagesRenderEncodedWorkerRequest<C extends Coordinates = PageCoordinates> {
  kind: 'pages.renderEncoded';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
  options?: PageRenderOptions<C>;
  encode: RenderEncode;
}

/** `document.renderPageFile` + in-worker encode — same one-shot transient
 *  session semantics; see that request's docs. */
export interface DocumentRenderPageFileEncodedWorkerRequest {
  kind: 'document.renderPageFileEncoded';
  effect: 'read';
  jobId: WorkerJobId;
  path: string;
  password: string | null;
  /** Display index (0-based) — ingest knows "first page", not object numbers. */
  pageIndex: number;
  options?: PageRenderOptions;
  encode: RenderEncode;
}

export interface AnnotationsRenderAppearancesEncodedWorkerRequest {
  kind: 'annotations.renderAppearancesEncoded';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
  /** The page's annotations except widgets, or its widgets (`page.forms`). */
  family: AnnotationFamily;
  options?: AnnotationAppearanceRenderOptions;
  encode: RenderEncode;
}

/** Encoded counterpart of `AnnotationAppearanceRaster`: same identity and
 *  placement metadata, image instead of raster. */
export interface EncodedAppearanceWire<C extends Coordinates = PageCoordinates> {
  ref: AnnotationRef;
  mode: AnnotationAppearanceMode;
  state: string | null;
  rect: C['box'];
  image: EncodedImageWire;
}

export interface AnnotationAppearancesEncodedResultWire<C extends Coordinates = PageCoordinates> {
  page: PageRef;
  appearances: EncodedAppearanceWire<C>[];
}

/** Register/rename a `/Names /Pages` entry — see `PageNameInput`. */
export interface PagesSetNameWorkerRequest extends WriteJobFields {
  kind: 'pages.setName';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  name: string;
  page: PageRef;
  replace?: string;
  artifactPath?: string;
}

/** Remove a `/Names /Pages` entry — see `PageRemoveNameInput`. */
export interface PagesRemoveNameWorkerRequest extends WriteJobFields {
  kind: 'pages.removeName';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  name: string;
  artifactPath?: string;
}

export interface PagesFlattenWorkerRequest extends WriteJobFields {
  kind: 'pages.flatten';
  effect: 'contentWrite';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  pages: PageRef[];
  usage: PageFlattenUsage;
  artifactPath?: string;
}

export interface RedactionApplyWorkerRequest extends WriteJobFields {
  kind: 'redaction.apply';
  effect: 'contentWrite';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  scope: RedactionApplyScope;
  artifactPath?: string;
}

/** Export the given pages as a standalone PDF (a read — the source
 *  session is untouched, so no layer artifact rides the result). */
export interface PagesExtractWorkerRequest {
  kind: 'pages.extract';
  effect: 'snapshot';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  pages: PageRef[];
  /** A flattened copy: what it paints, already checked against the caller's
   *  rights (`resolvePageExtract`). Absent for a plain copy. */
  flatten?: PageExtractFlatten;
}

/** List the document catalog's `/EmbeddedFiles` name tree (a read). */
export interface AttachmentsListWorkerRequest {
  kind: 'attachments.list';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
}

/**
 * Decode one document-level embedded file (a read — no revision bump, no
 * layer artifact). Two delivery modes, the `artifactPath?` pattern:
 * `path` absent → browser mode, decoded bytes ride the transfer list;
 * `path` present → server mode, the worker streams the decoded file to
 * that path (`EPDFAttachment_ExtractFile` + `FPDF_FILEWRITE`) so the
 * payload never crosses the thread boundary and HTTP can stream it from
 * disk with backpressure.
 */
export interface AttachmentsReadFileWorkerRequest {
  kind: 'attachments.readFile';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  ref: AttachmentRef;
  path?: string;
  /** Decompression-bomb cap forwarded to the runtime. Absent/0 = unlimited. */
  maxDecodedBytes?: number;
}

/** Decode the file embedded in a FileAttachment annotation's `/FS`.
 *  Same read semantics and delivery modes as `attachments.readFile`. */
export interface AnnotationsReadFileWorkerRequest {
  kind: 'annotations.readFile';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
  ref: AnnotationRef;
  path?: string;
  /** Decompression-bomb cap forwarded to the runtime. Absent/0 = unlimited. */
  maxDecodedBytes?: number;
}

/**
 * `/PieceInfo` private application data (ISO 32000 §14.5). One job family
 * serves both levels: `pageObjectNumber` present → the page's `/PieceInfo`,
 * absent → the document catalog's — mirroring the native API symmetry.
 * `update`/`clear` are mutations (a layer session persists an artifact);
 * `read`/`applications` are plain reads.
 */
export interface MeasureViewportsWorkerRequest {
  kind: 'measure.viewports';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
}
export interface MeasureSetScaleWorkerRequest extends WriteJobFields {
  kind: 'measure.setScale';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page: PageRef;
  measure: PdfMeasure | null;
  artifactPath?: string;
}

export interface PieceInfoReadWorkerRequest {
  kind: 'pieceInfo.read';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page?: PageRef;
  application: string;
}

export interface PieceInfoUpdateWorkerRequest extends WriteJobFields {
  kind: 'pieceInfo.update';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page?: PageRef;
  application: string;
  patch: PieceInfoPatch;
  artifactPath?: string;
}

export interface PieceInfoApplicationsWorkerRequest {
  kind: 'pieceInfo.applications';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page?: PageRef;
}

export interface PieceInfoDeleteWorkerRequest extends WriteJobFields {
  kind: 'pieceInfo.delete';
  effect: 'write';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  page?: PageRef;
  application: string;
  artifactPath?: string;
}

export interface DocumentSaveBufferWorkerRequest {
  kind: 'document.saveBuffer';
  effect: 'snapshot';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  mode: PdfSaveMode;
}

export interface DocumentSaveFileWorkerRequest {
  kind: 'document.saveFile';
  effect: 'snapshot';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  mode: PdfSaveMode;
  path: string;
}

/** Export just the layer artifact (the overlay diff) to a transferable buffer.
 *  Layer sessions only; the host rejects a base-only session. */
export interface DocumentSaveLayerBufferWorkerRequest {
  kind: 'document.saveLayerBuffer';
  effect: 'snapshot';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
}

export interface DocumentSecurityProbeInfo {
  encryptionState: 'unknown' | 'none' | 'encrypted' | 'unsupported';
  encryptionRequiresPassword: boolean | null;
  securityHandlerRevision: number | null;
  pdfPermissionsBits: number | null;
  pdfPermissionsAllAllowed: boolean | null;
  pdfOpenedAs: 'none' | 'user' | 'owner' | null;
  securityProbedAt: number | null;
}

export interface DocumentProbeSecurityFileWorkerRequest {
  kind: 'document.probeSecurityFile';
  effect: 'read';
  jobId: WorkerJobId;
  path: string;
  password: string | null;
}

export interface DocumentCheckPasswordPermissionsWorkerRequest {
  kind: 'document.checkPasswordPermissions';
  effect: 'open';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  password: string;
  mode?: 'any' | 'owner';
}

/**
 * Register a runtime font on the host's PDFium thread. Carries the font bytes
 * as a transferable `ArrayBuffer` (declared in the producer's transfer
 * manifest, like `open.fatMem`). Runtime-global: not tied to any docId. The
 * host keeps the volatile native `FontId` keyed by `fontKey`; the wire only
 * ever references the stable `fontKey`.
 */
export interface FontsRegisterWorkerRequest {
  kind: 'fonts.register';
  effect: 'runtimeWrite';
  jobId: WorkerJobId;
  fontKey: string;
  /** `""` → infer the base font name from the file. */
  familyName: string;
  /** `0` → infer the weight from the file. */
  weight: number;
  /** `-1` → infer / `0` non-italic / `1` italic. */
  italic: number;
  data: ArrayBuffer;
  /** One of the fallback fonts the engine adds on its own; absent for the app's. */
  builtIn?: boolean;
}

export interface FontsAddFallbackWorkerRequest {
  kind: 'fonts.addFallback';
  effect: 'runtimeWrite';
  jobId: WorkerJobId;
  fontKey: string;
  /** Tried after every font of a lower tier (`FALLBACK_TIERS`). */
  tier: FallbackTier;
}

export interface FontsClearFallbacksWorkerRequest {
  kind: 'fonts.clearFallbacks';
  effect: 'runtimeWrite';
  jobId: WorkerJobId;
}

/**
 * Hand the session `count` more object numbers: the layer's last object
 * number moves up by `count`, and the numbers passed become the session's to
 * name objects with. Only a session that hands numbers out itself
 * (`objectNumbers: 'session'`) takes it. Refused with `LayerFull` past
 * `OBJECT_NUMBER_ISSUE_LIMIT`.
 */
export interface ObjectNumbersReserveWorkerRequest {
  kind: 'objectNumbers.reserve';
  effect: 'session';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  count: number;
}

export interface FontsClearWorkerRequest {
  kind: 'fonts.clear';
  effect: 'runtimeWrite';
  jobId: WorkerJobId;
}

/**
 * The engine's fonts as a document's font list names them, and its fallbacks
 * in the order they're tried: what the server's fonts' fingerprint is made of.
 */
export interface FontsListWorkerRequest {
  kind: 'fonts.list';
  effect: 'read';
  jobId: WorkerJobId;
}

/**
 * A served engine font's bytes, by the SHA-256 of its program: the server's
 * one URL for it, whatever the document. `NotFound` for a font not served.
 */
export interface FontsProgramWorkerRequest {
  kind: 'fonts.program';
  effect: 'read';
  jobId: WorkerJobId;
  sha256: string;
}

/** The application asserts a licence permitting editing with a font. */
export interface FontsAuthorizeEditingWorkerRequest {
  kind: 'fonts.authorizeEditing';
  effect: 'runtimeWrite';
  jobId: WorkerJobId;
  fontKey: string;
}

/**
 * Per-document font and text-layout settings (session state on the host's
 * document, never written to the file). Every member is optional: only the
 * ones given change.
 */
export interface DocumentSetFontSettingsWorkerRequest {
  kind: 'document.setFontSettings';
  effect: 'session';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  embeddingPolicy?: 'default' | 'subset' | 'full';
  typographicFeatures?: boolean;
}

/** The facts a document's font list is made from (a read). */
export interface DocumentFontsListWorkerRequest {
  kind: 'document.fonts.list';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
}

/**
 * The fonts a write would draw each run in: the write's own resolution, run
 * without writing (a read).
 */
export interface DocumentFontsResolveWorkerRequest {
  kind: 'document.fonts.resolve';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  /** The box being edited; absent for a new one. */
  annotation?: AnnotationRef;
  runs: FontResolveRun[];
}

/**
 * A program the document's fonts name, by its display hash: its coverage and
 * metrics (`'info'`) or the bytes a browser loads (`'data'`). The engine's own
 * built-in programs (the standard faces, the last resort) never get here (a
 * read).
 */
export interface DocumentFontsProgramWorkerRequest {
  kind: 'document.fonts.program';
  effect: 'read';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  displaySha256: string;
  part: 'info' | 'data';
}

export interface CloseWorkerRequest {
  kind: 'close';
  effect: 'close';
  jobId: WorkerJobId;
  docId: string;
}

/**
 * Close exactly one layer session, leaving the base document, sibling
 * layer sessions, and the caller's doc↔worker binding intact. Idempotent:
 * closing an absent session is a no-op ack.
 *
 * This is the reload seam for layer-session freshness (the server closes
 * a stale layer session and re-opens it from the current durable
 * artifact) — `close` is the whole-document teardown, this is the
 * layer-scoped sibling.
 */
export interface LayerCloseWorkerRequest {
  kind: 'layer.close';
  effect: 'close';
  jobId: WorkerJobId;
  docId: string;
  layerName: string;
}

export interface AbortWorkerRequest {
  kind: 'abort';
  jobId: WorkerJobId;
}

/**
 * What a view shows of a document (`DocumentHandle.setWorkingSet`): the order
 * its parsed pages close in. The worker takes it on arrival, even while a
 * render runs, and never answers: `jobId` only names the message.
 */
export interface PagesWorkingSetWorkerRequest {
  kind: 'pages.workingSet';
  jobId: WorkerJobId;
  docId: string;
  layerName?: string;
  view: string;
  pages: WorkingSetPage[];
}

export interface ShutdownWorkerRequest {
  kind: 'shutdown';
  jobId: WorkerJobId;
}

/**
 * What a write's payload says beside its result: the layer it saved (a
 * session that persists its layer, the server's), and whether the write
 * changed the fonts that can be named in the document (a session that tracks
 * them: on the server from its first write, locally once they were listed).
 */
export interface WritePayloadFacts {
  artifact?: LayerArtifactWorkerPayload;
  artifactFile?: LayerArtifactFileWorkerPayload;
  fontsChanged?: true;
  /** The write's records, on a session that keeps its sync; absent when it wrote none. */
  sync?: SyncWriteFacts;
}

export interface LayerArtifactWorkerPayload {
  bytes: ArrayBuffer;
  size: number;
  /** The layer's last object number as saved: every object it has is at or below it. */
  lastObjectNumber: number;
}

/**
 * Result of an attachment file read (`attachments.readFile` /
 * `annotations.readFile`): the decoded file's metadata plus exactly one
 * delivery mode, mirroring the request's `path?` — `bytes` on the
 * transfer list (browser), or the `path` the worker wrote (server).
 */
export interface AttachmentFileWorkerPayload {
  name: string;
  mimeType?: string;
  size: number;
  bytes?: ArrayBuffer;
  path?: string;
}

export interface LayerArtifactFileWorkerPayload {
  path: string;
  /** The layer's last object number as saved: every object it has is at or below it. */
  lastObjectNumber: number;
}

/**
 * Every request a worker takes. `C` is where a request's places are: page
 * space as callers send them, the file's coordinates once the worker has
 * converted them for its handlers.
 */
export type WorkerRequest<C extends Coordinates = PageCoordinates> =
  | OpenWorkerRequest
  | MetadataReadWorkerRequest
  | MetadataUpdateWorkerRequest
  | MetadataReadCustomWorkerRequest
  | MetadataUpdateCustomWorkerRequest
  | ActionsReadWorkerRequest
  | OutlineReadWorkerRequest
  | AnnotationsListWorkerRequest
  | AnnotationsRenderAppearancesWorkerRequest
  | AnnotationsRenderAppearancesEncodedWorkerRequest
  | AnnotationsCreateWorkerRequest<C>
  | AnnotationsUpdateWorkerRequest<C>
  | AnnotationsDeleteWorkerRequest
  | AnnotationsReorderWorkerRequest
  | DocumentApplyWorkerRequest
  | DocumentApplyChangesWorkerRequest
  | FormsListWorkerRequest
  | FormsSetValueWorkerRequest
  | FormsResetWorkerRequest
  | FormsExportWorkerRequest
  | FormsImportWorkerRequest
  | FormsImportValuesWorkerRequest
  | FormsRepairWorkerRequest
  | FormsCreateFieldWorkerRequest<C>
  | FormsUpdateFieldWorkerRequest
  | FormsSetSignatureAppearanceWorkerRequest
  | FormsDeleteFieldWorkerRequest
  | FormsAddWidgetWorkerRequest<C>
  | FormsDetachWidgetWorkerRequest
  | FormsDeleteWidgetWorkerRequest
  | FormsReorderWidgetsWorkerRequest
  | FormsReorderCalculationsWorkerRequest
  | FormsUpdateWidgetWorkerRequest<C>
  | PagesListWorkerRequest
  | AnnotationsFlattenWorkerRequest
  | AnnotationsExportAppearanceWorkerRequest
  | PagesSetNameWorkerRequest
  | PagesRemoveNameWorkerRequest
  | PagesFlattenWorkerRequest
  | RedactionApplyWorkerRequest
  | PagesExtractWorkerRequest
  | AttachmentsListWorkerRequest
  | AttachmentsReadFileWorkerRequest
  | AnnotationsReadFileWorkerRequest
  | AnnotationsReadAppearanceWorkerRequest
  | AnnotationsExportWorkerRequest
  | AnnotationsImportWorkerRequest
  | SyncApplyWorkerRequest
  | {
      kind: 'sync.restore';
      effect: 'open';
      jobId: WorkerJobId;
      docId: string;
      checkpoint: SyncCheckpoint | null;
    }
  | SyncPendingWorkerRequest
  | SyncAnswerWorkerRequest
  | SyncSnapshotWorkerRequest
  | SyncKeyOfWorkerRequest
  | SyncRefOfWorkerRequest
  | MeasureViewportsWorkerRequest
  | MeasureSetScaleWorkerRequest
  | PieceInfoReadWorkerRequest
  | PieceInfoUpdateWorkerRequest
  | PieceInfoApplicationsWorkerRequest
  | PieceInfoDeleteWorkerRequest
  | PagesTextWorkerRequest
  | PagesGeometryWorkerRequest
  | PagesRenderWorkerRequest<C>
  | PagesRenderEncodedWorkerRequest<C>
  | SearchQueryWorkerRequest
  | DocumentSaveBufferWorkerRequest
  | DocumentSaveFileWorkerRequest
  | DocumentSaveLayerBufferWorkerRequest
  | DocumentProbeSecurityFileWorkerRequest
  | DocumentRenderPageFileWorkerRequest
  | DocumentRenderPageFileEncodedWorkerRequest
  | DocumentCheckPasswordPermissionsWorkerRequest
  | SignaturesListWorkerRequest
  | SignaturesContentsWorkerRequest
  | SignaturesDigestWorkerRequest
  | SignaturesRevisionBytesWorkerRequest
  | DocumentVersionWorkerRequest
  | SignaturesPrepareWorkerRequest
  | SignaturesCompleteWorkerRequest
  | SignaturesCancelWorkerRequest
  | SignaturesValidationInfoWorkerRequest
  | SignaturesAddValidationInfoWorkerRequest
  | SignaturesAnalyzeWorkerRequest
  | SignaturesFinalizeCandidateWorkerRequest
  | FontsRegisterWorkerRequest
  | FontsAddFallbackWorkerRequest
  | FontsClearFallbacksWorkerRequest
  | FontsClearWorkerRequest
  | FontsAuthorizeEditingWorkerRequest
  | FontsListWorkerRequest
  | FontsProgramWorkerRequest
  | ObjectNumbersReserveWorkerRequest
  | DocumentSetFontSettingsWorkerRequest
  | DocumentFontsListWorkerRequest
  | DocumentFontsResolveWorkerRequest
  | DocumentFontsProgramWorkerRequest
  | CloseWorkerRequest
  | LayerCloseWorkerRequest
  | WorkerControlMessage;

/** The messages that aren't jobs: the worker takes them on arrival and runs nothing for them. */
export type WorkerControlMessage =
  | AbortWorkerRequest
  | PagesWorkingSetWorkerRequest
  | ShutdownWorkerRequest;

/**
 * A request the worker runs as a job. Every one states its
 * {@link RequestEffect}: a request type without one fails `StatesItsEffect`,
 * so it doesn't compile.
 */
export type WorkerJobRequest<C extends Coordinates = PageCoordinates> = StatesItsEffect<
  Exclude<WorkerRequest<C>, WorkerControlMessage>
>;

type StatesItsEffect<T extends { effect: RequestEffect }> = T;

/**
 * What a job returns. `C` is the space its positions are in: the handlers
 * work in PDF space, and the worker converts every result to page space
 * before it leaves (`resultInPageSpace`).
 */
export type WorkerResultPayload<C extends Coordinates = PageCoordinates> =
  | {
      tag: 'open';
      docId: string;
      recoveryBase?: SyncBase;
      hasPending?: boolean;
      security: DocumentSecurityProbeInfo;
      /** What the document's signatures forbid; `null` when unsigned or not probed (a locked open). */
      protection?: DocumentProtection | null;
      /** A locked open whose password was given and wrong. */
      passwordRejected?: boolean;
      /** The numbers `reserveObjectNumbers` asked for; absent for a locked open. */
      objectNumbers?: ObjectNumberRange;
      /** The layer's last object number as it opened; absent for a locked open. */
      lastObjectNumber?: number;
    }
  | { tag: 'objectNumbers.reserve'; range: ObjectNumberRange }
  | { tag: 'signatures.list'; snapshot: SignatureSnapshot }
  | { tag: 'signatures.contents'; bytes: ArrayBuffer }
  | { tag: 'signatures.digest'; digest: ArrayBuffer }
  | { tag: 'signatures.revisionBytes'; bytes: ArrayBuffer; size: number }
  | { tag: 'document.version'; version: BaseVersionInfo }
  | {
      tag: 'signatures.prepare';
      result: SignaturePrepared;
      /**
       * The object number of the field the signing goes in, on the candidate:
       * the one asked for, or the one the engine made for a document
       * timestamp prepared with no field.
       */
      fieldObjectNumber: number;
    }
  | ({
      tag: 'signatures.complete';
      result: SignatureCompleteResult;
    } & WritePayloadFacts)
  | { tag: 'signatures.cancel'; result: SignatureCancelResult }
  | {
      tag: 'signatures.validationInfo';
      certificates: ArrayBuffer[];
      ocspResponses: ArrayBuffer[];
      crls: ArrayBuffer[];
    }
  | { tag: 'signatures.addValidationInfo'; result: ValidationInfoAddResult }
  | { tag: 'signatures.analyze'; analysis: ChangeAnalysis }
  | {
      tag: 'signatures.finalizeCandidate';
      /**
       * The installed signature as the sealed file reports it, in page space:
       * the finalizer measures it while its own session is open.
       */
      signature: Signature;
      /** The sealed file's last object number: every object it has is at or below it. */
      lastObjectNumber: number;
      /** What the sealed file's signatures forbid from now on. */
      protection: DocumentProtection;
      /** The version the sealed file is (hash and length of the whole file). */
      version: BaseVersionInfo;
    }
  | { tag: 'metadata.read'; metadata: DocumentMetadata }
  | { tag: 'actions.read'; snapshot: DocumentActionsSnapshot<C['destination']> }
  | { tag: 'outline.read'; outline: DocumentOutline<C['destination']> }
  | ({
      tag: 'metadata.update';
      result: MetadataUpdateResult;
    } & WritePayloadFacts)
  | { tag: 'metadata.readCustom'; custom: CustomMetadata }
  | ({
      tag: 'metadata.updateCustom';
      result: CustomMetadataUpdateResult;
    } & WritePayloadFacts)
  | { tag: 'annotations.list'; list: AnnotationList<C> }
  | { tag: 'annotations.renderAppearances'; page: PageRef; result: AnnotationAppearancesResult<C> }
  | {
      tag: 'annotations.renderAppearancesEncoded';
      page: PageRef;
      result: AnnotationAppearancesEncodedResultWire<C>;
    }
  | ({
      tag: 'annotations.create';
      result: AnnotationCreateResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'annotations.update';
      result: AnnotationUpdateResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'annotations.delete';
      result: AnnotationDeleteResult;
    } & WritePayloadFacts)
  | ({
      tag: 'annotations.flatten';
      result: AnnotationFlattenResult;
      /** False when nothing was applied: no artifact, event, or version bump. */
      wrote: boolean;
    } & WritePayloadFacts)
  | { tag: 'annotations.exportAppearance'; bytes: ArrayBuffer; size: number }
  | { tag: 'annotations.readAppearance'; bytes: ArrayBuffer; size: number }
  /** A bundle is page space on both sides: the exporter measures what leaves. */
  | { tag: 'annotations.export'; bundle: WireAnnotationBundle }
  | ({
      tag: 'annotations.import';
      result: AnnotationImportResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'annotations.reorder';
      result: AnnotationReorderResult;
    } & WritePayloadFacts)
  | ({
      tag: 'sync.apply';
      result: SyncApplyResult;
      /** What each write did, in order, as the change items of the same writes say. */
      written: SyncWrittenItem<C>[];
    } & WritePayloadFacts)
  | { tag: 'sync.restore'; hasPending: boolean }
  | { tag: 'sync.pending'; submissions: SyncSubmission[] }
  | ({
      tag: 'sync.answer';
      hasPending: boolean;
      status: 'settled' | 'ignored';
      written: SyncWrittenItem<C>[];
    } & WritePayloadFacts)
  | {
      tag: 'sync.snapshot';
      /** The file the records belong to. */
      base: SyncBase;
      records: SyncRecord[];
      resources: Record<ResourceId, ArrayBuffer>;
    }
  | { tag: 'sync.keyOf'; key: SyncKey | null }
  | { tag: 'sync.refOf'; ref: AnnotationRef | null }
  | ({
      tag: 'document.applyChanges';
      /** One per change, in order. */
      outcomes: ServerChangeOutcome[];
      /** The artifact, when at least one change applied. */
    } & WritePayloadFacts)
  | ({
      tag: 'document.apply';
      result: ChangeResult;
      /**
       * True when this answers an `opId` that already had one: nothing ran
       * again, so nothing is published again.
       */
      replayed: boolean;
    } & WritePayloadFacts)
  | { tag: 'forms.list'; snapshot: FormSnapshot<C> }
  | ({
      tag: 'forms.setValue';
      result: FormSetValueResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'forms.reset';
      result: FormResetResult<C>;
    } & WritePayloadFacts)
  | { tag: 'forms.export'; bundle: WireFormBundle }
  | ({
      tag: 'forms.import';
      result: FormImportResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'forms.importValues';
      result: FormValuesImportResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'forms.repair';
      result: FormRepairResult;
    } & WritePayloadFacts)
  | ({
      tag: 'forms.createField';
      result: FormFieldCreateResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'forms.updateField';
      result: FormFieldUpdateResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'forms.setSignatureAppearance';
      result: FormFieldUpdateResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'forms.deleteField';
      result: FormFieldDeleteResult;
    } & WritePayloadFacts)
  | ({
      tag: 'forms.addWidget';
      result: FormWidgetLinkResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'forms.detachWidget';
      result: FormWidgetLinkResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'forms.reorderWidgets';
      result: FormWidgetsReorderResult;
    } & WritePayloadFacts)
  | ({
      tag: 'forms.reorderCalculations';
      result: FormCalculationsReorderResult;
    } & WritePayloadFacts)
  | ({
      tag: 'forms.updateWidget';
      result: FormWidgetUpdateResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'forms.deleteWidget';
      result: FormWidgetDeleteResult<C>;
    } & WritePayloadFacts)
  | { tag: 'pages.list'; snapshot: PageListSnapshot<C> }
  | ({
      tag: 'pages.setName';
      result: PageNameResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'pages.removeName';
      result: PageNameResult<C>;
    } & WritePayloadFacts)
  | ({
      tag: 'pages.flatten';
      result: PageFlattenResult;
      /** False when nothing was applied: no artifact, event, or version bump. */
      wrote: boolean;
    } & WritePayloadFacts)
  | ({
      tag: 'redaction.apply';
      result: RedactionApplyResult;
      /** False when nothing was applied: no artifact, event, or version bump. */
      wrote: boolean;
    } & WritePayloadFacts)
  | { tag: 'pages.extract'; bytes: ArrayBuffer; size: number }
  | { tag: 'attachments.list'; attachments: Attachment[] }
  | { tag: 'attachments.readFile'; content: AttachmentFileWorkerPayload }
  | { tag: 'annotations.readFile'; content: AttachmentFileWorkerPayload }
  | { tag: 'measure.viewports'; page: PageRef; viewports: PageMeasurementViewport<C>[] }
  | ({
      tag: 'measure.setScale';
      result: PageScaleResult<C>;
    } & WritePayloadFacts)
  | { tag: 'pieceInfo.read'; snapshot: PieceInfoSnapshot | null }
  | ({
      tag: 'pieceInfo.update';
      result: PieceInfoUpdateResult;
    } & WritePayloadFacts)
  | { tag: 'pieceInfo.applications'; applications: string[] }
  | ({
      tag: 'pieceInfo.delete';
      result: PieceInfoDeleteResult;
    } & WritePayloadFacts)
  | { tag: 'pages.text'; snapshot: PageTextSnapshot }
  | { tag: 'pages.geometry'; page: PageRef; snapshot: PageGeometrySnapshot<C> }
  | {
      tag: 'pages.render';
      page: PageRef;
      /** The area of the page the pixels show. */
      area: C['box'];
      raster: PageRaster;
    }
  | { tag: 'pages.renderEncoded'; image: EncodedImageWire }
  | { tag: 'search.query'; slice: SearchSlice<C> }
  | { tag: 'document.saveBuffer'; bytes: ArrayBuffer; size: number }
  | { tag: 'document.saveLayerBuffer'; bytes: ArrayBuffer; size: number }
  | { tag: 'document.saveFile'; path: string }
  | { tag: 'document.probeSecurityFile'; security: DocumentSecurityProbeInfo }
  | {
      tag: 'document.renderPageFile';
      /** Durable page identity of the rendered index — the artifact key's page. */
      page: PageRef;
      pageCount: number;
      raster: PageRaster;
    }
  | {
      tag: 'document.renderPageFileEncoded';
      /** Durable page identity of the rendered index — the artifact key's page. */
      page: PageRef;
      pageCount: number;
      image: EncodedImageWire;
    }
  | {
      tag: 'document.checkPasswordPermissions';
      recoveryBase?: SyncBase;
      hasPending?: boolean;
      security: DocumentSecurityProbeInfo;
      protection?: DocumentProtection | null;
    }
  | { tag: 'fonts.register'; fontKey: string; identity: FontIdentityInfo }
  | { tag: 'fonts.addFallback' }
  | { tag: 'fonts.clearFallbacks' }
  | { tag: 'fonts.clear' }
  | { tag: 'fonts.authorizeEditing'; identity: FontIdentityInfo }
  | { tag: 'fonts.list'; engineFonts: EngineFontFacts[]; fallbacks: string[] }
  | { tag: 'fonts.program'; bytes: ArrayBuffer }
  | { tag: 'document.setFontSettings' }
  | { tag: 'document.fonts.list'; facts: FontListFacts }
  | {
      tag: 'document.fonts.resolve';
      runs: ResolvedRunFacts[];
      missingCharacters: string[];
      facts: FontListFacts;
    }
  | {
      tag: 'document.fonts.program';
      covers: CodePointRange[];
      ascent: number;
      descent: number;
      /** The bytes, for `part: 'data'`; on the transfer list. */
      bytes: ArrayBuffer | null;
    }
  | { tag: 'close' }
  | { tag: 'shutdown' };

export type WorkerResponse =
  | {
      kind: 'resolve';
      jobId: WorkerJobId;
      result: WorkerResultPayload;
      /** Null ends recovery when the opening base changes. */
      checkpoint?: SyncCheckpointChanges | null;
    }
  | { kind: 'reject'; jobId: WorkerJobId; error: SerializedEngineError };

export type WorkerLifecycleMessage = { kind: 'ready' } | { kind: 'init-error'; error: string };
