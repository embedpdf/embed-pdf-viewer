/**
 * Zod-free shared domain surface.
 *
 * This entry is the overlap between runtime implementations and wire schemas:
 * stable DTO types, identity helpers, revision helpers, mutation result types,
 * and the shared engine error taxonomy. It deliberately excludes engine
 * handles, AbortablePromise, worker protocol, wire schemas, and conformance.
 */

export type {
  OpenInput,
  OpenInputBytes,
  OpenInputLayerBytes,
  OpenInputLayerSource,
  OpenInputById,
  OpenInputToken,
  OpenInputGrant,
  OpenInputLayerFile,
  OpenInputLayerFileSource,
  OpenOptions,
  TokenSource,
} from './dto/OpenInput';
export type {
  GrantOpenRequest,
  VisitorAnswers,
  VisitorIdentityField,
  VisitorIdentityRequest,
} from './dto/GrantVisitor';
export { grantOpenRequestOf, visitorIdentityRequestOf } from './dto/GrantVisitor';
export type { DocumentMetadata, DocumentMetadataTrapped } from './dto/DocumentMetadata';
export type {
  DocumentOutline,
  OutlineItem,
  OutlineItemDraft,
  OutlineItemPatch,
} from './dto/DocumentOutline';
export { OUTLINE_READ_LIMITS } from './dto/DocumentOutline';
export { outlineItemAfter, outlineItemOfDraft, outlineItemWithChildren } from './outline/predict';
export type { MetadataPatch } from './dto/MetadataPatch';
export type { CustomMetadata } from './dto/CustomMetadata';
export type { CustomMetadataPatch } from './dto/CustomMetadataPatch';
export type { PageListSnapshot } from './dto/PageListSnapshot';
export type { PageLabelSection, PageLabelStyle } from './dto/PageLabelSection';
export type { NamedPageEntry, NamedPageTarget } from './dto/NamedPage';
export type { PageLayout, PageBoxes, PageTabOrder } from './dto/PageLayout';
export {
  compareStructurePositions,
  tabOrderOf,
  type TabOrderItem,
  type TabOrderPage,
} from './pages/tabOrder';
export {
  pagesAfter,
  pagesAfterRestore,
  pagesRelabelled,
  reorderBackOf,
  restoredPagesOf,
  rotateBackOf,
  scaleBackOf,
  type PageList,
  type PredictablePageOp,
  type RestoredPage,
} from './pages/predict';
export {
  labelAt,
  sameSections,
  sectionsAfterDelete,
  sectionsAfterInsert,
  sectionsAfterMove,
} from './pages/labels';
export type {
  PdfActionType,
  PdfActionNode,
  PdfActionTargetRef,
  PdfActionWarning,
  PdfActionTree,
  PdfFieldActions,
  PdfPageActions,
  PdfAnnotationActions,
  NamedJavaScriptAction,
  DocumentActionsSnapshot,
  ActionReadBudget,
  SubmitFormFlags,
  SubmitFormPayload,
  PdfActionWrite,
  FieldScriptWrite,
  FieldScriptEvent,
  FieldActionsPatch,
  WidgetActionEvent,
  WidgetActionsPatch,
} from './dto/PdfAction';
export {
  actionReadOf,
  actionWriteOf,
  decodeSubmitFormFlags,
  encodeSubmitFormFlags,
  fieldScriptOf,
  isFieldScript,
  needsScriptRight,
  widgetActionsAfter,
  widgetActionsOf,
  writesScripts,
  WIDGET_ACTION_EVENTS,
} from './dto/PdfAction';

