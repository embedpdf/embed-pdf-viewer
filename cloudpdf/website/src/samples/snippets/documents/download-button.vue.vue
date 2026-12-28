<script setup lang="ts">
import { useDocuments } from '@embedpdf/vue/runtime';

const documents = useDocuments();
</script>

<template>
  <button @click="documents.save()">Download</button>
</template>
