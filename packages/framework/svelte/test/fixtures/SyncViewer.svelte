<!-- A `<Viewer>` whose `sync` is written inline, from a `room` a test changes. -->
<script lang="ts">
  import { clientSync } from '@embedpdf/core';
  import type { AnyPlugin, Engine, Kernel } from '@embedpdf/core';
  import { Viewer } from '../../src/runtime';

  let {
    engine,
    plugins,
    room,
    connected,
    onReady,
  }: {
    engine: Engine;
    plugins: AnyPlugin[];
    /** The room a document joins, or null for a viewer without sync. */
    room: string | null;
    connected: string[];
    onReady: (kernel: Kernel) => void;
  } = $props();

  // The room as it was when the connection was written: a later one needs a new connection.
  const connectTo =
    (joined: string) =>
    ({ id }: { id: string }) =>
      void connected.push(`${joined}: ${id}`);
</script>

<Viewer
  {engine}
  {plugins}
  sync={room === null ? undefined : clientSync(connectTo(room))}
  annotationNamePrefix={room === null ? undefined : 'dana:'}
  {onReady}
>
  <span data-testid="probe"></span>
</Viewer>
