<!-- The guide: how much is left, the way to the next field, and Finish. It is drawn from what
     the plugins say: `validate()`, `focusNext()`, `canFinish()` and `finish()`. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useForm, useFormState } from '@embedpdf/vue/form';
import type { FormField } from '@embedpdf/vue/form';
import { useSignature, useSignatureState } from '@embedpdf/vue/signature';
import type { SignatureVerdict } from '@embedpdf/vue/signature';
import { keys, people, signers, type Signer } from './people';

// The last signer hands the form over to no one.
const props = defineProps<{ person: Signer; last: boolean }>();
const emit = defineEmits<{ handOver: [] }>();

const form = useForm();
const signature = useSignature();
const { fields } = useFormState();
const { busy, signatures } = useSignatureState();
const agreed = ref(false);
const problems = ref<string[]>([]);

// The signer starts: the app fills in what it knows, their name and today's date.
onMounted(() => void form.prefill());

// What Finish said is left stands until the form changes.
watch(fields, () => (problems.value = []));

const check = computed(() => {
  void fields.value; // again when a field is filled in
  return form.validate();
});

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

// Consent is your app's: ask before you call `finish()`. It checks the signer's fields,
// writes the day of signing, and signs with the mark that is in the signature field.
const finish = async () => {
  const result = await signature.finish({
    signingKey: () => keys[props.person],
    signer: { reason: 'I agree to the terms of this loan' },
  });
  if (result.status === 'signed') {
    problems.value = [];
    return;
  }
  problems.value = [
    ...result.missing.map(nameOf),
    ...result.invalid.map(({ field, message }) => `${nameOf(field)}: ${message ?? 'not valid'}`),
  ];
  form.focus((result.missing[0] ?? result.invalid[0]!.field).ref);
};
</script>

<template>
  <!-- Nothing left for this person to sign: they finished, and their fields are final. -->
  <div v-if="!signature.canFinish()" class="toolbar">
    <output class="readout">
      {{ signatures.map((each) => whoSigned(each.verdict)).join(' · ') }}
    </output>
    <button v-if="!last" type="button" class="button" @click="emit('handOver')">
      Hand over to Ada Lovelace
    </button>
  </div>
  <div v-else class="toolbar">
    <span class="legend">
      <i
        class="swatch"
        :style="{ background: signers.find((each) => each.id === person)?.color }"
      />{{ people[person].name }}
    </span>
    <output class="readout">
      {{ `${check.required.length - check.missing.length} of ${check.required.length} filled in` }}
    </output>
    <button
      type="button"
      class="button"
      :disabled="check.missing.length === 0"
      @click="form.focusNext({ required: true, empty: true, wrap: true })"
    >
      Next
    </button>
    <span class="divider" />
    <label class="consent">
      <input v-model="agreed" type="checkbox" />
      I agree to sign electronically
    </label>
    <button type="button" class="button" :disabled="!agreed || busy" @click="finish">Finish</button>
    <output v-if="problems.length > 0" class="problems">
      Still to do: {{ problems.join(', ') }}
    </output>
  </div>
</template>
