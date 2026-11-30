<script setup lang="ts">
import { ref } from 'vue';
import { DocumentGate, Viewer } from '@embedpdf/vue/runtime';
import type { OpenInput } from '@embedpdf/vue/runtime';
import { Stage, stagePlugin } from '@embedpdf/vue/stage';
import { RenderLayer, renderPlugin } from '@embedpdf/vue/render';
import { interactionPlugin } from '@embedpdf/vue/interaction';
import { FormLayer, formPlugin } from '@embedpdf/vue/form';
import { signaturePlugin } from '@embedpdf/vue/signature';
import { localEngine } from '@embedpdf/engine';
import { keys, people, type Person } from './people';
import HandOver from './HandOver.vue';
import SignCard from './SignCard.vue';
import Toolbar from './Toolbar.vue';

import '../signing-flow.css';

const engine = localEngine();
const plugins = [
  stagePlugin(),
  renderPlugin(),
  interactionPlugin(),
  formPlugin(),
  signaturePlugin({
    // A mark placed in a signature field is only drawn in: `finish()` seals, as the last step.
    mode: 'finish',
    // Trust the demo keys themselves, so their signatures check out as 'valid'.
    trust: {
      anchors: async () =>
        (await Promise.all([keys.borrower, keys.approver])).map((key) => key.certificate),
    },
  }),
];

// [!doc-source loan]
const loan = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/loan.pdf');
  return { kind: 'bytes', id: 'loan', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

const person = ref<Person>('sender');
const next = () => (person.value = person.value === 'sender' ? 'borrower' : 'approver');
</script>

<template>
  <Viewer
    :engine="engine"
    :plugins="plugins"
    :scope="people[person].scope"
    :identity="people[person].identity"
    :initial-documents="[{ source: loan, name: 'equipment-loan.pdf' }]"
  >
    <HandOver :person="person" />
    <DocumentGate>
      <template #fallback><p class="loading">Opening…</p></template>
      <Toolbar :person="person" @next="next" />
      <Stage class="stage">
        <template #page>
          <RenderLayer />
          <FormLayer />
        </template>
        <template #overlay>
          <SignCard />
        </template>
      </Stage>
    </DocumentGate>
  </Viewer>
</template>
