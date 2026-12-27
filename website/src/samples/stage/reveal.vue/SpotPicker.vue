<script setup lang="ts">
import { onMounted } from 'vue';
import { useStage } from '@embedpdf/vue/stage';
import { SPOTS } from './spots';

const active = defineModel<number>('active', { required: true });

const stage = useStage();

function reveal(index: number) {
  const spot = SPOTS[index];
  // The box spans the view and lands in the middle of it.
  stage.reveal(spot.page, { rect: spot.rect, zoom: 'fit-width', align: { y: 'center' } });
  active.value = index;
}

// Open on the first spot.
onMounted(() => {
  stage.reveal(SPOTS[0].page, { rect: SPOTS[0].rect, zoom: 'fit-width', align: { y: 'center' } });
});
</script>

<template>
  <div class="toolbar">
    <button
      v-for="(spot, index) in SPOTS"
      :key="spot.label"
      type="button"
      class="button"
      :aria-pressed="index === active"
      @click="reveal(index)"
    >
      {{ spot.label }}
    </button>
  </div>
</template>
