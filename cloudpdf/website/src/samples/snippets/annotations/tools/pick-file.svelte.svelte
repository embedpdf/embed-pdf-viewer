<script lang="ts">
  import { Viewer, pickFile } from '@embedpdf/svelte/runtime';
  import type { PickFileRequest } from '@embedpdf/svelte/runtime';
  import { engine, plugins } from './pdf';
  import StampPicker from './StampPicker.svelte';

  // Your own dialog is open while there is a function waiting for its picture
  let done = $state.raw<((picture: File | null) => void) | null>(null);

  function pick(request: PickFileRequest) {
    if (request.kind !== 'stamp') return pickFile(request); // the browser's dialog
    return new Promise<File | null>((resolve) => (done = resolve));
  }

  function close(picture: File | null) {
    done?.(picture); // null when the user picked none
    done = null;
  }
</script>

<Viewer {engine} {plugins} pickFile={pick}>
  <!-- your pages -->
</Viewer>
{#if done}
  <StampPicker onclose={close} />
{/if}
