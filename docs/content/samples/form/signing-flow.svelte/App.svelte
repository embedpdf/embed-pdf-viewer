<script lang="ts" module>
  import { DocumentGate, Viewer, type OpenInput } from '@embedpdf/svelte/runtime';
  import { Stage, stagePlugin } from '@embedpdf/svelte/stage';
  import { RenderLayer, renderPlugin } from '@embedpdf/svelte/render';
  import { interactionPlugin } from '@embedpdf/svelte/interaction';
  import { FormLayer, formPlugin } from '@embedpdf/svelte/form';
  import { signaturePlugin } from '@embedpdf/svelte/signature';
  import { localEngine } from '@embedpdf/engine';
  import HandOver from './HandOver.svelte';
  import SignCard from './SignCard.svelte';
  import { keys, people, type Person } from './people';
  import Toolbar from './Toolbar.svelte';

  import '../signing-flow.css';

  const engine = localEngine();
  const plugins = [
    stagePlugin(),
    renderPlugin(),
    interactionPlugin(),
    formPlugin(),
    signaturePlugin({
      // A mark placed in a signature field is only drawn in: `finish()` seals, as the last step.
      mode: 'finish',
      // Trust the demo keys themselves, so their signatures check out as 'valid'.
      trust: {
        anchors: async () =>
          (await Promise.all([keys.borrower, keys.approver])).map((key) => key.certificate),
      },
    }),
  ];

  // [!doc-source loan]
  const loan = async (): Promise<OpenInput> => {
    const response = await fetch('https://www.embedpdf.com/pdfs/loan.pdf');
    return { kind: 'bytes', id: 'loan', bytes: new Uint8Array(await response.arrayBuffer()) };
  };
  // [!/doc-source]
</script>

<script lang="ts">
  let person = $state<Person>('sender');
  const next = () => (person = person === 'sender' ? 'borrower' : 'approver');
</script>

<Viewer
  {engine}
  {plugins}
  scope={people[person].scope}
  identity={people[person].identity}
  initialDocuments={[{ source: loan, name: 'equipment-loan.pdf' }]}
>
  <HandOver {person} />
  <DocumentGate>
    {#snippet fallback()}
      <p class="loading">Opening…</p>
    {/snippet}
    <Toolbar {person} onNext={next} />
    <Stage class="stage">
      <RenderLayer />
      <FormLayer />
      {#snippet overlay()}
        <SignCard />
      {/snippet}
    </Stage>
  </DocumentGate>
</Viewer>
