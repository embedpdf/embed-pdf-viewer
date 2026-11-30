<!-- guide.svelte -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { useForm, useFormState } from '@embedpdf/svelte/form';
  import FinishButton from './finish.svelte';

  const form = useForm();
  const formState = useFormState();

  const check = $derived.by(() => {
    void formState.fields; // again when a field is filled in
    return form.validate();
  });

  // The signer starts: their name, their email address and today's date are written.
  onMount(() => {
    void form.prefill();
  });
</script>

<div class="guide">
  {check.required.length - check.missing.length} of {check.required.length}
  <button
    disabled={check.missing.length === 0}
    onclick={() => form.focusNext({ required: true, empty: true, wrap: true })}
  >
    Next
  </button>
  <FinishButton />
</div>
