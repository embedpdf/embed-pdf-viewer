<script setup lang="ts">
import { useSignatureState } from '@embedpdf/vue/signature';

const { signatures, validationFailed, verdictsPending } = useSignatureState();
</script>

<template>
  <ul>
    <li v-for="sig in signatures" :key="sig.fieldName">
      {{ sig.fieldName }}: {{ validationFailed ? 'Validation failed'
        : verdictsPending ? 'Checking…'
        : sig.verdict?.invalidationPredicted ? 'Invalid on save'
        : sig.verdict?.shownSummary ?? 'Checking…' }}
    </li>
  </ul>
</template>
