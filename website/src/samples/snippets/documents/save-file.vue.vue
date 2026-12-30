<script setup lang="ts">
import { Viewer, saveFile } from '@embedpdf/vue/runtime';
import type { SaveFileContext } from '@embedpdf/vue/runtime';
import { engine, plugins } from './pdf';

async function save(file: File, { kind, documentId }: SaveFileContext) {
  if (kind !== 'document') return saveFile(file); // the browser's download
  const response = await fetch(`/api/documents/${documentId}`, { method: 'PUT', body: file });
  if (!response.ok) throw new Error(`The upload failed: ${response.status}`);
}
</script>

<template>
  <Viewer :engine="engine" :plugins="plugins" :save-file="save">
    <!-- your pages -->
  </Viewer>
</template>
