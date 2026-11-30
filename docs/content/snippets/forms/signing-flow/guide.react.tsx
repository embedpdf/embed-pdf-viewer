import { useEffect } from 'react';
import { useForm, useFormState } from '@embedpdf/react/form';
import { FinishButton } from './finish';

export function Guide() {
  const form = useForm();
  useFormState((state) => state.fields); // again when a field is filled in
  const { required, missing } = form.validate();

  // The signer starts: their name, their email address and today's date are written.
  useEffect(() => {
    void form.prefill();
  }, [form]);

  return (
    <div className="guide">
      {required.length - missing.length} of {required.length}
      <button
        disabled={missing.length === 0}
        onClick={() => form.focusNext({ required: true, empty: true, wrap: true })}
      >
        Next
      </button>
      <FinishButton />
    </div>
  );
}
