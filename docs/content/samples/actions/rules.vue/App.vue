<script setup lang="ts">
import { ref } from 'vue';
import { DocumentGate, Viewer } from '@embedpdf/vue/runtime';
import type { OpenInput } from '@embedpdf/vue/runtime';
import { actionsPlugin } from '@embedpdf/vue/actions';
import { localEngine } from '@embedpdf/engine';
import WebsiteRules from './WebsiteRules.vue';

import '../rules.css';

const engine = localEngine();
// Websites open only on a click, as the page's example registers it.
const plugins = [
  actionsPlugin({
    policy: { uri: { user: 'adapter', hover: 'block', lifecycle: 'block' } },
  }),
];

// [!doc-source links]
const links = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/links.pdf');
  return { kind: 'bytes', id: 'links', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

const log = ref<string[]>([]);
function note(line: string) {
  log.value = [line, ...log.value].slice(0, 6);
}
// Instead of opening a tab, note the website.
const noteWebsite = (uri: string) => note(`Your openUri got ${uri}`);
</script>

<template>
  <Viewer
    :engine="engine"
    :plugins="plugins"
    :initial-documents="[{ source: links }]"
    :open-uri="noteWebsite"
  >
    <DocumentGate>
      <template #fallback><p class="loading">Loading…</p></template>
      <WebsiteRules :log="log" @note="note" />
    </DocumentGate>
  </Viewer>
</template>
