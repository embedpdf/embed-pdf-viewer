<script lang="ts">
  import { useDocuments } from '@embedpdf/svelte/runtime';

  const documents = useDocuments();
</script>

<button onclick={() => documents.save()}>Download</button>
