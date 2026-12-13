import {
  DRAWN_RECT_KINDS,
  EngineError,
  EngineErrorCode,
  encodeSyncKey,
  pageOfSyncKey,
  pdfAnnotationDraftOf,
  pdfAnnotationPatchOf,
  semanticEqual,
  type Annotation,
  type AnnotationAuthority,
  type AnnotationPatch,
  type AnnotationRef,
  type ChangeItem,
  type PdfCoordinates,
  type ResourceId,
  type SyncAnnotation,
  type SyncKey,
  type SyncKeyAssignment,
  type SyncRecord,
  type SyncState,
  type SyncWrite,
  type WireAnnotationResources,
} from '@embedpdf/engine-core/runtime';
import { writableDraftOf } from '@embedpdf/engine-core/validation';
import type { PdfRuntimeModule } from '@embedpdf/engine-runtime';

import type { SyncKeyTable, SyncSessionView } from './SyncSessionView';
import type { DocumentSession } from '../../../document-session/DocumentSession';
import { throwIfAborted } from '../../../shared/abort';
import { AnnotationBatchApplier, type BatchCreate } from '../../annotations/AnnotationBatchApplier';
import { AnnotationMutator } from '../../annotations/AnnotationMutator';
import type { ExactAttribution } from '../../annotations/internal/write/restoreAttribution';
import type { FontRegistrar } from '../../fonts/FontRegistrar';
import { visibleBoxReader } from '../../pages/PagesReader';

/** One write sync made, as its change item says, and the session whose record it shows. */
export interface SyncWritten {
  readonly session: string;
  readonly item: ChangeItem<PdfCoordinates>;
}

export interface SyncPlanWriteInput {
  readonly runtime: PdfRuntimeModule;
  readonly session: DocumentSession;
  readonly fonts: FontRegistrar | undefined;
  readonly table: SyncKeyTable;
  readonly view: SyncSessionView;
  readonly writes: readonly SyncWrite[];
  /** The state after the writes: whose record each remove stands for. */
  readonly state: SyncState;
  /** The bytes of a resource a record names. */
  readonly bytesOf: (id: ResourceId) => ArrayBuffer | null;
  /** Each write's keys, given and taken, as it is made. */
  readonly assign: (assignments: readonly SyncKeyAssignment[]) => void;
  /** The session a remove names when no record stands for its key. */
  readonly fallbackSession: string;
  readonly signal: AbortSignal;
}

/** Nothing is checked: the records are trusted, and keep the attribution they carry. */
const UNCHECKED: AnnotationAuthority = { identity: {}, grants: null };

/**
 * A plan's writes, in order, in the job's transaction. None is a local
 * change: each writes the attribution its record carries, keeps no undo,
 * and checks no name, since two devices may give one name at once. An
 * update that would write what the document shows already writes nothing.
 */
