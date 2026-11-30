import { useForm } from '@embedpdf/react/form';
import { useSignature, useSignatureState } from '@embedpdf/react/signature';
import { askConsent, showProblems } from './dialogs'; // your own

export function FinishButton() {
  const form = useForm();
  const signature = useSignature();
  const { busy } = useSignatureState();

  async function finish() {
    if (!(await askConsent())) return;

    const result = await signature.finish();
    if (result.status === 'incomplete') {
      showProblems(result.missing, result.invalid);
      const first = result.missing[0] ?? result.invalid[0]?.field;
      if (first) form.focus(first.ref);
    }
  }

  // Nothing here is this person's to sign, or they finished already.
  if (!signature.canFinish()) return null;
  return (
    <button disabled={busy} onClick={finish}>
      Finish
    </button>
  );
}
