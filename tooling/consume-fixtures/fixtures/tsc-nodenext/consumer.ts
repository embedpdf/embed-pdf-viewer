// Consumer archetype: strict TypeScript under NodeNext resolution — the most
// demanding type-resolution mode a real consumer runs.
import type * as Cloud from '@cloudpdf/engine';
import type * as Local from '@embedpdf/engine';
import { AbortablePromise } from '@embedpdf/engine-core/runtime';
import { Viewer } from '@embedpdf/react/runtime';
import type { Engine } from '@embedpdf/react/runtime';
import { createLocalEngine } from '@embedpdf/engine';
import { stagePlugin } from '@embedpdf/react/stage';
import { annotationPlugin } from '@embedpdf/react/annotation';
import type { Rect } from '@embedpdf/core-geometry';

const rect: Rect = { x: 0, y: 0, width: 1, height: 1 };
const engine: Engine = createLocalEngine();
const abortable: typeof AbortablePromise = AbortablePromise;

// Reference values so noUnusedLocals stays viable later.
export const surface = { Viewer, stagePlugin, annotationPlugin, rect, engine, abortable };

// An app can name these types from either engine and pass them between the two.
type Same<Left, Right> = [Left, Right] extends [Right, Left] ? true : false;
type Assert<Check extends true> = Check;
export type SharedSyncTypes = [
  Assert<Same<Local.SyncAuthor, Cloud.SyncAuthor>>,
  Assert<Same<Local.ResourceId, Cloud.ResourceId>>,
  Assert<Same<Local.AnnotationResourceRole, Cloud.AnnotationResourceRole>>,
  Assert<Same<Local.AnnotationReplyType, Cloud.AnnotationReplyType>>,
  Assert<Same<Local.BundleLimits, Cloud.BundleLimits>>,
  Assert<Same<Local.SyncCheckpointHeader, Cloud.SyncCheckpointHeader>>,
  Assert<Same<Local.BaseVersionInfo, Cloud.BaseVersionInfo>>,
];
