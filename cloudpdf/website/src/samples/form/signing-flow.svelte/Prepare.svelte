<!--
  The sender's part, done in code so the example starts with the signers: the fields go onto the
  printed form, each in its signer's group. Building forms shows a sender doing it by hand.
-->
<script lang="ts">
  import { usePageList } from '@embedpdf/svelte/runtime';
  import { useForm } from '@embedpdf/svelte/form';
  import { fieldsOn } from './people';

  let { onDone }: { onDone: () => void } = $props();

  const form = useForm();
  const pages = usePageList();
  let started = false;

  $effect(() => {
    const page = pages.current[0]?.ref; // the printed form
    if (!page || started) return;
    started = true;
    void (async () => {
      for (const draft of fieldsOn(page)) await form.create(draft);
      onDone();
    })();
  });
</script>

<div class="toolbar">
  <output class="readout">The sender is placing the fields…</output>
</div>