// Canonical PDF-document geometry vocabulary (y-up, edges, browser-free).
export type {
  PdfPoint,
  PdfRect,
  PdfSize,
  PdfQuad,
  PdfQuadPoints,
  PdfRotation,
  PdfOriginSize,
  PdfPointTurn,
  WrittenPageBoxes,
  LinePoints,
  InkStroke,
  InkList,
  CalloutLine,
} from './geometry';
export {
  normalizePdfRect,
  pdfRectWidth,
  pdfRectHeight,
  pdfRectSize,
  pdfRectToOriginSize,
  pdfRectFromOriginSize,
  pdfQuadBounds,
  normalizePdfQuad,
  pdfRectTurnedBounds,
  pdfQuarterTurnBox,
  quarterTurnOf,
  pdfRectIntersection,
  isSamePdfRect,
  pdfPointsBounds,
  pdfPointTurned,
  pdfPointUnturned,
  pdfTurnOfDrawn,
  pdfTurnOfUpright,
  renderSize,
  PRINT_PAPER,
  printScale,
  pageTransform,
  renderAreaTransform,
  renderMatrix,
  renderTargetArea,
  renderTransform,
  DEFAULT_MEDIA_BOX,
  pageBoxesOf,
  pageRotationOf,
} from './geometry';
export type { PageTextSnapshot } from './dto/PageTextSnapshot';
export type {
  PageGeometryGlyph,
  PageGeometryRun,
  PageGeometrySnapshot,
  RotatedGeometryGlyph,
  RotatedGeometryRun,
  UprightGeometryRun,
} from './dto/PageGeometrySnapshot';
export { glyphLooseBounds, glyphLooseQuad, isRotatedGeometryRun } from './dto/PageGeometrySnapshot';
export type {
  PageImageHandle,
  PageImageBlobSource,
  ImageSource,
  PageImageOptions,
  PageImageObjectUrl,
  PageImageResult,
  PageImageSource,
  PageNetworkRenderFormat,
  PageRaster,
  PageLayerRights,
  PagePictureRights,
  PrintDpi,
  PageRenderBackground,
  PageRenderEncodedFormat,
  PageRenderFormat,
  PageRenderImage,
  PageRenderLayers,
  PageRenderOptions,
  PageRenderRaster,
  PageRenderQuery,
  PageRenderTarget,
  PageRenderViewport,
  PageScreenViewport,
} from './dto/PageRender';
export {
  checkImageQuality,
  checkRenderUsage,
  createPageImageHandle,
  PAGE_THUMBNAIL_SIZE,
  printDpiOf,
  imageSourceOfBytes,
  resolvePageLayers,
} from './dto/PageRender';
export type {
  PageExtractFlatten,
  PageExtractInput,
  PageExtractOptions,
  PageExtractRights,
} from './dto/PageExtract';
export { resolvePageExtract } from './dto/PageExtract';
export {
  ANNOTATION_APPEARANCE_MODES,
  appearanceModesOf,
  shownAppearances,
} from './dto/AnnotationRender';
export type {
  AnnotationAppearanceMode,
  AnnotationAppearanceRenderOptions,
  AnnotationAppearanceImageOptions,
  AnnotationAppearancesQuery,
  WidgetAppearancesQuery,
  AnnotationAppearanceRaster,
  AnnotationAppearancesResult,
  AnnotationAppearanceImage,
  AnnotationAppearanceImagesResult,
  AnnotationAppearanceBatchEntry,
  AnnotationAppearanceBatch,
} from './dto/AnnotationRender';
export type { CachePins } from './dto/CachePins';
export { DEFAULT_PDF_SAVE_MODE } from './dto/PdfSaveMode';
export type { DownloadOptions, PdfSaveMode } from './dto/PdfSaveMode';
export type {
  FontEmbeddingPermission,
  FontHandle,
  FontIdentityInfo,
  FontKey,
  FontSpec,
} from './dto/FontSpec';
export type {
  CodePointRange,
  Font,
  FontFormat,
  FontList,
  FontProgram,
  FontProgramInfo,
  FontResolution,
  FontResolveRequest,
  FontResolveRun,
  FontRestriction,
  FontSource,
  ResolvedFontRun,
} from './dto/DocumentFonts';
export type {
  RichTextAlign,
  RichTextBody,
  RichTextDecoration,
  RichTextDirection,
  RichTextDocument,
  RichTextDocumentInput,
  RichTextMargins,
  RichTextParagraph,
  RichTextParagraphProps,
  RichTextRun,
  RichTextRunStyle,
  RichTextScript,
} from './dto/RichText';
export {
  DEFAULT_RICH_TEXT_BODY,
  richTextPlainText,
  richTextParagraphsFromPlainText,
} from './dto/RichText';

export { EngineError, serializeError, deserializeError } from './errors/EngineError';
export type { SerializedEngineError, EngineErrorOptions } from './errors/EngineError';
export { EngineErrorCode, isEngineErrorCode } from './errors/EngineErrorCode';

export { isValidPageObjectNumber } from './identity/PageObjectNumber';
export type { PageObjectNumber } from './identity/PageObjectNumber';
export type { PageRef } from './identity/PageRef';
export { toPageRef, pageRefsEqual, encodePageKey, decodePageKey } from './identity/PageRef';
export type { OutlineItemRef } from './identity/OutlineItemRef';
export { toOutlineItemRef, outlineItemRefsEqual } from './identity/OutlineItemRef';
export { generateUuid, generateUuidV7 } from './identity/uuid';
export type { AnnotationRef } from './identity/AnnotationRef';
export {
  OBJECT_NUMBER_CEILING,
  OBJECT_NUMBER_ISSUE_LIMIT,
  formatObjectNumberRanges,
  objectNumbersIn,
  parseObjectNumberRanges,
} from './identity/ObjectNumbers';
export type {
  EditSessionAccess,
  EditSessionStatus,
  ObjectNumberPool,
  ObjectNumberRange,
  ObjectNumbersLost,
} from './identity/ObjectNumbers';
export { encodeAnnotKey, decodeAnnotKey } from './identity/AnnotationRef';

