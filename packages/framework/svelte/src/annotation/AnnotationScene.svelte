<!--
  An annotation's vector drawing, filling its frame: drawn upright in it, the frame turns it. The
  core computes the box and the painted scene; `@embedpdf/web` describes each scene node as one
  SVG element, so there is no per-kind logic and no bounds math here.
-->
<script lang="ts">
  import { MITER_LIMIT, scene, type RenderItem } from '@embedpdf/core-annotation';
  import { ghostOpacity, sceneViewBox, svgShapesOf } from '@embedpdf/web';
  import SvgShapes from '../runtime/SvgShapes.svelte';

  let { item }: { item: RenderItem } = $props();

  // Nothing to draw until the annotation has area (the 0×0 drawing at the first press).
  const viewBox = $derived(sceneViewBox(item.box));
  const shapes = $derived(viewBox ? svgShapesOf(scene(item), { miterLimit: MITER_LIMIT }) : []);
</script>

{#if viewBox}
  <!-- A ghost is see-through as a whole, so its fill and stroke don't stack. -->
  <svg
    {viewBox}
    style:position="absolute"
    style:left="0"
    style:top="0"
    style:width="100%"
    style:height="100%"
    style:overflow="visible"
    style:pointer-events="none"
    style:opacity={item.source === 'ghost' ? ghostOpacity(item.ghostOpacity ?? 0.5) : undefined}
  >
    <SvgShapes {shapes} />
  </svg>
{/if}
