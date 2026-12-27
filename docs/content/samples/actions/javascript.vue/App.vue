<script setup lang="ts">
import { ref } from 'vue';
import { DocumentGate, Viewer } from '@embedpdf/vue/runtime';
import type { OpenInput } from '@embedpdf/vue/runtime';
import { actionsPlugin } from '@embedpdf/vue/actions';
import { localEngine } from '@embedpdf/engine';
import ScriptConsole from './ScriptConsole.vue';
import type { OutputLine } from './output';

import '../javascript.css';

const engine = localEngine();
// JavaScript on, and two fields scripts often ask for about the user.
const plugins = [
  actionsPlugin({
    javascript: { enabled: true, identity: { name: 'Dana Smith', corporation: 'Acme' } },
  }),
];

// [!doc-source links]
const links = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/links.pdf');
  return { kind: 'bytes', id: 'links', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

const output = ref<OutputLine[]>([]);
function show(kind: OutputLine['kind'], text: string) {
  output.value = [{ kind, text }, ...output.value].slice(0, 5);
}
// Instead of the browser's alert, a line below the script.
const showAlert = (message: string) => show('alert', message);
</script>

<template>
  <Viewer
    :engine="engine"
    :plugins="plugins"
    :initial-documents="[{ source: links }]"
    :alert="showAlert"
  >
    <DocumentGate>
      <template #fallback><p class="loading">Loading…</p></template>
      <ScriptConsole :output="output" @failed="(text) => show('error', text)" />
    </DocumentGate>
  </Viewer>
</template>
