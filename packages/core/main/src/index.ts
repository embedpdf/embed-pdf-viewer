export * from './types';
export * from './kernel';
export * from './event-hook';
export * from './serial-queue';
export * from './errors';
export { timerClock } from './clock';
export type { CalendarDay, Cancel, HostClock, PluginClock } from './clock';
export type { HostFontProgram, HostTextMeasurer } from './measurer';
export { composeApi } from './compose';
export type { LatestCancellation, LatestLane, LatestRun } from './lanes';
export { createLatestLane } from './lanes';
export { guardHandle } from './guarded-handle';
export { memo, memoByKey } from './memo';
export { isPdf } from './pdf-header';
export { sharedByKey } from './shared-by-key';
export { reload } from './mirror';
export type { Mirror, MirrorChange, MirrorReload, MirrorSpec } from './mirror';
export type { PageMirror, PageMirrorChange, PageMirrorSpec } from './page-mirror';
export type {
  ChangeLabel,
  ChangeQueue,
  HeldChange,
  HoldOptions,
  PendingChange,
  PredictedOp,
  SendChange,
  SettledChange,
  StagedChange,
} from './changes';
export type {
  DeepPartial,
  NoSettings,
  SettingLock,
  Settings,
  SettingsApi,
  SettingsChangedEvent,
  SettingsDeclaration,
  SettingsOf,
} from './settings';
export { mergeSettings } from './settings';
export { defineState, shallowEqual } from './state';
export type { StateDeclaration } from './state';
export type { CommandContext, CommandDefinition, CommandFamily, IconAccent } from './command-types';
export { documentState, documentsState } from './documents-state';
export type { DocumentsState } from './documents-state';
export { createAppFunctionsFollower } from './app-functions';
export type { AppFunctions, AppFunctionsInput } from './app-functions';
export { PlatformToken } from './platform';
export type {
  Alert,
  AlertContext,
  AppContext,
  HostPlatform,
  OpenUri,
  PickFile,
  PickFileKind,
  PickFileRequest,
  PickFileTool,
  PlatformCapability,
  SaveFile,
  SaveFileContext,
  SaveFileKind,
  SaveFileResult,
} from './platform';
export { clientSync, createSyncFollower, serverSync } from './sync-connection';
export type {
  ClientSyncConnection,
  ServerSyncConnection,
  SyncCleanup,
  SyncConnect,
  SyncDocument,
  ViewerSync,
} from './sync-connection';
export { VIEWER_DEFAULTS, VIEWER_WHOLE_SETTINGS, viewerSettingsOf } from './viewer-settings';
export type { ViewerPageSettings, ViewerSettings, ViewerSettingsInput } from './viewer-settings';
export { isReadMember, returnsPromise, standInFor } from './capability-handle';
export type { SliceChange } from './store';
export type { SliceLease } from './store';
export { CancelledError, isCancelled } from './scope';

// Re-export the engine contracts so plugins/adapters import them from @embedpdf/core.
export {
  AbortablePromise,
  CONTINUOUS_RENDER_POLICY,
  // The refusal shape of the permissions convention (permissions.md): a
  // plugin's optimistic gate rejects with the same error the engine throws.
  PermissionDenied,
  // What a page picture draws, as the engine decides it (left-out options
  // draw what the user may read).
  resolvePageLayers,
  snapAppearanceScale,
  snapFullPageViewport,
  snapTileScale,
  toPageRef,
  pageRefsEqual,
  encodePageKey,
  decodePageKey,
  annotationKey,
  // Local-only members (warmup, fonts) are reached through this check.
  isLocalEngine,
  // What undoing a page edit shows: a change's `undo` (the page list predicts with these).
  reorderBackOf,
  restoredPagesOf,
  rotateBackOf,
} from '@embedpdf/engine-core/runtime';
export type {
  AnnotationAppearanceImage,
  AnnotationRef,
  EngineRenderPolicy,
  PageLayerRights,
  PageRenderLayers,
  PageRef,
  PageHandle,
  PageRaster,
  PageRenderOptions,
  PageRenderTarget,
  PageRenderViewport,
  PrintDpi,
  PageImageHandle,
  PageImageOptions,
  PageImageObjectUrl,
  PdfRect,
  RestoredPage,
  CallFacts,
  CallPriority,
  WorkingSetPage,
} from '@embedpdf/engine-core/runtime';

import type { NoSettings } from './settings';
import type { CapabilityToken, PluginDefinition, PromiseMembers } from './types';

/**
 * Create a typed capability token. `name` is the token's identity (debugging,
 * error messages); `options.hint` is the authored remedy the kernel appends to
 * the missing-dependency error, so the error contains its own fix.
 * `options.promises` lists the members that return a promise, so a framework
 * adapter's stand-in rejects them, rather than throwing, while no document is
 * open; a document plugin whose capability has such members gives it.
 */
export function createCapabilityToken<T>(
  name: string,
  options?: { hint?: string; promises?: PromiseMembers<T> },
): CapabilityToken<T> {
  return {
    name,
    hint: options?.hint,
    ...(options?.promises ? { promises: options.promises as Readonly<Record<string, true>> } : {}),
  };
}

/**
 * The host lens over a plugin's token: the same runtime object, typed with
 * the wider capability sibling plugins use. The one place that cast lives.
 */
export function createHostToken<Host>(token: CapabilityToken<unknown>): CapabilityToken<Host> {
  return token as CapabilityToken<Host>;
}

/**
 * Define a plugin. It returns the definition as it is, and reads the types from it, so a
 * plugin passes no type arguments: the capability from `token`, the state from `state`, the
 * settings from `settings.defaults`. `create` receives a `PluginContext<State, Settings>`
 * and must return the capability. A plugin without `state` is stateless (`void`); one
 * without `settings` has `NoSettings`, and `ctx.settings()` throws there.
 */
export function definePlugin<
  State = void,
  Capability = unknown,
  Settings extends object = NoSettings,
>(
  definition: PluginDefinition<State, Capability, Settings>,
): PluginDefinition<State, Capability, Settings> {
  return definition;
}
