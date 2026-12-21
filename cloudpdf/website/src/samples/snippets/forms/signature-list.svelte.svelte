<script lang="ts">
  import { useSignatureState } from '@embedpdf/svelte/signature';

  const state = useSignatureState();
</script>

<ul>
  {#each state.signatures as sig (sig.fieldName)}
    <li>
      {sig.fieldName}: {state.validationFailed ? 'Validation failed'
        : state.verdictsPending ? 'Checking…'
        : sig.verdict?.invalidationPredicted ? 'Invalid on save'
        : sig.verdict?.shownSummary ?? 'Checking…'}
    </li>
  {/each}
</ul>
