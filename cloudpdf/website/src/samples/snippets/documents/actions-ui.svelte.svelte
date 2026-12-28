<script lang="ts">
  import { Viewer } from '@embedpdf/svelte/runtime';
  import { engine, plugins } from './pdf';
  import MessageDialog from './MessageDialog.svelte';

  let messages = $state<string[]>([]);
</script>

<Viewer {engine} {plugins} alert={(message) => messages.push(message)}>
  <!-- your pages -->
</Viewer>
{#if messages.length > 0}
  <MessageDialog message={messages[0]!} onclose={() => messages.shift()} />
{/if}
