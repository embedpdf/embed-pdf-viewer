<!-- The rules for websites, changed while the app runs, and what happens when the link runs. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import {
    useActions,
    useActionsEvent,
    useActionsSettings,
    type ActionContext,
    type ActionOrigin,
    type ActionPolicyDecision,
    type PdfActionTree,
  } from '@embedpdf/svelte/actions';

  // A link to a website, as a PDF carries it: what readActionTree() reads from a link.
  const websiteLink: PdfActionTree = {
    root: {
      type: 'uri',
      subtype: 'URI',
      uri: 'https://www.w3.org/TR/WCAG22/',
      isMap: false,
      next: [],
    },
    incomplete: false,
    warnings: [],
  };

  // The three ways an action can start, each as the context it runs with.
  const STARTS: ReadonlyArray<{ label: string; context: ActionContext }> = [
    {
      label: 'A click',
      context: { origin: 'user', source: { kind: 'api' }, event: { type: 'activate' } },
    },
    {
      label: 'The pointer over it',
      context: {
        origin: 'hover',
        source: { kind: 'api' },
        event: { type: 'annotation', event: 'cursorEnter' },
      },
    },
    {
      label: 'The document opening',
      context: {
        origin: 'lifecycle',
        source: { kind: 'api' },
        event: { type: 'document', event: 'open' },
      },
    },
  ];
  const RULES: readonly ActionPolicyDecision[] = ['allow', 'adapter', 'report', 'block'];

  let { log, note }: { log: string[]; note: (line: string) => void } = $props();

  const actions = useActions();
  const rules = useActionsSettings((settings) => settings.policy.uri);
  useActionsEvent(
    (capability) => capability.onDiagnosticReported,
    ({ code, action }) => note(`The ${action} action was not run: ${code}`),
  );

  const run = (context: ActionContext) => actions.execute(websiteLink, context);
  const setRule = (origin: ActionOrigin, rule: ActionPolicyDecision) =>
    actions.updateSettings({ policy: { uri: { [origin]: rule } } });

  // One click on load, so the log shows what a click does.
  onMount(() => {
    void run(STARTS[0].context);
  });
</script>

<section class="panel">
  <ul class="starts">
    {#each STARTS as { label, context } (context.origin)}
      <li class="start">
        <span class="start-label">
          {label} <code>{context.origin}</code>
        </span>
        <select
          class="field"
          aria-label="The rule for {context.origin}"
          value={rules.current[context.origin]}
          onchange={(event) =>
            setRule(context.origin, event.currentTarget.value as ActionPolicyDecision)}
        >
          {#each RULES as rule (rule)}
            <option value={rule}>{rule}</option>
          {/each}
        </select>
        <button type="button" class="button" onclick={() => run(context)}>Run the link</button>
      </li>
    {/each}
  </ul>
  <div class="footer">
    <ol class="log" aria-live="polite">
      {#each log as line, index (log.length - index)}
        <li>{line}</li>
      {/each}
    </ol>
    <button type="button" class="button" onclick={() => actions.resetSettings()}>
      Back to the registered rules
    </button>
  </div>
</section>
