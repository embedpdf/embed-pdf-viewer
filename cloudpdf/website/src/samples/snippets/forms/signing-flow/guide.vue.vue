<!-- guide.vue -->
<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useForm, useFormState } from '@embedpdf/vue/form';
import FinishButton from './finish.vue';

const form = useForm();
const { fields } = useFormState();

const check = computed(() => {
  void fields.value; // again when a field is filled in
  return form.validate();
});

// The signer starts: their name, their email address and today's date are written.
onMounted(() => void form.prefill());
</script>

<template>
  <div class="guide">
    {{ check.required.length - check.missing.length }} of {{ check.required.length }}
    <button
      :disabled="check.missing.length === 0"
      @click="form.focusNext({ required: true, empty: true, wrap: true })"
    >
      Next
    </button>
    <FinishButton />
  </div>
</template>
