<script setup lang="ts">
import { Viewer, browserPrinter } from '@embedpdf/vue/runtime';
import type { HostPrinter } from '@embedpdf/vue/runtime';
import { desktop } from './desktop'; // your app's own
import { engine, plugins } from './pdf';

const browser = browserPrinter();
const printer: HostPrinter = {
  ...browser, // pictures print as they do in the browser
  stagePdf: async (pdf, { name }) => ({
    print: () => desktop.printPdf(pdf, name),
    destroy: () => {},
  }),
};
</script>

<template>
  <Viewer :engine="engine" :plugins="plugins" :printer="printer">
    <!-- your pages -->
  </Viewer>
</template>
