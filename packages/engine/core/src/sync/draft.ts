import { encodeSyncKey, pageOfSyncKey } from './key';
import type { SyncRecord } from './types';
import type { Annotation, AnnotationDraft } from '../annotation/kinds';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import type { AnnotationRef } from '../identity/AnnotationRef';
import { writableDraftOf } from '../transfer/planAnnotationImport';

/** The draft schema checks a popup's parent ref, then discards it. While
 * the parent is missing, use a page-local ref for that shape check only.
 * The write resolves the actual link by key. */
export function syncDraftOf(record: SyncRecord, parent?: AnnotationRef): AnnotationDraft {
  const data = record.data;
  if (!data) throw new EngineError(EngineErrorCode.InvalidArg, 'sync: a deletion has no draft');
  return writableDraftOf(
    {
      ...data,
      reply: null,
      ...(data.subtype === 'popup'
        ? { parent: parent ?? { kind: 'baseIndex', page: pageOfSyncKey(record.key), baseIndex: 0 } }
        : {}),
    } as unknown as Annotation,
    `sync: ${encodeSyncKey(record.key)}`,
  );
}
