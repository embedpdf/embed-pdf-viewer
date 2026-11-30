<script lang="ts">
  import { useFormState } from '@embedpdf/svelte/form';
  import { Toolbar } from '@embedpdf/svelte/toolbar';
  import { formBar, mainBar } from './bars';
  import ToolbarButton from './ToolbarButton.svelte';

  // The form bar while the form is designed: under `form-edit` and every field tool.
  const form = useFormState();
  const bar = $derived(form.designing ? formBar : mainBar);
</script>

<Toolbar {bar}>
  {#snippet command(cmd, variant, run)}
    <ToolbarButton command={cmd} {variant} onclick={run} />
  {/snippet}
</Toolbar>
