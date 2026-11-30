<script lang="ts">
  import { untrack } from 'svelte';
  import { toFieldRef, useForm, useFormState } from '@embedpdf/svelte/form';

  const form = useForm();
  const formState = useFormState();

  // The required fields, and the ones still empty.
  const check = $derived.by(() => {
    void formState.fields; // again when a field is filled in
    return form.validate();
  });

  // Submit: put the cursor in the first field the form still asks for.
  function submit() {
    const first = check.missing[0];
    if (first) form.focus(first.ref);
  }

  // Fill in a name once the form is read, so one of its required fields is done.
  let started = false;
  $effect(() => {
    if (formState.status !== 'ready' || started) return;
    started = true;
    untrack(() => {
      void form.setValue(toFieldRef('name'), { value: 'Ada Lovelace' });
    });
  });
</script>

<div class="toolbar">
  <button type="button" class="button" onclick={submit}>Submit</button>
  <output class={check.valid ? 'readout' : 'readout missing'}>
    {check.required.length - check.missing.length} of {check.required.length} required fields filled in
  </output>
</div>
