<!-- What a settings panel shows for the selected field, and changes with `update()`. -->
<script setup lang="ts">
import { computed, watch } from 'vue';
import { useInteraction } from '@embedpdf/vue/interaction';
import { useAnnotation } from '@embedpdf/vue/annotation';
import { toFieldRef, useForm, useFormState } from '@embedpdf/vue/form';
import type { FormField, FormFieldSettings } from '@embedpdf/vue/form';

/** On load: design mode, with the name field selected. */
function useDesignForm() {
  const form = useForm();
  const annotation = useAnnotation();
  const interaction = useInteraction();
  const status = useFormState((state) => state.status);
  let started = false;

  watch(
    status,
    (current) => {
      if (current !== 'ready' || started) return;
      started = true;
      interaction.activateTool('form-edit');
      const widget = form.get(toFieldRef('name'))?.widgets[0]?.ref;
      if (widget) annotation.selection.select([widget]);
    },
    { immediate: true },
  );
}

useDesignForm();
const form = useForm();
const { selectedField: field } = useFormState();

/** A field's Placeholder setting, as the form describes it: `null` for a kind that shows none. */
function placeholderSettingOf(settings: FormFieldSettings | null) {
  for (const setting of settings?.properties ?? []) {
    if (setting.key === 'placeholder') return setting;
  }
  return null;
}

// A field whose box shows a placeholder has the setting, with the most characters it takes.
const placeholder = computed(() =>
  field.value ? placeholderSettingOf(form.getFieldSettings(field.value.ref)) : null,
);

function rename(field: FormField, event: FocusEvent) {
  const name = (event.target as HTMLInputElement).value.trim();
  if (name && name !== field.name) void form.update(field.ref, { name });
}
</script>

<template>
  <p v-if="!field" class="panel hint">Select a field on the page.</p>
  <div v-else class="panel">
    <label class="setting">
      Name
      <!-- Keyed by the field, so another field's panel starts from its own name. -->
      <input :key="field.name" class="input" :value="field.name" @blur="rename(field, $event)" />
    </label>
    <label class="setting">
      Tooltip
      <input
        :key="`${field.name}:tooltip`"
        class="input"
        :value="field.alternateName ?? ''"
        @blur="
          form.update(field.ref, {
            alternateName: ($event.target as HTMLInputElement).value || null,
          })
        "
      />
    </label>
    <label v-if="placeholder" class="setting">
      Placeholder
      <input
        :key="`${field.name}:placeholder`"
        class="input"
        :maxlength="placeholder.maxLength"
        :value="field.placeholder ?? ''"
        @blur="
          form.update(field.ref, {
            placeholder: ($event.target as HTMLInputElement).value.trim() || null,
          })
        "
      />
    </label>
    <label class="check">
      <input
        type="checkbox"
        :checked="field.required"
        @change="form.update(field.ref, { required: ($event.target as HTMLInputElement).checked })"
      />
      Required
    </label>
    <label class="check">
      <input
        type="checkbox"
        :checked="field.readOnly"
        @change="form.update(field.ref, { readOnly: ($event.target as HTMLInputElement).checked })"
      />
      Read-only
    </label>
    <button type="button" class="button" @click="form.delete(field.ref)">Remove the field</button>
  </div>
</template>
