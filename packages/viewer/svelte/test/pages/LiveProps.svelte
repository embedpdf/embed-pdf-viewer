<!-- The viewer with live props the test changes through the page's record. -->
<script lang="ts">
  import {
    PDFViewer,
    clientSync,
    type HostPrinter,
    type PickFileRequest,
    type PanelResizeEvent,
  } from '@embedpdf/viewer-svelte';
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
    saves: false,
  });
  /** The viewer's own props: `opensLinks` and `saves` are the page's. */
  const live = $derived.by(() => {
    const { opensLinks: _opensLinks, saves: _saves, ...rest } = page;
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

  /** A new function for each tag: each save calls the latest one. */
  const saveFileAs = (said: string) => (file: File) => record.saved.push(`${said} ${file.name}`);

  /** A new function for each tag, which picks nothing: each time calls the latest one. */
  const pickFileAs =
    (said: string) =>
    ({ kind }: PickFileRequest) => {
      record.saved.push(`${said} picks ${kind}`);
      return null;
    };

  /** A new function for each tag: each message calls the latest one. */
  const alertAs = (said: string) => (message: string) =>
    record.saved.push(`${said} says ${message}`);

  /** A new printer for each tag: each print uses the latest one. */
  const printerAs = (said: string): HostPrinter => ({
    stage: async (_sheets, { name }) => ({
      print: async () => void record.saved.push(`${said} print ${name}`),
      destroy: () => {},
    }),
  });
</script>

<!-- A new `commands` array whenever `label` changes: read once, so its change is ignored, with a
     warning. -->
<PDFViewer
  {...live}
  sync={syncAs(tag)}
  openUri={page.opensLinks ? openUriAs(tag) : undefined}
  saveFile={page.saves ? saveFileAs(tag) : undefined}
  pickFile={page.saves ? pickFileAs(tag) : undefined}
  alert={page.saves ? alertAs(tag) : undefined}
  printer={page.saves ? printerAs(tag) : undefined}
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
