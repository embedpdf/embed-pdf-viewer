/**
 * The annotation plugin's request for a comment's text → the comments panel
 * with the cursor in that comment's box: a note the user placed with the
 * Comment tool asks for it, and so does the Comment button of an annotation
 * nobody has commented on. The box shows on the selected card, so the
 * annotation is selected. Nothing opens where people can't write: with
 * comments or writing them turned off, not allowed, or without the panel in
 * the layout.
 *
 * Mounted once per document view; renders nothing.
 */
import { panelCommandOf } from '@embedpdf/core-ui';
import { useAnnotation, useAnnotationEvent } from '@embedpdf/react/annotation';
import { useCommands } from '@embedpdf/react/commands';
import { useDocumentId } from '@embedpdf/react/runtime';
import { useShell } from '@embedpdf/react/shell';

import { COMMENTS_PANEL } from '../config/comments';

export function CommentBridge() {
  const shell = useShell();
  const commands = useCommands();
  const annotation = useAnnotation();
  const documentId = useDocumentId();
  useAnnotationEvent(
    ({ comments }) => comments.onTextRequested,
    ({ ref }) => {
      const panel = commands.resolveCommand(
        panelCommandOf(COMMENTS_PANEL),
        documentId ?? undefined,
      );
      if (!panel?.visible || !panel.enabled || commands.isCategoryDisabled('comments.writing')) {
        return;
      }
      annotation.selection.select([ref]);
      shell.open(COMMENTS_PANEL, { focus: true });
    },
  );
  return null;
}
