<!-- Opens the document its `id` names, in an effect. -->
<script lang="ts">
  import { useDocuments } from '../../src/runtime';
  import { bytesInput } from './counter-plugin';

  let { id }: { id: string | null } = $props();

  const documents = useDocuments();
  $effect(() => {
    if (id !== null) void documents.open(bytesInput(id));
  });
</script>

<span data-testid="probe"></span>
