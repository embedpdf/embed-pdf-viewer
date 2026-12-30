<script setup lang="ts">
import { ref } from 'vue';
import { DocumentGate, Viewer, openExternalUri } from '@embedpdf/vue/runtime';
import type { OpenInput } from '@embedpdf/vue/runtime';
import { Stage, stagePlugin } from '@embedpdf/vue/stage';
import { RenderLayer, renderPlugin } from '@embedpdf/vue/render';
import { interactionPlugin } from '@embedpdf/vue/interaction';
import { actionsPlugin } from '@embedpdf/vue/actions';
import { LinkLayer, linkPlugin } from '@embedpdf/vue/link';
import { localEngine } from '@embedpdf/engine';
import OpenPrompt from './OpenPrompt.vue';

import '../ask-first.css';

const engine = localEngine();
// The actions plugin runs a link that names a viewer command, such as the footer's Next.
const plugins = [stagePlugin(), renderPlugin(), interactionPlugin(), actionsPlugin(), linkPlugin()];

// [!doc-source links]
const links = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/links.pdf');
  return { kind: 'bytes', id: 'links', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

// The website the document wants to open, while the user decides.
const asking = ref<string | null>(null);

function ask(uri: string) {
  asking.value = uri;
}

function answer(open: boolean) {
  // The viewer's own way to open a website: a new tab.
  if (open && asking.value) openExternalUri(asking.value);
  asking.value = null;
}
</script>

<template>
  <Viewer
    :engine="engine"
    :plugins="plugins"
    :initial-documents="[{ source: links }]"
    :open-uri="ask"
  >
    <DocumentGate>
      <template #fallback><p class="loading">Loading…</p></template>
      <p class="hint">Click a link to a website: your app asks before it opens.</p>
      <div class="pages">
        <Stage class="stage">
          <template #page>
            <RenderLayer />
            <LinkLayer />
          </template>
        </Stage>
        <OpenPrompt v-if="asking" :uri="asking" @answer="answer" />
      </div>
    </DocumentGate>
  </Viewer>
</template>
