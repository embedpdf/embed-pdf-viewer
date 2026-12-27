<!-- Asks before a website opens. -->
<script lang="ts">
  import { onMount } from 'svelte';

  let { uri, onanswer }: { uri: string; onanswer: (open: boolean) => void } = $props();

  let stay: HTMLButtonElement;
  onMount(() => stay.focus());
</script>

<div class="prompt" role="alertdialog" aria-label="Open a website">
  <p class="prompt-text">
    This document wants to open <strong>{uri}</strong>.
  </p>
  <div class="prompt-actions">
    <button bind:this={stay} type="button" class="button" onclick={() => onanswer(false)}>
      Stay here
    </button>
    <button type="button" class="button primary" onclick={() => onanswer(true)}>
      Open in a new tab
    </button>
  </div>
</div>
