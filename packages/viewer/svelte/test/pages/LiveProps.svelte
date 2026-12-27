<!-- The viewer with live props the test changes through the page's record. -->
<script lang="ts">
  import { PDFViewer, clientSync, type PanelResizeEvent } from '@embedpdf/viewer-svelte';
  import type { LiveConfig, LivePropsRecord } from './live-props';

  let { record }: { record: LivePropsRecord } = $props();

  let page = $state.raw<LiveConfig>({
    src: '/sample.pdf',
    theme: 'light',
    locale: 'en',
    features: {},
    disable: [],
    readOnly: false,
    appState: { approved: false },
    opensLinks: false,
  });
  /** The viewer's own props: `opensLinks` is the page's. */
  const live = $derived.by(() => {
    const { opensLinks: _opensLinks, ...rest } = page;
    return rest;
  });
  let tag = $state('first');
  let label = $state('Hello');
  // The test drives the page through its record.
  $effect.pre(() => {
    record.set = (next) => (page = { ...page, ...next });
    record.setTag = (next) => (tag = next);
    record.rerender = () => (label = `${label}!`);
  });

  /** A new function for each tag: the viewer calls the latest one. */
  const resizedAs = (said: string) => (event: PanelResizeEvent) =>
    record.resized.push(`${said} ${event.id} ${event.width}`);

  /** A new connection for each tag: each document that opens is connected by the latest one. */
  const syncAs = (said: string) =>
    clientSync(({ id }) => void record.connected.push(`${said} ${id}`));

  /** A new function for each tag: each link calls the latest one. */
  const openUriAs = (said: string) => (uri: string) => record.opened.push(`${said} ${uri}`);
</script>

<!-- A new `commands` array whenever `label` changes: read once, so its change is ignored, with a
     warning. -->
<PDFViewer
  {...live}
  sync={syncAs(tag)}
  openUri={page.opensLinks ? openUriAs(tag) : undefined}
  commands={[
    { id: 'acme:hello', label, run: () => {} },
    {
      id: 'acme:approve',
      label: 'Approve',
      active: ({ appState }) => (appState as LiveConfig['appState']).approved,
    },
  ]}
  style="height: 100vh; display: block"
  onready={(viewer) => record.viewers.push(viewer)}
  onpanelresize={resizedAs(tag)}
/>
