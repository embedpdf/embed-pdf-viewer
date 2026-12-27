<script setup lang="ts">
import { useActionsUiAdapter } from '@embedpdf/vue/actions';
import { toast } from './toast';

useActionsUiAdapter({ alert: (message) => toast(message) });
</script>

<template>
  <!-- your viewer -->
</template>
