/**
 * @embedpdf/engine-core - zod-free shared domain surface.
 *
 * Runtime implementations import engine handles, promises, and worker protocol
 * from `@embedpdf/engine-core/runtime`.
 * Apps and backends use this root for annotation sync records, keys,
 * revisions, JSON and checkSyncRecord. The sync planners and state tables
 * in /runtime are engine implementation details and may change.
 * Import schema-backed HTTP contracts from `@embedpdf/engine-core/wire`, and
 * the engine's own write checks, import planners and reconcileSyncChange from
 * `@embedpdf/engine-core/validation`.
 * Import test conformance helpers from `@embedpdf/engine-core/conformance`.
 */

export * from './shared';
export type {
  SyncCheckpoint,
  SyncCheckpointChanges,
  SyncCheckpointHeader,
  SyncCheckpointScope,
  StoredSyncSubmission,
} from './sync/checkpoint';
export type { SyncReconcileInput, SyncReconcileResult, SyncRefusal } from './sync/reconcile';
