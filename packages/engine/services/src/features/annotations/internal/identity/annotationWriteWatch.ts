import type { Annotation, PageObjectNumber, PdfCoordinates } from '@embedpdf/engine-core/runtime';

import type { DocumentSession } from '../../../../document-session/DocumentSession';

/**
 * What a session's annotation writes tell whoever watches them, as they
 * run: what only the write knows, or only before it lands.
 */
export interface AnnotationWriteWatcher {
  /** The engine minted `nm` for an annotation it is making on `page`. */
  minted(page: PageObjectNumber, nm: string): void;
  /**
   * A delete is about to remove `members`, each as it reads now. Their
   * handles still open, so the bytes beside them can be read.
   */
  removing(members: readonly Annotation<PdfCoordinates>[]): void;
}

const watchers = new WeakMap<DocumentSession, AnnotationWriteWatcher>();

/** Tell `watcher` of every annotation write of `session` from now on. */
export function watchAnnotationWrites(
  session: DocumentSession,
  watcher: AnnotationWriteWatcher,
): void {
  watchers.set(session, watcher);
}

/** Whoever watches the annotation writes of `session`, if anyone does. */
export function annotationWriteWatcherOf(
  session: DocumentSession,
): AnnotationWriteWatcher | undefined {
  return watchers.get(session);
}
