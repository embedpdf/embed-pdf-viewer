<script setup lang="ts">
import { nextTick, ref, shallowRef } from 'vue';
import { useAnnotationEvent, useComments, type AnnotationRef } from '@embedpdf/vue/annotation';

const comments = useComments();
const note = shallowRef<AnnotationRef | null>(null);
const text = ref('');
const box = ref<HTMLInputElement>();

useAnnotationEvent(
  (annotation) => annotation.comments.onTextRequested,
  async (event) => {
    note.value = event.ref;
    text.value = '';
    await nextTick();
    box.value?.focus();
  },
);

function send() {
  if (note.value) comments.setText(note.value, text.value);
  note.value = null;
}
</script>

<template>
  <form v-if="note" @submit.prevent="send">
    <input ref="box" v-model="text" placeholder="Add a comment…" />
  </form>
</template>
