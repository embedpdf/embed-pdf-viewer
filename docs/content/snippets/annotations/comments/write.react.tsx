import { useState } from 'react';
import {
  annotationKey,
  useAnnotationEvent,
  useComments,
  type AnnotationRef,
} from '@embedpdf/react/annotation';

export function CommentBox() {
  const comments = useComments();
  const [note, setNote] = useState<AnnotationRef | null>(null);
  useAnnotationEvent(
    (annotation) => annotation.comments.onTextRequested,
    ({ ref }) => setNote(ref),
  );
  if (!note) return null;

  return (
    <form
      key={annotationKey(note)}
      onSubmit={(event) => {
        event.preventDefault();
        comments.setText(note, String(new FormData(event.currentTarget).get('text')));
        setNote(null);
      }}
    >
      <input name="text" placeholder="Add a comment…" autoFocus />
    </form>
  );
}
