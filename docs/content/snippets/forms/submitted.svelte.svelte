<script lang="ts">
  import { useFormEvent } from '@embedpdf/svelte/form';
  import { sendAnswers } from './api';

  useFormEvent(
    (form) => form.onSubmitted,
    ({ entries }) => sendAnswers(entries), // to your own server
  );
</script>
