<script lang="ts">
  import { onMount } from 'svelte';
  import { useStage } from '@embedpdf/svelte/stage';
  import { SPOTS } from './spots';

  let { active = $bindable() }: { active: number } = $props();

  const stage = useStage();

  function reveal(index: number) {
    const spot = SPOTS[index];
    // The box spans the view and lands in the middle of it.
    stage.reveal(spot.page, { rect: spot.rect, zoom: 'fit-width', align: { y: 'center' } });
    active = index;
  }

  // Open on the first spot.
  onMount(() => {
    stage.reveal(SPOTS[0].page, { rect: SPOTS[0].rect, zoom: 'fit-width', align: { y: 'center' } });
  });
</script>

<div class="toolbar">
  {#each SPOTS as spot, index (spot.label)}
    <button
      type="button"
      class="button"
      aria-pressed={index === active}
      onclick={() => reveal(index)}
    >
      {spot.label}
    </button>
  {/each}
</div>
