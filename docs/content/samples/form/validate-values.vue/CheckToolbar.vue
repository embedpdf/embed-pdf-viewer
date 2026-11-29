<script setup lang="ts">
import { shallowRef } from 'vue';
import { useForm } from '@embedpdf/vue/form';
import type { FormValuesValidation } from '@embedpdf/vue/form';

// An order as a backend might send it: a quantity that is no number, a date that is no date.
const ORDER = { 'billing.name': 'Ada Lovelace', 'invoice.license.qty': 'two', date: 'next week' };

const form = useForm();
const check = shallowRef<FormValuesValidation | null>(null);

// importValues() writes the values as one change. It runs no field's own rule.
async function importOrder() {
  await form.importValues(ORDER);
  check.value = null;
}

// Check every value against its field's own rules, and go to the first problem.
async function checkValues() {
  const result = await form.validateValues();
  check.value = result;
  const first = result.missing[0] ?? result.invalid[0]?.field;
  if (first) form.focus(first.ref);
}
</script>

<template>
  <div class="toolbar">
    <button type="button" class="button" @click="importOrder">Import an order</button>
    <button type="button" class="button" @click="checkValues">Check the values</button>
  </div>
  <output v-if="check === null" class="readout">Not checked yet</output>
  <output v-else-if="check.valid" class="readout passed">
    Every value passes its field’s rules
  </output>
  <ul v-else class="problems">
    <li v-for="field in check.missing" :key="field.name">
      <b>{{ field.name }}</b
      >: the form asks for a value
    </li>
    <li v-for="{ field, message } in check.invalid" :key="field.name">
      <b>{{ field.name }}</b
      >: {{ message ?? 'its rule refuses the value' }}
    </li>
  </ul>
</template>
