<script lang="ts">
  import { usePageList, type PageDestination, type PageInfo } from '@embedpdf/svelte/runtime';
  import { useStage, useStageState } from '@embedpdf/svelte/stage';

  // A short table of contents. Each entry is a destination, as a bookmark or a link gives one.
  const contentsOf = (pages: readonly PageInfo[]) =>
    [
      // The title in the top-left corner, at 100%.
      { label: 'Title', destination: { kind: 'xyz', page: pages[0].ref, x: 40, y: 120, zoom: 1 } },
      // The quote, filling the view.
      {
        label: 'Quote',
        destination: { kind: 'fitR', page: pages[1].ref, x: 310, y: 473, width: 262, height: 123 },
      },
      // The page's full width, from the first row of the timeline.
      { label: 'Timeline', destination: { kind: 'fitH', page: pages[2].ref, y: 242 } },
      // The whole page, since it's one diagram.
      { label: 'Workflows', destination: { kind: 'fit', page: pages[3].ref } },
    ] satisfies { label: string; destination: PageDestination }[];

  const stage = useStage();
  const pages = usePageList();
  const state = useStageState();
</script>

<div class="toolbar">
  {#each contentsOf(pages.current) as { label, destination } (label)}
    <button type="button" class="button" onclick={() => stage.goToDestination(destination)}>
      {label} <code>{destination.kind}</code>
    </button>
  {/each}
  <output class="badge">
    page <strong>{state.currentPageIndex + 1}</strong> ·
    <strong>{Math.round(state.zoomLevel * 100)}%</strong>
  </output>
</div>