export { colorOf, rgbOf, sameColor } from './annotation/color';
export type {
  Color,
  LineEnding,
  LineEndings,
  AnnotationFlags,
  AnnotationReplyType,
  AnnotationBorderStyle,
  DrawnBorderStyle,
  WidgetBorderStyle,
  WidgetCheckStyle,
  WidgetLayout,
  StandardFont,
  FontName,
  TextAlignment,
  VerticalAlignment,
  FreeTextIntent,
  CaretIntent,
  StrikeoutIntent,
  InkIntent,
  BlendMode,
} from './annotation/primitives';
export { STANDARD_FONTS } from './annotation/primitives';
export { NO_ANNOTATION_FLAGS } from './annotation/primitives';
export { ANNOTATION_FIELD_NAMES, ANNOTATION_RESOURCE_ROLES } from './annotation/field-names';
export { ANNOTATION_FIELD_SPACES } from './annotation/field-spaces';
export type { MeasuredFieldSpace } from './annotation/field-spaces';
export type { FieldSpace } from './annotation/declaration';

export type { AnnotationBase } from './annotation/base';
export type { AnnotationDraftBase } from './annotation/draft-base';
export type { AnnotationPatchBase } from './annotation/patch-base';
export {
  ANNOTATION_SUBTYPES,
  PdfAnnotationSubtypeCode,
  PDF_CODE_TO_SUBTYPE,
  PDF_SUBTYPE_TO_CODE,
  subtypeFromCode,
} from './annotation/subtype';
export type { AnnotationSubtype } from './annotation/subtype';
export { familyOfSubtype } from './annotation/family';
export type { AnnotationFamily } from './annotation/family';
export { canChangeKind, fieldTheKindCannotHold, siblingKindsOf } from './annotation/siblings';

// Binary payloads — zod-free.
export type {
  BinarySource,
  BinaryPayload,
  WireResource,
  WireResourceMap,
} from './resource/BinarySource';
export { resolveBinarySource } from './resource/BinarySource';
export type { DateInput, IsoDateTime } from './dto/IsoDateTime';
export { compareIsoDateTime } from './dto/IsoDateTime';
export type { BinaryMetadata, BinaryMimeType } from './resource/binaryMetadata';
export { sniffBinaryMetadata } from './resource/binaryMetadata';
export type {
  AnnotationResources,
  AnnotationResourceRole,
  ResourceBytes,
  WireAnnotationResources,
} from './annotation/resources';
export {
  ANNOTATION_RESOURCE_ROLE_NAMES,
  annotationResourceBuffers,
  assertAnnotationResources,
  hasAnnotationResources,
  withFileFromResource,
  resolveAnnotationResources,
} from './annotation/resources';
export { normalizeAttachmentFileSource } from './dto/normalizeAttachmentFileSource';

// Bundles: rows and their resources, to move between documents in one call,
// and the JSON file that holds one. What every family shares, then
// annotations.
export type {
  BundleImportPages,
  BundleImportTarget,
  BundleKind,
  BundlePage,
  ResourceId,
} from './transfer/bundle';
export { bundlePageMapping, resourceIdOf } from './transfer/bundle';
export type { BundleLimits } from './transfer/bundleLimits';
export { assertWithinLimit, DEFAULT_BUNDLE_LIMITS, manifestBytesOf } from './transfer/bundleLimits';
export type { BundleCodec, BundleFileSpec, BundleTransferOptions } from './transfer/codec';
export { bundleCodec } from './transfer/codec';
export type {
  AnnotationBundle,
  AnnotationBundleItem,
  WireAnnotationBundle,
} from './transfer/AnnotationBundle';
export type { AnnotationExportSelection } from './transfer/exportSelection';
export type {
  AnnotationDropReason,
  AnnotationImportDrop,
  AnnotationImportOptions,
  AnnotationImportBody,
  AnnotationImportResult,
} from './transfer/annotationImport';
export { annotationImportFacts } from './transfer/annotationImport';
export type {
  AnnotationCopyOptions,
  AnnotationCopyPlacement,
  AnnotationCopyPlan,
  AnnotationCopyResult,
  PlannedAnnotationCopy,
} from './transfer/annotationCopy';
export { planAnnotationCopies } from './transfer/annotationCopy';
export { closeExportSelection } from './transfer/exportSelection';
export { mapPageRefs, pageRefsIn } from './transfer/pageRefs';
export {
  assertAnnotationBundle,
  assertAnnotationBundleManifest,
} from './transfer/AnnotationBundle';
export { AnnotationTransfer } from './transfer/AnnotationTransfer';
// Form bundles: whole fields with their widgets, to copy a form's design or
// fill it again, and the JSON file that holds one.
export type {
  FormBundle,
  FormBundleField,
  FormBundleWidget,
  WireFormBundle,
} from './transfer/FormBundle';
export {
  assertFormBundle,
  assertFormBundleManifest,
  completeFormBundle,
} from './transfer/FormBundle';
export { FormTransfer } from './transfer/FormTransfer';
export type { FormExportRows, FormExportSelection } from './transfer/formExport';
export { fieldMatches, formExportRowsOf } from './transfer/formExport';
export type {
  FormImportBody,
  FormImportDrop,
  FormImportDropReason,
  FormImportOptions,
  FormImportResult,
  FormValuesImportBody,
  FormValuesImportDrop,
  FormValuesImportDropReason,
  FormValuesImportOptions,
  FormValuesImportResult,
  WidgetFlags,
} from './transfer/formImport';
export { formImportFacts, formValuesImportFacts, WIDGET_FLAG_NAMES } from './transfer/formImport';
export type {
  FormCopyOptions,
  FormCopyPlacement,
  FormCopyPlan,
  FormCopyResult,
  PlannedFieldCopy,
} from './transfer/formCopy';
export { copyNameOf, fieldNameTaken, planFormCopies } from './transfer/formCopy';
export type {
  FormRepeatAs,
  FormRepeatLimits,
  FormRepeatOptions,
  FormRepeatPage,
  FormRepeatPlan,
  FormRepeatScope,
  FormRepeatResult,
  PlannedRepeatWidget,
} from './transfer/formRepeat';
export {
  formRepeatDefaultOf,
  formRepeatPlaceOf,
  formRepeatRefusalOf,
  formRepeatScopeOf,
  planFormRepeats,
} from './transfer/formRepeat';
export { widgetFlagsOf, widgetPlacementOf } from './transfer/formFieldCreates';

