import { useFormEvent } from '@embedpdf/react/form';
import { sendAnswers } from './api';

export function SubmitAnswers() {
  useFormEvent(
    (form) => form.onSubmitted,
    ({ entries }) => sendAnswers(entries), // to your own server
  );

  return null;
}
