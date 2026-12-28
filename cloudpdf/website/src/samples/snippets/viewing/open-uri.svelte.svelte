<script lang="ts">
  import { goto } from '$app/navigation';
  import { Viewer, openExternalUri } from '@embedpdf/svelte/runtime';
  import { engine, plugins } from './pdf';

  const APP = 'https://app.acme.com';

  const openUri = (uri: string) =>
    uri.startsWith(`${APP}/`) ? goto(uri.slice(APP.length)) : openExternalUri(uri);
</script>

<Viewer {engine} {plugins} {openUri}>
  <!-- your pages -->
</Viewer>