// Sync: local annotation changes out as records, and records from elsewhere
// in, for an app's own storage or real-time channel.
export type {
  SyncAnnotation,
  SyncAnswer,
  SyncApplyResult,
  SyncBase,
  SyncChange,
  SyncDrop,
  SyncDropReason,
  SyncExisting,
  SyncKey,
  SyncOwner,
  SyncRecord,
  SyncReply,
  SyncRevision,
  SyncSnapshot,
} from './sync/types';
export { SYNC_CHANGE_FORMAT, SYNC_CHANGE_VERSION } from './sync/types';
export { decodeSyncKey, encodeSyncKey, isSyncKey, pageOfSyncKey } from './sync/key';
export { isSyncOwner, syncOwnerOf } from './sync/owner';
export {
  compareSyncRevisions,
  FILE_REVISION,
  isLaterRevision,
  isValidSyncRevision,
  laterRevision,
  nextSyncRevision,
} from './sync/revision';
export type {
  SyncDocumentView,
  SyncKeyEntry,
  SyncShown,
  SyncState,
  SyncUnansweredWrite,
  SyncUnconfirmedRecord,
} from './sync/state';
export { emptySyncState, highestSeenOf, waitingCountOf } from './sync/state';
export type { SyncKeyAssignment, SyncLocalChange, SyncLocalContext } from './sync/records';
export { recordsOf, syncAnnotationOf } from './sync/records';
export type { SyncApplyInput, SyncPlan, SyncWrite } from './sync/plan';
export { planSyncApply, syncLinksOf } from './sync/plan';
export type { SyncKeysOnlyChange, SyncLocalChangeInput } from './sync/local';
export { keysOnlyChangeOf, planLocalChange } from './sync/local';
export type { SyncAnswerInput } from './sync/answer';
export { answeredRecordOf, planSyncAnswer } from './sync/answer';
export type { SyncAuthor, SyncAuthorContext, SyncRightsVerdict } from './sync/rights';
export { checkSyncRecord } from './sync/rights';
export type { SyncTransferOptions } from './sync/codec';
export {
  parseSyncAnswer,
  parseSyncChange,
  stringifySyncAnswer,
  stringifySyncChange,
} from './sync/codec';

// Attachment vocabulary — one set of file metadata fields shared by the
// file-attachment kind and the document-level attachments service.
export type {
  AttachmentFileBase,
  AttachmentFileSource,
  AttachmentFileInfo,
  Attachment,
  AttachmentList,
  AttachmentRef,
  AttachmentContent,
  WireAttachmentFile,
} from './dto/Attachment';
export { ATTACHMENT_LIMITS, toAttachmentRef } from './dto/Attachment';
export type {
  AttachmentCreateResult,
  AttachmentDeleteResult,
  AttachmentMutationMeta,
  AttachmentRestoreResult,
} from './mutation/AttachmentMutationResults';
export { deletedAttachmentOf } from './mutation/AttachmentMutationResults';

