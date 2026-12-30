<script setup lang="ts">
import { ref } from 'vue';
import { Viewer } from '@embedpdf/vue/runtime';
import { engine, plugins } from './pdf';
import MessageDialog from './MessageDialog.vue';

const messages = ref<string[]>([]);
const showMessage = (message: string) => messages.value.push(message);
</script>

<template>
  <Viewer :engine="engine" :plugins="plugins" :alert="showMessage">
    <!-- your pages -->
  </Viewer>
  <MessageDialog v-if="messages.length" :message="messages[0]!" @close="messages.shift()" />
</template>
