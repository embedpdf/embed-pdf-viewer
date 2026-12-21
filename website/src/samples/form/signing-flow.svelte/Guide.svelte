<!--
  The guide: how much is left, the way to the next field, and Finish. It is drawn from what the
  plugins say: `validate()`, `focusNext()`, `canFinish()` and `finish()`.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { useForm, useFormState, type FormField } from '@embedpdf/svelte/form';
  import { useSignature, useSignatureState } from '@embedpdf/svelte/signature';
  import type { SignatureVerdict } from '@embedpdf/svelte/signature';
  import { keys, people, signers, type Signer } from './people';

  let { person, onHandOver }: { person: Signer; onHandOver: (() => void) | null } = $props();

  const form = useForm();
  const signature = useSignature();
  const fields = useFormState((state) => state.fields);
  const signatureState = useSignatureState();
  let agreed = $state(false);
  let problems = $state.raw<string[]>([]);
  // The signer's color, as the form shows their fields.
  const color = $derived(signers.find((each) => each.id === person)?.color);

  /** What a person reads a field as: its tooltip. */
  const nameOf = (field: FormField) => field.alternateName ?? field.name;

  // Who signed is the name in the certificate. It is "Signed by" only when the signature is valid
  // in the file as it was opened and in the file a download would give.
  const whoSigned = (verdict: SignatureVerdict | null) => {
    if (!verdict) return 'Signed, checking…';
    const valid = verdict.summary === 'valid' && verdict.persistedSummary === 'valid';
    const label = valid ? 'Signed by' : 'Certificate holder';
    const status = verdict.invalidationPredicted ? 'Invalid on save' : verdict.shownSummary;
    return `${label} ${verdict.signerName ?? 'unknown'}: ${status}`;
  };

  // The signer starts: the app fills in what it knows, their name and today's date.
  onMount(() => {
    void form.prefill();
  });

  // What Finish said is left stands until the form changes.
  $effect(() => {
    void fields.current;
    problems = [];
  });

  // The required fields, and the ones still empty.
  const check = $derived.by(() => {
    void fields.current; // again when a field is filled in
    return form.validate();
  });

  // Consent is your app's: ask before you call `finish()`. It checks the signer's fields,
  // writes the day of signing, and signs with the mark that is in the signature field.
  async function finish() {
    const result = await signature.finish({
      signingKey: () => keys[person],
      signer: { reason: 'I agree to the terms of this loan' },
    });
    if (result.status === 'signed') {
      problems = [];
      return;
    }
    problems = [
      ...result.missing.map(nameOf),
      ...result.invalid.map(({ field, message }) => `${nameOf(field)}: ${message ?? 'not valid'}`),
    ];
    form.focus((result.missing[0] ?? result.invalid[0]!.field).ref);
  }
</script>

{#if !signature.canFinish()}
  <!-- Nothing left for this person to sign: they finished, and their fields are final. -->
  <div class="toolbar">
    <output class="readout">
      {signatureState.signatures.map((each) => whoSigned(each.verdict)).join(' · ')}
    </output>
    {#if onHandOver}
      <button type="button" class="button" onclick={onHandOver}>Hand over to Ada Lovelace</button>
    {/if}
  </div>
{:else}
  <div class="toolbar">
    <span class="legend">
      <i class="swatch" style:background={color}></i>{people[person].name}
    </span>
    <output class="readout">
      {check.required.length - check.missing.length} of {check.required.length} filled in
    </output>
    <button
      type="button"
      class="button"
      disabled={check.missing.length === 0}
      onclick={() => form.focusNext({ required: true, empty: true, wrap: true })}
    >
      Next
    </button>
    <span class="divider"></span>
    <label class="consent">
      <input type="checkbox" bind:checked={agreed} />I agree to sign electronically
    </label>
    <button type="button" class="button" disabled={!agreed || signatureState.busy} onclick={finish}>
      Finish
    </button>
    {#if problems.length > 0}
      <output class="problems">Still to do: {problems.join(', ')}</output>
    {/if}
  </div>
{/if}
