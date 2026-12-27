<script lang="ts" module>
  import { DocumentGate, Viewer, type OpenInput } from '@embedpdf/svelte/runtime';
  import { actionsPlugin } from '@embedpdf/svelte/actions';
  import { cloudEngine } from '@cloudpdf/engine';
  import WebsiteRules from './WebsiteRules.svelte';

  import '../rules.css';

  const engine = cloudEngine();
  // Websites open only on a click, as the page's example registers it.
  const plugins = [
    actionsPlugin({
      policy: { uri: { user: 'adapter', hover: 'block', lifecycle: 'block' } },
    }),
  ];

  const links: OpenInput = { kind: 'grant', grant: 'shr_xs-9Y5qwuYrJ2BKtWzuo_2xy' };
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
