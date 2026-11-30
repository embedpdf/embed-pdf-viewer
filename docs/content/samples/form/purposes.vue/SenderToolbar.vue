<!-- The sender picks who the next field is for and what it is for, and clicks the page. -->
<script setup lang="ts">
import { onMounted } from 'vue';
import { useInteraction, useInteractionState } from '@embedpdf/vue/interaction';
import { useForm, useFormState } from '@embedpdf/vue/form';

// A signing tool for each kind of value: a text box that says what it is for.
const VALUE_TOOLS = [
  ['signer-name', 'Name'],
  ['signer-email', 'Email'],
  ['signer-organization', 'Organization'],
  ['signer-organization-title', 'Title'],
  ['signer-date-signed', 'Date signed'],
] as const;

const form = useForm();
const interaction = useInteraction();
const { groups, designGroup } = useFormState();
const { activeToolId } = useInteractionState();

// Start by placing name fields for the first signer.
onMounted(() => {
  form.setDesignGroup('borrower');
  interaction.activateTool('signer-name');
});
</script>

<template>
  <div class="toolbar">
    <span class="label">Next field is for</span>
    <button
      v-for="group in groups"
      :key="group.id"
      type="button"
      class="button"
      :aria-pressed="designGroup === group.id"
      :disabled="!form.canSetGroup(group.id)"
      @click="form.setDesignGroup(group.id)"
    >
      <i class="swatch" :style="{ background: group.color }" />{{ group.label ?? group.id }}
    </button>
    <span class="divider" />
    <button
      v-for="[id, label] in VALUE_TOOLS"
      :key="id"
      type="button"
      class="button"
      :aria-pressed="activeToolId === id"
      @click="interaction.activateTool(id)"
    >
      {{ label }}
    </button>
  </div>
</template>
