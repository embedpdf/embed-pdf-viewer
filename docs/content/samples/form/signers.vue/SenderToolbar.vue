<!-- The sender picks who the next field is for, then a tool, and clicks the page. -->
<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useInteraction, useInteractionState } from '@embedpdf/vue/interaction';
import { useForm, useFormState } from '@embedpdf/vue/form';
import { ANYONE } from './people';

const FIELD_TOOLS = [
  ['form-text', 'Text'],
  ['form-checkbox', 'Checkbox'],
  ['signer-signature', 'Signature'],
  ['signer-initials', 'Initials'],
] as const;

const form = useForm();
const interaction = useInteraction();
const { groups, designGroup, designAssignment } = useFormState();
const forAnyone = computed(() => designAssignment.value.kind === 'anyone');
const { activeToolId } = useInteractionState();

// One signer signs a signature field, so it's never for anyone: the tool places nothing then.
function placeForAnyone() {
  form.setDesignAssignment({ kind: 'anyone' });
  if (activeToolId.value === 'signer-signature') interaction.activateTool('form-text');
}

// Start by placing text fields for the first signer.
onMounted(() => {
  form.setDesignGroup('borrower');
  interaction.activateTool('form-text');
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
    <button
      type="button"
      class="button"
      :aria-pressed="forAnyone"
      :disabled="!form.canAssign({ kind: 'anyone' })"
      @click="placeForAnyone"
    >
      <i class="swatch" :style="{ background: ANYONE }" />Anyone
    </button>
    <span class="divider" />
    <button
      v-for="[id, label] in FIELD_TOOLS"
      :key="id"
      type="button"
      class="button"
      :aria-pressed="activeToolId === id"
      :disabled="forAnyone && id === 'signer-signature'"
      @click="interaction.activateTool(id)"
    >
      {{ label }}
    </button>
  </div>
</template>
