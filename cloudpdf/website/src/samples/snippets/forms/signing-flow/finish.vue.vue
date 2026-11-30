<!-- finish.vue -->
<script setup lang="ts">
import { useForm } from '@embedpdf/vue/form';
import { useSignature, useSignatureState } from '@embedpdf/vue/signature';
import { askConsent, showProblems } from './dialogs'; // your own

const form = useForm();
const signature = useSignature();
const { busy } = useSignatureState();

async function finish() {
  if (!(await askConsent())) return;

  const result = await signature.finish();
  if (result.status === 'incomplete') {
    showProblems(result.missing, result.invalid);
    const first = result.missing[0] ?? result.invalid[0]?.field;
    if (first) form.focus(first.ref);
  }
}
</script>

<template>
  <!-- Nothing here is this person's to sign, or they finished already. -->
  <button v-if="signature.canFinish()" :disabled="busy" @click="finish">Finish</button>
</template>
