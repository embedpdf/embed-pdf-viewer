<script setup lang="ts">
import { computed } from 'vue';
import { usePageList } from '@embedpdf/vue/runtime';
import type { PageDestination, PageInfo } from '@embedpdf/vue/runtime';
import { useStage, useStageState } from '@embedpdf/vue/stage';

const stage = useStage();
const pages = usePageList();
const { zoomLevel, currentPageIndex } = useStageState();

// A short table of contents. Each entry is a destination, as a bookmark or a link gives one.
const contentsOf = (list: readonly PageInfo[]) =>
  [
    // The title in the top-left corner, at 100%.
    { label: 'Title', destination: { kind: 'xyz', page: list[0].ref, x: 40, y: 120, zoom: 1 } },
    // The quote, filling the view.
    {
      label: 'Quote',
      destination: { kind: 'fitR', page: list[1].ref, x: 310, y: 473, width: 262, height: 123 },
    },
    // The page's full width, from the first row of the timeline.
    { label: 'Timeline', destination: { kind: 'fitH', page: list[2].ref, y: 242 } },
    // The whole page, since it's one diagram.
    { label: 'Workflows', destination: { kind: 'fit', page: list[3].ref } },
  ] satisfies { label: string; destination: PageDestination }[];
const contents = computed(() => contentsOf(pages.value));
</script>

<template>
  <div class="toolbar">
    <button
      v-for="{ label, destination } in contents"
      :key="label"
      type="button"
      class="button"
      @click="stage.goToDestination(destination)"
    >
      {{ label }} <code>{{ destination.kind }}</code>
    </button>
    <output class="badge">
      page <strong>{{ currentPageIndex + 1 }}</strong> ·
      <strong>{{ Math.round(zoomLevel * 100) }}%</strong>
    </output>
  </div>
</template>
