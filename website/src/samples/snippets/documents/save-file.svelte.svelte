<script lang="ts">
  import { Viewer, saveFile } from '@embedpdf/svelte/runtime';
  import type { SaveFileContext } from '@embedpdf/svelte/runtime';
  import { engine, plugins } from './pdf';

  async function save(file: File, { kind, documentId }: SaveFileContext) {
    if (kind !== 'document') return saveFile(file); // the browser's download
    const response = await fetch(`/api/documents/${documentId}`, { method: 'PUT', body: file });
    if (!response.ok) throw new Error(`The upload failed: ${response.status}`);
  }
</script>

<Viewer {engine} {plugins} saveFile={save}>
  <!-- your pages -->
</Viewer>
