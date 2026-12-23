<!--
  The render plugin's own picture of a page (what <RenderLayer> draws while no other plugin
  paints it), as two planes:

  - the base plane: one whole-page image at the plugin's resolved render points (the exact
    settled demand capped at the pixel budget on a local engine, the advertised ladder on a
    cloud deployment). Always there; the instant backdrop.
  - the tile plane: the plugin's paint plan above it, which engages only when the view wants
    more pixels than the base may spend. A thumbnail-sized demand engages nothing.

  The layer only paints: every decision (which pixels, when, what to keep) is the render
  plugin's. Anything mid-gesture is scaled by CSS until the plugin hands down new pixels.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { RenderToken, type OpenPictureReport } from '@embedpdf/plugin-render/contract/host';
  import { partsDrawnTwice, pictureLayerOptionsOf, whenPresented } from '@embedpdf/web';
  import { devWarn } from '../runtime/dev';
  import { usePage } from '../runtime/page';
  import { usePaintedParts } from '../runtime/page-layers.svelte';
  import { useOptionalCapability, useOptionalSelector } from '../runtime/readers.svelte';
  import type { RenderLayerProps } from './props';
  import TilePlane from './TilePlane.svelte';

  let { annotations, formFields, tiles = true, thumbnail = false }: RenderLayerProps = $props();

  const page = usePage();
  // The layer is a host of the render plugin: it paints conformed sources and drives a view's
  // tile demand. The host lens is the same runtime token, typed wider.
  const render = useOptionalCapability(RenderToken);
  // The same object until a setting it reads changes.
  const settings = useOptionalSelector(
    RenderToken,
    (renderer) => renderer.getPaintSettings(),
    null,
  );

  const painted = usePaintedParts(() => page.ref);
  const may = useOptionalSelector(RenderToken, (renderer) => renderer.getLayerRights(), null);
  const parts = $derived({ annotations, formFields });
  /** The parts the picture draws; `null` until the page's layers have said what they paint. */
  const layers = $derived(
    painted.current && may.current
      ? pictureLayerOptionsOf(painted.current, parts, may.current)
      : null,
  );
  $effect(() => {
    if (painted.current && partsDrawnTwice(painted.current, parts).length > 0) {
      devWarn(
        'render-layer-draws-what-a-layer-paints',
        '<RenderLayer annotations> or <RenderLayer formFields> draws what an <AnnotationLayer> ' +
          'or a <FormLayer> on the page paints too, so it shows twice. Leave the prop out: the ' +
          'picture leaves out what a layer paints.',
      );
    }
  });

  // The raster's identity: its conformed width, the parts it draws and the epoch. Under a
  // ladder it moves only at rung crossings; on a local engine it follows the demand up to the
  // budget, so the deep-zoom backdrop never fetches again.
  const sourceKey = useOptionalSelector(
    RenderToken,
    (renderer) =>
      layers
        ? renderer.getSourceKey(page.ref, {
            scale: page.transform.renderScale,
            ...(thumbnail ? { thumbnail: true } : {}),
            ...layers,
          })
        : null,
    null,
  );

  let image: HTMLImageElement | undefined;
  // Svelte clones its markup from a <template>, and Chrome paints a cloned <img> with no source
  // as a broken image, `alt=""` or not: the image is hidden until it has its first source.
  let sourced = $state(false);

  // Which page and which view the layer reports on: the page context is a new value whenever the
  // camera changes it, and these change only when the page or the view does.
  const pageRef = $derived(page.ref);
  const viewId = $derived(page.view);
  /** The open report on this page, for the fetch to say it failed. */
  let report: OpenPictureReport | null = null;

  // The page is loading in this view until the base picture is on screen; the tiles only sharpen.
  $effect(() => {
    const renderer = render.current;
    const ref = pageRef;
    const view = viewId;
    const element = image;
    if (!renderer || !element) return;
    const opened = untrack(() => renderer.reportPicture(view, ref));
    report = opened;
    const stop = whenPresented(element, () => opened.shown());
    return () => {
      stop();
      opened.close();
      if (report === opened) report = null;
    };
  });

  $effect(() => {
    const renderer = render.current;
    const key = sourceKey.current;
    // The derived ref, not the page context: the camera moving is no new picture to fetch.
    const ref = pageRef;
    const drawn = layers;
    if (!renderer || key === null || !drawn) return;
    const controller = new AbortController();
    let revoke: (() => void) | undefined;
    // Any scale that maps to this key gives this key's request: the plugin conforms it.
    const options = untrack(() => ({
      scale: page.transform.renderScale,
      ...(thumbnail ? { thumbnail: true } : {}),
      ...drawn,
      view: page.view,
    }));
    void (async () => {
      try {
        const raster = await renderer.renderSource(ref, { ...options, signal: controller.signal });
        const objectUrl = await raster.objectUrl().abortWith(controller.signal);
        if (controller.signal.aborted) {
          objectUrl.revoke();
          return;
        }
        revoke = objectUrl.revoke;
        // The source is set on a stable element: the browser keeps the old picture until the new
        // one decodes, and never asks for the old URL again, so revoking it on cleanup is safe.
        if (image) {
          image.src = objectUrl.url;
          sourced = true;
        }
      } catch (error) {
        // Cancelled (the camera moved, the layer unmounted), or the render failed: the page
        // can't show.
        if (!controller.signal.aborted) report?.failed(error);
      }
    })();
    return () => {
      controller.abort();
      revoke?.();
    };
  });
</script>

<img
  bind:this={image}
  alt=""
  draggable="false"
  style:position="absolute"
  style:inset="0"
  style:width="100%"
  style:height="100%"
  style:pointer-events="none"
  style:visibility={sourced ? null : 'hidden'}
/>
{#if tiles && !thumbnail && settings.current?.tiles && layers}
  <TilePlane {layers} />
{/if}
