<script lang="ts" module>
  import { DocumentGate, Viewer, type OpenInput } from '@embedpdf/svelte/runtime';
  import { actionsPlugin } from '@embedpdf/svelte/actions';
  import { localEngine } from '@embedpdf/engine';
  import WebsiteRules from './WebsiteRules.svelte';

  import '../rules.css';

  const engine = localEngine();
  // Websites open only on a click, as the page's example registers it.
  const plugins = [
    actionsPlugin({
      policy: { uri: { user: 'adapter', hover: 'block', lifecycle: 'block' } },
    }),
  ];

  // [!doc-source links]
  const links = async (): Promise<OpenInput> => {
    const response = await fetch('https://www.embedpdf.com/pdfs/links.pdf');
    return { kind: 'bytes', id: 'links', bytes: new Uint8Array(await response.arrayBuffer()) };
  };
  // [!/doc-source]
</script>

<script lang="ts">
  let log = $state<string[]>([]);
  const note = (line: string) => {
    log = [line, ...log].slice(0, 6);
  };
</script>

<!-- Instead of opening a tab, `openUri` notes the website. -->
<Viewer
  {engine}
  {plugins}
  initialDocuments={[{ source: links }]}
  openUri={(uri) => note(`Your openUri got ${uri}`)}
>
  <DocumentGate>
    {#snippet fallback()}
      <p class="loading">Loading…</p>
    {/snippet}
    <WebsiteRules {log} {note} />
  </DocumentGate>
</Viewer>
