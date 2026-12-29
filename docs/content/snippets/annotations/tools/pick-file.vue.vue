<script setup lang="ts">
import { shallowRef } from 'vue';
import { Viewer, pickFile } from '@embedpdf/vue/runtime';
import type { PickFileRequest } from '@embedpdf/vue/runtime';
import { engine, plugins } from './pdf';
import StampPicker from './StampPicker.vue';

// Your own dialog is open while there is a function waiting for its picture
const done = shallowRef<((picture: File | null) => void) | null>(null);

function pick(request: PickFileRequest) {
  if (request.kind !== 'stamp') return pickFile(request); // the browser's dialog
  return new Promise<File | null>((resolve) => (done.value = resolve));
}

function close(picture: File | null) {
  done.value?.(picture); // null when the user picked none
  done.value = null;
}
</script>

<template>
  <Viewer :engine="engine" :plugins="plugins" :pick-file="pick">
    <!-- your pages -->
  </Viewer>
  <StampPicker v-if="done" @close="close" />
</template>
