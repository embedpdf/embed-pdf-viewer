<script setup lang="ts">
import { useFormEvent } from '@embedpdf/vue/form';
import { sendAnswers } from './api';

useFormEvent(
  (form) => form.onSubmitted,
  ({ entries }) => sendAnswers(entries), // to your own server
);
</script>
