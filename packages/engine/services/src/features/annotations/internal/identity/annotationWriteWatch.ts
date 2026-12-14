import type {
  Annotation,
  AnnotationRef,
  PageObjectNumber,
  PdfCoordinates,
} from '@embedpdf/engine-core/runtime';

import type { DocumentSession } from '../../../../document-session/DocumentSession';

/**
 * What a session's annotation writes tell whoever watches them, as they
 * run: what only the write knows, or only before it lands. And what a write
 * asks of them before it puts an annotation back.
 */
export interface AnnotationWriteWatcher {
  /** Before an edit can replace an annotation that a server refusal would need. */
  changing?(ref: AnnotationRef, signal: AbortSignal): void;
  /** Creating this popup changed the note's shared open flag. */
  popupChangedNote(popup: AnnotationRef, note: AnnotationRef): void;
  /** The engine minted `nm` for an annotation it is making on `page`. */
  minted(page: PageObjectNumber, nm: string): void;
  /**
   * A delete is about to remove `members`, each as it reads now. Their
   * handles still open, so the bytes beside them can be read.
   */
  removing(members: readonly Annotation<PdfCoordinates>[], signal: AbortSignal): void;
  /**
   * Whether the annotation `ref` named is in the document again as another
   * object: it came back another way while `ref` was gone, so putting `ref`
   * back would show it twice.
   */
  shownAsAnother(ref: AnnotationRef): boolean;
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
