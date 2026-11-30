<script setup lang="ts">
import { FormLayer } from '@embedpdf/vue/form';
import { RenderLayer } from '@embedpdf/vue/render';
import { DocumentGate, Viewer } from '@embedpdf/vue/runtime';
import { Stage } from '@embedpdf/vue/stage';
import Guide from './guide.vue';
import NextTag from './next-tag.vue';
import { contract, engine, plugins } from './setup';
</script>

<template>
  <Viewer
    :engine="engine"
    :plugins="plugins"
    :identity="{ userId: 'u_381', displayName: 'Dana Smith', email: 'dana@example.com' }"
    :scope="[
      'doc.open',
      'doc.render',
      'doc.forms.read',
      'fields:fill:group=buyer',
      'fields:sign:group=buyer',
    ]"
    :initial-documents="[{ source: contract }]"
  >
    <DocumentGate>
      <Guide />
      <Stage>
        <template #page>
          <RenderLayer />
          <FormLayer />
        </template>
        <template #overlay>
          <NextTag />
        </template>
      </Stage>
    </DocumentGate>
  </Viewer>
</template>
