<script lang="ts">
  import { useForm } from '@embedpdf/svelte/form';
  import Guide from './Guide.svelte';
  import { signers, type Person } from './people';
  import Prepare from './Prepare.svelte';

  let { person, onNext }: { person: Person; onNext: () => void } = $props();

  const form = useForm();

  // Tell the open document who its groups are.
  form.setGroups(signers);
</script>

<!-- The open document says what its user may do: it is the sender's while they may design it. -->
{#if form.canDesign()}
  <Prepare onDone={onNext} />
{:else if person !== 'sender'}
  <Guide {person} onHandOver={person === 'borrower' ? onNext : null} />
{/if}
