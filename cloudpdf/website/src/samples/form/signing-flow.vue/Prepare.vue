<!-- The sender's part, done in code so the example starts with the signers: the fields go onto
     the printed form, each in its signer's group. Building forms shows a sender doing it by hand. -->
<script setup lang="ts">
import { watch } from 'vue';
import { usePageList } from '@embedpdf/vue/runtime';
import { useForm } from '@embedpdf/vue/form';
import { fieldsOn } from './people';

const emit = defineEmits<{ done: [] }>();

const form = useForm();
const pages = usePageList();

let started = false;
watch(
  () => pages.value[0]?.ref, // the printed form
  async (page) => {
    if (!page || started) return;
    started = true;
    for (const draft of fieldsOn(page)) await form.create(draft);
    emit('done');
  },
  { immediate: true },
);
</script>

<template>
  <div class="toolbar">
    <output class="readout">The sender is placing the fields…</output>
  </div>
</template>
