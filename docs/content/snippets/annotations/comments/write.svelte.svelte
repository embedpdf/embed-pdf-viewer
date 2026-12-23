<script lang="ts">
  import { tick } from 'svelte';
  import { useAnnotationEvent, useComments, type AnnotationRef } from '@embedpdf/svelte/annotation';

  const comments = useComments();
  let note = $state.raw<AnnotationRef | null>(null);
  let text = $state('');
  let box = $state<HTMLInputElement>();

  useAnnotationEvent(
    (annotation) => annotation.comments.onTextRequested,
    async ({ ref }) => {
      note = ref;
      text = '';
      await tick();
      box?.focus();
    },
  );

  function send(event: SubmitEvent) {
    event.preventDefault();
    if (note) comments.setText(note, text);
    note = null;
  }
</script>

{#if note}
  <form onsubmit={send}>
    <input bind:this={box} bind:value={text} placeholder="Add a comment…" />
  </form>
{/if}
