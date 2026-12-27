<script setup lang="ts">
import { Viewer, openExternalUri } from '@embedpdf/vue/runtime';
import { useRouter } from 'vue-router';
import { engine, plugins } from './pdf';

const APP = 'https://app.acme.com';
const router = useRouter();

const openUri = (uri: string) =>
  uri.startsWith(`${APP}/`) ? router.push(uri.slice(APP.length)) : openExternalUri(uri);
</script>

<template>
  <Viewer :engine="engine" :plugins="plugins" :open-uri="openUri">
    <!-- your pages -->
  </Viewer>
</template>