export type {
  AnnotationKindModule,
  DTOOfKind,
  DraftOfKind,
  PatchOfKind,
} from './annotation/registry';
export type {
  AnnotationKind,
  AnnotationSubtypeOfKind,
  Annotation,
  AnnotationDraft,
  AnnotationPatch,
  HighlightAnnotation,
  HighlightDraft,
  HighlightPatch,
  UnderlineAnnotation,
  UnderlineDraft,
  UnderlinePatch,
  SquigglyAnnotation,
  SquigglyDraft,
  SquigglyPatch,
  StrikeoutAnnotation,
  StrikeoutDraft,
  StrikeoutPatch,
  CircleAnnotation,
  CircleDraft,
  CirclePatch,
  SquareAnnotation,
  SquareDraft,
  SquarePatch,
  PolygonAnnotation,
  PolygonDraft,
  PolygonPatch,
  PolylineAnnotation,
  PolylineDraft,
  PolylinePatch,
  LineAnnotation,
  LineDraft,
  LinePatch,
  LinkAnnotation,
  LinkDraft,
  LinkPatch,
  InkAnnotation,
  InkDraft,
  InkPatch,
  FreeTextAnnotation,
  FreeTextDraft,
  FreeTextPatch,
  CaretAnnotation,
  CaretDraft,
  CaretPatch,
  RedactAnnotation,
  RedactDraft,
  RedactPatch,
  TextAnnotation,
  TextDraft,
  TextPatch,
  NoteIcon,
  StampAnnotation,
  StampDraft,
  StampPatch,
  StampFit,
  FileAttachmentAnnotation,
  FileAttachmentDraft,
  FileAttachmentPatch,
  FileAttachmentIcon,
  ShapeAnnotationFields,
  ShapeDraftFields,
  ShapePatchFields,
  ColorStyleFields,
  ColorStyleDraftFields,
  ColorStylePatchFields,
  GeometryStyleFields,
  GeometryStyleDraftFields,
  GeometryStylePatchFields,
  FilledStyleFields,
  FilledStyleDraftFields,
  FilledStylePatchFields,
  VertexAnnotationFields,
  VertexDraftFields,
  VertexPatchFields,
  UnsupportedAnnotation,
  UnsupportedDraft,
  UnsupportedPatch,
  WidgetAnnotation,
  WidgetDraft,
  WidgetPatch,
  PopupAnnotation,
  PopupDraft,
  PopupPatch,
  AnnotationDeclaration,
  CreateOf,
  ReadOf,
  UpdateOf,
} from './annotation/kinds';

export { concatAnnotationLists } from './annotation/AnnotationList';
export type { AnnotationList, AnnotationListOptions } from './annotation/AnnotationList';

export { classifyRelation, buildThreads, deletedWith } from './annotation/relationships';
export { annotationKey } from './identity/annotationKey';
export type { AnnotationRelationKind, AnnotationThread } from './annotation/relationships';

export {
  buildCommentThreads,
  isStateAnnotation,
  standardStateModelOf,
} from './annotation/comments';
export type {
  BuildCommentThreadsOptions,
  CommentThread,
  CommentThreadReview,
  ReviewStatus,
} from './annotation/comments';

export type { DocumentManifest, ManifestPage } from './dto/DocumentManifest';
export type { LayerScopes, LayerScopePlane } from './dto/LayerScopes';
export type { PageDestination, PdfDestination } from './dto/PdfDestination';
export type {
  PdfLinkTarget,
  PdfLinkTargetWritable,
  PdfStandardNamedAction,
} from './dto/PdfLinkTarget';
export { actionTreeOf } from './dto/PdfLinkTarget';
export type { CacheDelta, MutationMeta } from './mutation/MutationMeta';
export type { AnnotationListMutationMeta } from './mutation/AnnotationListMutationMeta';
export type {
  AnnotationCreateResult,
  AnnotationUpdateResult,
  AnnotationDeleteResult,
  AnnotationReorderResult,
} from './mutation/AnnotationMutationResults';
export { deletedAnnotationsOf } from './mutation/AnnotationMutationResults';
export type {
  AppearanceAction,
  AppearanceChange,
  AppearanceImpact,
  AppearanceOutcome,
} from './annotation/appearance';
export {
  appearanceChangeOf,
  translatedAnnotation,
  appearanceImpactOf,
  semanticEqual,
  UNBAKED_KINDS,
} from './annotation/appearance';
export { pdfAppearanceTurnOf } from './annotation/appearanceTurn';
export { DRAWN_RECT_KINDS } from './annotation/shapeForRect';
export {
  annotationPatchBetween,
  assertDeclaredFields,
  assertRichTextAgreement,
  mergeAnnotationPatch,
  resolveMeasurementDraft,
  touchesCaption,
  type DraftResolveOptions,
  type PlacedDraft,
  type ResolveOptions,
} from './annotation/resolve';
export {
  ANNOTATION_DEFAULTS,
  annotationDefaultsOf,
  type AnnotationDefaults,
} from './annotation/defaults';
export {
  faceForFontName,
  familyKey,
  fontNameForFace,
  isStandardFontName,
  standardFamilyOf,
  standardFontForFace,
  STANDARD_FACES,
  type DescribeFont,
  type FaceRequest,
  type KeyForFace,
} from './annotation/fontFaces';

