<script setup lang="ts">
import { computed, watch } from 'vue';
import { toFieldRef, useForm, useFormState } from '@embedpdf/vue/form';

/** Fill in a name once the form is read, so one of its required fields is done. */
function useFilledInName() {
  const form = useForm();
  const status = useFormState((state) => state.status);
  let started = false;

  watch(
    status,
    (current) => {
      if (current !== 'ready' || started) return;
      started = true;
      void form.setValue(toFieldRef('name'), { value: 'Ada Lovelace' });
    },
    { immediate: true },
  );
}

const form = useForm();
const { fields } = useFormState();
useFilledInName();

// The required fields, and the ones still empty.
const check = computed(() => {
  void fields.value; // again when a field is filled in
  return form.validate();
});

// Submit: put the cursor in the first field the form still asks for.
function submit() {
  const first = check.value.missing[0];
  if (first) form.focus(first.ref);
}
</script>

<template>
  <div class="toolbar">
    <button type="button" class="button" @click="submit">Submit</button>
    <output :class="check.valid ? 'readout' : 'readout missing'">
      {{ check.required.length - check.missing.length }} of {{ check.required.length }} required
      fields filled in
    </output>
  </div>
</template>
