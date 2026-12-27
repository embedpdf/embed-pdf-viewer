<!-- Asks before a website opens. -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';

defineProps<{ uri: string }>();
const emit = defineEmits<{ answer: [open: boolean] }>();

const stay = ref<HTMLButtonElement>();
onMounted(() => stay.value?.focus());
</script>

<template>
  <div class="prompt" role="alertdialog" aria-label="Open a website">
    <p class="prompt-text">
      This document wants to open <strong>{{ uri }}</strong
      >.
    </p>
    <div class="prompt-actions">
      <button ref="stay" type="button" class="button" @click="emit('answer', false)">
        Stay here
      </button>
      <button type="button" class="button primary" @click="emit('answer', true)">
        Open in a new tab
      </button>
    </div>
  </div>
</template>