export function writeSyncPlan(input: SyncPlanWriteInput): SyncWritten[] {
  const { runtime, session, fonts, table, view, signal } = input;
  const mutator = new AnnotationMutator(runtime, session, fonts);
  const boxOf = visibleBoxReader(runtime, session);
  const written: SyncWritten[] = [];

  const refOf = (key: SyncKey, what: string): AnnotationRef => {
    const ref = table.refOfKey(encodeSyncKey(key));
    if (!ref) {
      throw new EngineError(
        EngineErrorCode.Unknown,
        `sync: ${what} ${encodeSyncKey(key)}, which the document doesn't show`,
      );
    }
    return ref;
  };
  const resourcesOf = (
    record: SyncRecord,
    unless?: SyncRecord['resources'],
  ): WireAnnotationResources => {
    const resources: WireAnnotationResources = {};
    for (const [role, id] of Object.entries(record.resources)) {
      if (!id || unless?.[role as keyof SyncRecord['resources']] === id) continue;
      const bytes = input.bytesOf(id);
      if (!bytes) {
        throw new EngineError(EngineErrorCode.InvalidArg, `sync: no bytes for resource ${id}`, {
          details: { field: 'resources' },
        });
      }
      // Each write takes its own copy: a write may hand its bytes on.
      resources[role as keyof WireAnnotationResources] = bytes.slice(0);
    }
    return resources;
  };

  for (const write of input.writes) {
    throwIfAborted(signal);
    if (write.type === 'remove') {
      const ref = refOf(write.key, 'a remove of');
      const result = mutator.delete(ref, UNCHECKED, signal);
      input.assign(result.meta.changedRefs.map((changed) => ({ ref: changed, key: null })));
      view.forget(ref.page.objectNumber);
      written.push({
        session:
          input.state.records.get(encodeSyncKey(write.key))?.rev.session ?? input.fallbackSession,
        item: { type: 'annotations.delete', page: ref.page, ...result },
      });
      continue;
    }
    if (write.type === 'revert') {
      throw new EngineError(
        EngineErrorCode.NotImplemented,
        "sync: putting back the file's own state is part of taking a server's answer",
      );
    }
    const { record } = write;
    const key = encodeSyncKey(record.key);
    const data = record.data!;
    const page = pageOfSyncKey(record.key);
    const { reply, parent, ...fields } = data as SyncAnnotation & { parent?: SyncKey | null };
    // A popup's draft is checked with its parent, which the write then links itself.
    const draft = writableDraftOf(
      {
        ...fields,
        reply: null,
        ...(data.subtype === 'popup' && parent ? { parent: refOf(parent, 'a popup of') } : {}),
      } as unknown as Annotation,
      `sync: ${key}`,
    ) as unknown as Record<string, unknown>;
    // A note and its popup share one open flag, which travels in the note's record.
    const shows = data.subtype === 'popup' && parent ? view.shownOf(encodeSyncKey(parent)) : null;
    if (shows?.data.subtype === 'text') draft.open = shows.data.open;
    const attribution = attributionOf(data);

    if (write.type === 'create') {
      const { created, meta } = new AnnotationBatchApplier(runtime, session, fonts).create(
        [
          {
            page,
            draft: pdfAnnotationDraftOf(draft as BatchCreate['draft'] as never, boxOf(page), boxOf),
            ...(reply
              ? { replyTo: { to: { existing: refOf(reply.to, 'a reply to') }, type: reply.type } }
              : {}),
            ...(data.subtype === 'popup' && parent
              ? { parent: { existing: refOf(parent, 'a popup of') } }
              : {}),
            resources: resourcesOf(record),
            attribution: {
              kind: 'restore',
              from: attribution,
              ...(attribution.importedBy ? { importedBy: attribution.importedBy } : {}),
            },
            ...(data.subtype === 'file-attachment' && data.file
              ? { fileDates: { createdAt: data.file.createdAt, modifiedAt: data.file.modifiedAt } }
              : {}),
            keepsTakenName: true,
            label: `sync: ${key}`,
          },
        ],
        signal,
      );
      const annotation = created[0]!;
      input.assign([{ ref: annotation.ref, key: record.key }]);
      view.forget(page.objectNumber);
      written.push({
        session: record.rev.session,
        item: { type: 'annotations.create', page, annotation, meta },
      });
      continue;
    }

    // An update: nothing when the document shows the record already.
    const shown = view.shownOf(key);
    if (
      shown &&
      semanticEqual(shown.data, data) &&
      semanticEqual(shown.resources, record.resources)
    ) {
      continue;
    }
    const ref = refOf(record.key, 'an update of');
    for (const field of ATTRIBUTION_FIELDS) delete draft[field];
    // Where the drawing is follows from its shape: a rect beside it would
    // be a second answer to the same question.
    if (DRAWN_RECT_KINDS.has(data.subtype)) delete draft.rect;
    const patch = {
      ...draft,
      reply: reply ? { to: refOf(reply.to, 'a reply to'), type: reply.type } : null,
      ...(data.subtype === 'popup' && parent ? { parent: refOf(parent, 'a popup of') } : {}),
    } as unknown as AnnotationPatch;
    const resources = resourcesOf(record, shown?.resources);
    const result = mutator.update(
      ref,
      pdfAnnotationPatchOf(patch, boxOf(page), boxOf),
      UNCHECKED,
      signal,
      Object.keys(resources).length > 0 ? resources : undefined,
      attribution,
    );
    view.forget(page.objectNumber);
    written.push({
      session: record.rev.session,
      item: { type: 'annotations.update', page, ...result },
    });
  }
  return written;
}

/** The fields an update writes as its record's attribution, not as values of the patch. */
const ATTRIBUTION_FIELDS = [
  'author',
  'createdAt',
  'modifiedAt',
  'userId',
  'createdBy',
  'modifiedBy',
  'groupId',
  'importedBy',
] as const;

/** Who made an annotation and when, as its record says. */
function attributionOf(data: SyncAnnotation): ExactAttribution {
  const fields = data as unknown as Partial<Record<(typeof ATTRIBUTION_FIELDS)[number], unknown>>;
  const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
  return {
    author: text(fields.author),
    createdAt: text(fields.createdAt),
    modifiedAt: text(fields.modifiedAt),
    userId: text(fields.userId),
    createdBy: text(fields.createdBy),
    modifiedBy: text(fields.modifiedBy),
    groupId: text(fields.groupId),
    importedBy: text(fields.importedBy),
  };
}
