import { encodeSyncKey, isSyncKey, pageOfSyncKey } from './key';
import { isSyncOwner } from './owner';
import { isValidSyncRevision } from './revision';
import type { SyncDocumentView } from './state';
import type { SyncAnnotation, SyncDropReason, SyncRecord } from './types';
import { pageRefsEqual } from '../identity/PageRef';

/** The keys `data` links to: what it replies to, and the annotation a popup shows. */
export function syncLinksOf(data: SyncAnnotation): string[] {
  const links: string[] = [];
  if (data.reply) links.push(encodeSyncKey(data.reply.to));
  if (data.subtype === 'popup' && data.parent) links.push(encodeSyncKey(data.parent));
  return links;
}

/**
 * Why `record` can't be applied, or `null`. A link is to an annotation on
 * the same page and never to itself: replies and popups are on their
 * parent's page (ISO 32000-2 §12.5.6.2).
 */
export function problemOf(
  record: SyncRecord,
  document: Pick<SyncDocumentView, 'cameWithFile'>,
): SyncDropReason | null {
  if (record?.type !== 'annotation') return 'unsupported-kind';
  if (!isValidSyncRevision(record.rev)) return 'invalid-revision';
  if (!isSyncKey(record.key)) return 'invalid-key';
  if (record.owner !== undefined && (record.data !== null || !isSyncOwner(record.owner))) {
    return 'invalid-owner';
  }
  const key = encodeSyncKey(record.key);
  if (record.key.kind === 'base' && !document.cameWithFile(key)) return 'invalid-key';
  const data = record.data as unknown;
  if (data === null) return null;
  if (typeof data !== 'object' || typeof (data as { subtype?: unknown }).subtype !== 'string') {
    return 'unsupported-kind';
  }
  const annotation = data as SyncAnnotation;
  if (annotation.subtype === 'widget' || annotation.subtype === 'unsupported') {
    return 'unsupported-kind';
  }
  const page = pageOfSyncKey(record.key);
  if (annotation.page && !pageRefsEqual(annotation.page, page)) return 'invalid-key';
  const reply = annotation.reply as { to?: unknown; type?: unknown } | null | undefined;
  if (reply !== null && reply !== undefined) {
    if (typeof reply !== 'object' || !isLink(reply.to)) return 'invalid-link';
    if (reply.type !== 'reply' && reply.type !== 'group') return 'invalid-link';
  }
  if (annotation.subtype === 'popup' && !isLink(annotation.parent)) return 'invalid-link';
  return null;

  function isLink(to: unknown): boolean {
    return isSyncKey(to) && pageRefsEqual(pageOfSyncKey(to), page) && encodeSyncKey(to) !== key;
  }
}