// Page space: positions from the top-left of a page's visible box, y down.
export type { PageBox, PagePoint, PageQuad } from './geometry';
export type {
  PageRenderMatrix,
  PageRenderTransform,
  PageTransformOptions,
  PixelBox,
  PixelPoint,
  PixelQuad,
} from './geometry';
export { pageBoxOf, pagePointOf, pageQuadOf, pdfPointOf, pdfQuadOf, pdfRectOf } from './geometry';
export * from './pageSpace';
export type { FormFieldRef, FormWidget } from './identity/FormFieldRef';
export { formWidget, toFieldRef } from './identity/FormFieldRef';
export { encodeFieldRefKey, decodeFieldRefKey } from './identity/FormFieldRef';
export type {
  FormFieldKind,
  FormFieldOrigin,
  ToggleFieldWidget,
  FormFieldWidget,
  FormFieldOption,
  FormFieldBase,
  TextField,
  CheckboxField,
  RadioField,
  ComboBoxField,
  ListBoxField,
  PushButtonField,
  SignatureField,
  UnknownField,
  FormField,
} from './forms/field';
export type { FormValueEntry } from './forms/value-entry';
export type {
  WidgetStyleFields,
  WidgetStyleDraftFields,
  WidgetStylePatchFields,
  WidgetAppearance,
} from './annotation/kinds/widget.shared';
export { WIDGET_STYLE_NAMES } from './annotation/kinds/widget/styleNames';
export type { FormKind, FormSnapshot } from './forms/snapshot';
export type {
  WidgetPlacement,
  FormFieldOptionInput,
  TextFieldDraft,
  CheckboxFieldDraft,
  RadioFieldDraft,
  ComboBoxFieldDraft,
  ListBoxFieldDraft,
  PushButtonFieldDraft,
  SignatureFieldDraft,
  FormFieldDraft,
} from './forms/draft';
export { draftWritesScripts } from './forms/draft';
export { placedWidgetOf, type PlacedWidget } from './forms/placement';
export type {
  TextFieldPatch,
  CheckboxFieldPatch,
  RadioFieldPatch,
  ComboBoxFieldPatch,
  ListBoxFieldPatch,
  PushButtonFieldPatch,
  SignatureFieldPatch,
  FormFieldPatch,
} from './forms/patch';
export type { FormFieldValue } from './forms/value';
export { fieldValueOf } from './forms/value';
export { fieldHoldsValue, fieldValueFactsOf, type FieldValueFacts } from './forms/holdsValue';
export {
  assertChoiceDefault,
  fieldValueWriteOf,
  isAtDefault,
  isNoOpWrite,
  valueEntriesEqual,
  type ChoiceDefaultTarget,
  type FieldValueWrite,
} from './forms/write';
export {
  fieldAfterReset,
  fieldAfterValue,
  formFieldAfter,
  defaultEntryOfDraft,
  formFieldOfDraft,
  topRowOf,
  widgetsAfterDisplay,
  type FieldDraftContext,
  type FieldWithWidgets,
} from './forms/predict';
export {
  addedToggleStates,
  addedWidgetChecked,
  fitWidgetToFamily,
  widgetAfterPatch,
} from './forms/widgets';
export type {
  FormSubmissionEntry,
  FormSubmissionRequest,
  FormSubmissionReceipt,
} from './forms/submission';
export type { FormFieldDisplay, FormEffect } from './forms/effects';
export { formEffectOps } from './forms/effects';
export {
  isDatePattern,
  isTimePattern,
  STANDARD_DATE_PATTERNS,
  STANDARD_TIME_PATTERNS,
} from './forms/datePattern';
export {
  formatOfActions,
  formatsEqual,
  formatWriteOf,
  isKeystrokeOfFormat,
  isWritableFormat,
  scriptsOfFormat,
  takesFormat,
  type FormFieldFormat,
  type FormFieldFormatWritable,
} from './forms/format';
export {
  checkedPlaceholder,
  FIELD_PLACEHOLDER_MAX_LENGTH,
  isFieldPlaceholder,
} from './forms/placeholder';
export {
  assertTakesImage,
  assertTakesImageDraft,
  IMPORT_ICON_SCRIPT,
  imageFieldWidgetActions,
  importIconAction,
  isImportIconScript,
  pressImportsIcon,
  pressPatchOf,
  pressWriteOf,
  takesImageOf,
  takesImageWriteOf,
  type PressEvent,
  type PressWrite,
  type WidgetPress,
} from './forms/takesImage';
export { checkedPurpose, isFieldPurpose } from './forms/purpose';
export {
  assignmentAfter,
  assignmentOfGroup,
  assignmentsEqual,
  draftAssignment,
  groupIdOfAssignment,
  type FieldAssignment,
} from './forms/assignment';
export type {
  BaseVersionInfo,
  DigestAlgorithm,
  DocMdpPermission,
  DocumentFieldLock,
  DocumentProtection,
  DocumentVersionRef,
  FieldLockAction,
  FieldLockSpec,
  FieldSignatureLock,
  ModificationLevel,
  PdfRevision,
  SignatureCancelResult,
  SignatureSignerInput,
  SignatureAppearance,
  SignatureAppearanceInput,
  SignatureCompleteInput,
  SignatureCompleteResult,
  SignatureCoverage,
  Signature,
  SignatureKind,
  SignaturePrepareInput,
  SignaturePrepared,
  SignatureSeedValue,
  SignatureSigner,
  SignatureSnapshot,
  SignatureSubFilter,
  SignedDocumentPolicy,
  ValidationInfo,
  ValidationInfoAddResult,
  ValidationInfoCounts,
  ValidationInfoKind,
} from './signature/types';
export { resolveSignatureAppearance, signatureAppearanceBytes } from './signature/appearance';
export type { SignatureAppearanceBytes } from './signature/appearance';
export {
  VALIDATION_INFO_KINDS,
  VALIDATION_INFO_LIMITS,
  validationInfoEntryProblem,
} from './signature/validationInfo';
export type {
  AnalyzeInput,
  ChangeAnalysis,
  ChangeFinding,
  Assessment,
  ObjectChange,
  ObjectReadStatus,
  RestrictionAnchor,
  RevisionHealth,
  ObjectChangeKind,
  ObjectChangeType,
  ObjectReferrer,
  PdfValue,
  RevisionAnalysis,
  RevisionField,
  RevisionStructure,
  StepInput,
  StepVerdict,
  UnwrittenObject,
} from './signature/analysis/types';
export {
  changedKeys,
  dictEntries,
  evaluateStep,
  restrictionsFor,
  sameEffectiveValue,
  conclude,
  combine,
  assessmentOf,
  primaryFinding,
  parsePdfValue,
  pdfValueEquals,
  refsOf,
  restrictionsOf,
  stableStringify,
  unwrittenObjectsToRead,
  worstVerdict,
  EdgeResolver,
  DEFAULT_EDGE_RESOLVER_BUDGET,
  USAGE_INCOMPLETE,
} from './signature/analysis';
export type { EdgeResolverBudget, ResolvedUsage } from './signature/analysis';
export {
  PROTECTABLE_CAPABILITIES,
  SIGNATURE_POLICY_VERSION,
  deriveProtection,
  describeProtection,
  fieldLockFor,
  fieldLockRefusing,
  fieldSignatureLockOf,
  isProtectableCapability,
  levelAllows,
  levelFromPermission,
  lockCovers,
  lockNameCovers,
  minLevel,
  protectedCapabilities,
} from './signature/protection';
export type { ProtectableCapability } from './signature/protection';
export { deletedFieldOf, formResetFacts } from './mutation/FormMutationResults';
export type {
  FormMutationMeta,
  FormSetValueResult,
  FormResetResult,
  FormRepairResult,
  FormFieldCreateResult,
  FormFieldUpdateResult,
  FormFieldDeleteResult,
  FormWidgetDeleteResult,
  FormWidgetLinkResult,
  FormWidgetRestoreResult,
  FormWidgetRows,
  FormWidgetsReorderResult,
  FormCalculationsReorderResult,
  FormWidgetUpdateResult,
} from './mutation/FormMutationResults';
// Search: contract types + the pure match/anchor stages. The matcher and
// line-merge are exported (not just types) because the local worker, the
// server, and the conformance suite all run the same code — parity between
// engines is a design invariant, not a test hope.
export { searchQueryOf } from './search/types';
export type {
  SearchQuery,
  SearchLimit,
  SearchRequest,
  SearchSnippet,
  SearchMatch,
  SearchSlice,
} from './search/types';
export { SEARCH_FOLD_VERSION, foldText, toOriginalRange } from './search/fold';
export type { FoldOptions, FoldedText } from './search/fold';
export { foldOptionsFor, matchLiteral, wordAt, wordBefore } from './search/literal';
export {
  SEARCH_REGEX_MAX_LENGTH,
  validateSearchRegex,
  validateSearchQuery,
  matchRegex,
} from './search/regex';
export type {
  SearchRegexIssue,
  SearchRegexValidation,
  SearchQueryIssue,
  SearchQueryValidation,
} from './search/regex';
export { matchPageText } from './search/matcher';
export { SEARCH_SNIPPET_CONTEXT, buildSnippet } from './search/snippet';
export { createPdfTextLayout } from './text/layout';
export type { PdfTextSegment, TextLayout } from './text/layout';
export type { PageTextRange, TextRange } from './text/TextRange';
export {
  PAGE_TEXT_VERSION,
  boundaryTextOffset,
  charBoundaryAtTextOffset,
  charMapViolation,
  charRangeForTextOffsets,
  isNoncharacter,
  sliceText,
  toPageText,
} from './text/charmap';
export type { CharBoundaryBias, CharMapAnchor } from './text/charmap';
export { LINE_BREAKS_VERSION, toLineBreaks } from './text/lineBreaks';
export { canonicalSearchQuery } from './search/canonicalQuery';

