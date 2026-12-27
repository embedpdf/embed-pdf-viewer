<script lang="ts" module>
  import { DocumentGate, Viewer, openExternalUri, type OpenInput } from '@embedpdf/svelte/runtime';
  import { Stage, stagePlugin } from '@embedpdf/svelte/stage';
  import { RenderLayer, renderPlugin } from '@embedpdf/svelte/render';
  import { interactionPlugin } from '@embedpdf/svelte/interaction';
  import { actionsPlugin } from '@embedpdf/svelte/actions';
  import { LinkLayer, linkPlugin } from '@embedpdf/svelte/link';
  import { localEngine } from '@embedpdf/engine';
  import OpenPrompt from './OpenPrompt.svelte';

  import '../ask-first.css';

  const engine = localEngine();
  // The actions plugin runs a link that names a viewer command, such as the footer's Next.
  const plugins = [
    stagePlugin(),
    renderPlugin(),
    interactionPlugin(),
    actionsPlugin(),
    linkPlugin(),
  ];

  // [!doc-source links]
  const links = async (): Promise<OpenInput> => {
    const response = await fetch('https://www.embedpdf.com/pdfs/links.pdf');
    return { kind: 'bytes', id: 'links', bytes: new Uint8Array(await response.arrayBuffer()) };
  };
  // [!/doc-source]
</script>

<script lang="ts">
  // The website the document wants to open, while the user decides.
  let asking = $state<string | null>(null);

  function answer(open: boolean) {
    // The viewer's own way to open a website: a new tab.
    if (open && asking) openExternalUri(asking);
    asking = null;
  }
</script>

<Viewer {engine} {plugins} initialDocuments={[{ source: links }]} openUri={(uri) => (asking = uri)}>
  <DocumentGate>
    {#snippet fallback()}
      <p class="loading">Loading…</p>
    {/snippet}
    <p class="hint">Click a link to a website: your app asks before it opens.</p>
    <div class="pages">
      <Stage class="stage">
        <RenderLayer />
        <LinkLayer />
      </Stage>
      {#if asking}
        <OpenPrompt uri={asking} onanswer={answer} />
      {/if}
    </div>
  </DocumentGate>
</Viewer>
