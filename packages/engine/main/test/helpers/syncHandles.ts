import type {
  LocalDocumentHandle,
  SyncSubmission,
  SyncAnswer,
} from '@embedpdf/engine-core/runtime';

export function clientSync(doc: LocalDocumentHandle) {
  if (doc.sync.order !== 'client') throw new Error('Expected client ordering');
  return doc.sync;
}

/** The server has no confirmed row for any key of this submission. */
export function refuse({ change, submissionId }: SyncSubmission): SyncAnswer {
  return {
    format: 'embedpdf/sync-answer',
    version: 1,
    base: change.base,
    submissionId,
    records: [],
    none: change.records.map((row) => row.key),
    resources: {},
  };
}

export function serverSync(doc: LocalDocumentHandle) {
  if (doc.sync.order !== 'server') throw new Error('Expected server ordering');
  return doc.sync;
}