export type { PageReorderInput } from './mutation/PageReorderInput';
export type { PageReorderResult } from './mutation/PageReorderResult';
export { anchorOf, positionIndex, reorderPart, reorderedList } from './mutation/ListPosition';
export type {
  AnnotationPosition,
  FieldPosition,
  ListPosition,
  OutlinePosition,
  PagePosition,
} from './mutation/ListPosition';
export type { PageNameInput, PageRemoveNameInput } from './mutation/PageNameInput';
export type { PageNameResult } from './mutation/PageNameResult';
export type {
  AnnotationFlattenInput,
  AnnotationFlattenItemResult,
  AnnotationFlattenResult,
  AnnotationAppearanceExportInput,
} from './mutation/AnnotationFlattenResult';
export type { PageRotateInput } from './mutation/PageRotateInput';
export type { PageRotateResult } from './mutation/PageRotateResult';
export type { PageDeleteInput } from './mutation/PageDeleteInput';
export type { PageDeleteResult } from './mutation/PageDeleteResult';
export type { PageInsertResult } from './mutation/PageInsertResult';
export type { PageRestoreResult } from './mutation/PageRestoreResult';
export type { PageInsertBlankSpec } from './mutation/PageInsertBlankInput';
export { opIdOf } from './mutation/WriteOptions';
export {
  isSkippedItem,
  isUndoChange,
  itemWrote,
  objectNumbersNamedBy,
  objectNumbersReferencedBy,
  resolveChangeResources,
} from './mutation/Change';
export { changeFingerprint, isKeptRefusal } from './mutation/changeOutcome';
export type {
  AnnotationImportOp,
  FormImportOp,
  Change,
  ChangeAnswer,
  ChangeOp,
  RecordedChange,
  RecordedOp,
  ChangeItem,
  ChangeResult,
  ChangeItemType,
  SkippedChangeItem,
} from './mutation/Change';
export type {
  WriteOptions,
  AnnotationCreateOptions,
  AnnotationUpdateOptions,
  FlattenWriteOptions,
  PageInsertOptions,
  FormFieldCreateOptions,
  FormWidgetAddOptions,
} from './mutation/WriteOptions';
export { PAGE_INSERT_BLANK_MAX_COUNT } from './mutation/PageInsertBlankInput';
export type {
  FlattenOptions,
  PageFlattenInput,
  PageFlattenUsage,
  PageFlattenStatus,
  PageFlattenItemResult,
  PageFlattenResult,
} from './mutation/PageFlattenResult';
export type {
  RedactionApplyScope,
  RedactionApplyStatus,
  RedactionApplyItemResult,
  RedactionApplyResult,
} from './mutation/RedactionApplyResult';
export type { MetadataUpdateResult } from './mutation/MetadataUpdateResult';
export type {
  OutlineCreateResult,
  OutlineDeleteResult,
  OutlineMoveResult,
  OutlineMutationMeta,
  OutlineOrder,
  OutlineRestoreResult,
  OutlineUpdateResult,
} from './mutation/OutlineMutationResults';
export { deletedOutlineItemsOf } from './mutation/OutlineMutationResults';
export type { CustomMetadataUpdateResult } from './mutation/CustomMetadataUpdateResult';

