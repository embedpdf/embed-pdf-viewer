<script setup lang="ts">
import { computed } from 'vue';
import { useFormState } from '@embedpdf/vue/form';
import { Toolbar } from '@embedpdf/vue/toolbar';
import { formBar, mainBar } from './bars';
import ToolbarButton from './ToolbarButton.vue';

// The form bar while the form is designed: under `form-edit` and every field tool.
const { designing } = useFormState();
const bar = computed(() => (designing.value ? formBar : mainBar));
</script>

<template>
  <Toolbar :bar>
    <template #command="{ command, variant, run }">
      <ToolbarButton :command :variant @click="run()" />
    </template>
  </Toolbar>
</template>
