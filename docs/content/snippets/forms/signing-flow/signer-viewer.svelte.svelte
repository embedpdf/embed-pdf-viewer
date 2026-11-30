<script lang="ts">
  import { FormLayer } from '@embedpdf/svelte/form';
  import { RenderLayer } from '@embedpdf/svelte/render';
  import { DocumentGate, Viewer } from '@embedpdf/svelte/runtime';
  import { Stage } from '@embedpdf/svelte/stage';
  import Guide from './guide.svelte';
  import NextTag from './next-tag.svelte';
  import { contract, engine, plugins } from './setup';
</script>

<Viewer
  {engine}
  {plugins}
  identity={{ userId: 'u_381', displayName: 'Dana Smith', email: 'dana@example.com' }}
  scope={[
    'doc.open',
    'doc.render',
    'doc.forms.read',
    'fields:fill:group=buyer',
    'fields:sign:group=buyer',
  ]}
  initialDocuments={[{ source: contract }]}
>
  <DocumentGate>
    <Guide />
    <Stage>
      <RenderLayer />
      <FormLayer />
      {#snippet overlay()}
        <NextTag />
      {/snippet}
    </Stage>
  </DocumentGate>
</Viewer>