export type {
  AnnotationActor,
  CollabAction,
  CollabEntity,
  CollabFilter,
  DocCapability,
  FieldAction,
  FieldFilter,
  Identity,
  PluginPermission,
  PluginPermissions,
  ParsedCapability,
  ParsedCollab,
  ParsedPluginPermission,
  ParsedScope,
  ParsedVirtual,
  ParsedWildcard,
  PdfPermissionFlags,
} from './auth/scope';
export { PDF_BITS, permissionFlagsOf } from './auth/scope';
export {
  CORE_NAMESPACES,
  isPluginId,
  parseScope,
  pluginOfPermission,
  validateScopeArray,
} from './auth/scope';
export { InvalidScope, MissingIdentity, PermissionDenied } from './auth/scope';
export type { AnnotationAuthority, ChangeAuthority, FieldWriteAction } from './auth/scope';
export {
  annotationWriteCapabilities,
  annotationWriteCapability,
  authorizeAnnotationCreate,
  allowsCapability,
  authorizeCapability,
  authorizeUnprotected,
  authorizeAnnotationDelete,
  authorizeAnnotationUpdate,
  allowsFieldWrite,
  allowsSomeFieldWrite,
  authorizeFieldAssignment,
  authorizeFieldGroup,
  authorizeFieldWrite,
} from './auth/scope';
export type { CollabTarget } from './auth/scope';
export { collabTargetOf } from './auth/scope';
export {
  checkAnyCapability,
  checkAnyFieldAction,
  checkCapability,
  checkCollab,
  checkFieldAction,
  checkPluginPermission,
  fieldRightsOf,
  type FieldGroupRight,
  type FieldRights,
  checkSetGroup,
  expandedCapabilities,
  expandRawScope,
  filterMatches,
  pluginPermissionsOf,
  scopeNotCovered,
} from './auth/scope';
export { caps, collab, materializePdfPermissions, pdfPermissions } from './auth/scope';

// Note: CDN-shaped surface (DOC_RESOURCES, cdnCoverageForScope, applyCdnAccess,
// CdnCoverageEntry, etc.) is deliberately not re-exported here. It lives under
// `@embedpdf/engine-core/wire` only, because it is HTTP-wire territory: server
// route guards and the cloud SDK consume it, and engine-local must not pull it
// into its bundle.

export * from './dto/Measure';
export * from './measure';

export type { PageScaleResult } from './mutation/PageScaleResult';
