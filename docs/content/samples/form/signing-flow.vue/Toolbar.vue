<script setup lang="ts">
import { useForm } from '@embedpdf/vue/form';
import { signers, type Person } from './people';
import Guide from './Guide.vue';
import Prepare from './Prepare.vue';

defineProps<{ person: Person }>();
const emit = defineEmits<{ next: [] }>();

// The open document says what its user may do: it is the sender's while they may design it.
const form = useForm();

// Tell the open document who its groups are.
form.setGroups(signers);
</script>

<template>
  <Prepare v-if="form.canDesign()" @done="emit('next')" />
  <Guide
    v-else-if="person !== 'sender'"
    :person="person"
    :last="person === 'approver'"
    @hand-over="emit('next')"
  />
</template>
