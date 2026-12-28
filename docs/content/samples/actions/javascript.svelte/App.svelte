<script lang="ts" module>
  import { DocumentGate, Viewer, type OpenInput } from '@embedpdf/svelte/runtime';
  import { actionsPlugin } from '@embedpdf/svelte/actions';
  import { localEngine } from '@embedpdf/engine';
  import ScriptConsole from './ScriptConsole.svelte';

  import '../javascript.css';

  const engine = localEngine();
  // JavaScript on, and two fields scripts often ask for about the user.
  const plugins = [
    actionsPlugin({
      javascript: { enabled: true, identity: { name: 'Dana Smith', corporation: 'Acme' } },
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
  let output = $state<{ kind: 'alert' | 'error'; text: string }[]>([]);
  const show = (kind: 'alert' | 'error', text: string) => {
    output = [{ kind, text }, ...output].slice(0, 5);
  };
</script>

<!-- Instead of the browser's alert, a script's message is a line below it. -->
<Viewer
  {engine}
  {plugins}
  initialDocuments={[{ source: links }]}
  alert={(message) => show('alert', message)}
>
  <DocumentGate>
    {#snippet fallback()}
      <p class="loading">Loading…</p>
    {/snippet}
    <ScriptConsole {output} {show} />
  </DocumentGate>
</Viewer>
