<!-- A `<Viewer>` whose user and whose document a test changes together. -->
<script lang="ts">
  import type { AnyPlugin, Engine } from '@embedpdf/core';
  import { Viewer } from '../../src/runtime';
  import Opener from './Opener.svelte';

  let {
    engine,
    plugins,
    userId,
    id,
  }: {
    engine: Engine;
    plugins: AnyPlugin[];
    userId: string | null;
    id: string | null;
  } = $props();
</script>

<Viewer {engine} {plugins} identity={userId === null ? null : { userId }}>
  <Opener {id} />
</Viewer>
