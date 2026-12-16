<!-- The viewer with live props the test changes through the page's record. -->
<script lang="ts">
  import { PDFViewer, clientSync, type PanelResizeEvent } from '@embedpdf/viewer-svelte';
  import type { LiveConfig, LivePropsRecord } from './live-props';

  let { record }: { record: LivePropsRecord } = $props();

  let live = $state.raw<LiveConfig>({
    src: '/sample.pdf',
    theme: 'light',
    locale: 'en',
    features: {},
    disable: [],
    readOnly: false,
    appState: { approved: false },
  });
  let tag = $state('first');
  let label = $state('Hello');
  // The test drives the page through its record.
  $effect.pre(() => {
    record.set = (next) => (live = { ...live, ...next });
    record.setTag = (next) => (tag = next);
    record.rerender = () => (label = `${label}!`);
  });

  /** A new function for each tag: the viewer calls the latest one. */
  const resizedAs = (said: string) => (event: PanelResizeEvent) =>
    record.resized.push(`${said} ${event.id} ${event.width}`);

  /** A new connection for each tag: each document that opens is connected by the latest one. */
  const syncAs = (said: string) =>
    clientSync(({ id }) => void record.connected.push(`${said} ${id}`));
</script>

<!-- A new `commands` array whenever `label` changes: read once, so its change is ignored, with a
     warning. -->
<PDFViewer
  {...live}
  sync={syncAs(tag)}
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
