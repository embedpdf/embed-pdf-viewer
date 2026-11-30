<!-- finish.svelte -->
<script lang="ts">
  import { useForm } from '@embedpdf/svelte/form';
  import { useSignature, useSignatureState } from '@embedpdf/svelte/signature';
  import { askConsent, showProblems } from './dialogs'; // your own

  const form = useForm();
  const signature = useSignature();
  const signatureState = useSignatureState();

  async function finish() {
    if (!(await askConsent())) return;

    const result = await signature.finish();
    if (result.status === 'incomplete') {
      showProblems(result.missing, result.invalid);
      const first = result.missing[0] ?? result.invalid[0]?.field;
      if (first) form.focus(first.ref);
    }
  }
</script>

<!-- Nothing here is this person's to sign, or they finished already. -->
{#if signature.canFinish()}
  <button disabled={signatureState.busy} onclick={finish}>Finish</button>
{/if}
