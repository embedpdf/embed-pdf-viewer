<script lang="ts">
  import { useForm, type FormValuesValidation } from '@embedpdf/svelte/form';

  // An order as a backend might send it: a quantity that is no number, a date that is no date.
  const ORDER = { 'billing.name': 'Ada Lovelace', 'invoice.license.qty': 'two', date: 'next week' };

  const form = useForm();
  let check = $state.raw<FormValuesValidation | null>(null);

  // importValues() writes the values as one change. It runs no field's own rule.
  async function importOrder() {
    await form.importValues(ORDER);
    check = null;
  }

  // Check every value against its field's own rules, and go to the first problem.
  async function checkValues() {
    const result = await form.validateValues();
    check = result;
    const first = result.missing[0] ?? result.invalid[0]?.field;
    if (first) form.focus(first.ref);
  }
</script>

<div class="toolbar">
  <button type="button" class="button" onclick={importOrder}>Import an order</button>
  <button type="button" class="button" onclick={checkValues}>Check the values</button>
</div>
{#if check === null}
  <output class="readout">Not checked yet</output>
{:else if check.valid}
  <output class="readout passed">Every value passes its field’s rules</output>
{:else}
  <ul class="problems">
    {#each check.missing as field (field.name)}
      <li><b>{field.name}</b>: the form asks for a value</li>
    {/each}
    {#each check.invalid as { field, message } (field.name)}
      <li><b>{field.name}</b>: {message ?? 'its rule refuses the value'}</li>
    {/each}
  </ul>
{/if}
