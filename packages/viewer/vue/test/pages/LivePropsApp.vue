<script setup lang="ts">
import { shallowRef } from 'vue';
import { PDFViewer, clientSync } from '@embedpdf/viewer-vue';
import type { PanelResizeEvent } from '@embedpdf/viewer-vue';

import type { LiveProps, LivePropsRecord } from './live-props';

const { record } = defineProps<{ record: LivePropsRecord }>();

const props = shallowRef<LiveProps>({
  src: '/sample.pdf',
  theme: 'light',
  locale: 'en',
  features: {},
  disable: [],
  readOnly: false,
});
const renders = shallowRef(0);
/** A handler that says the tag it was made with: a stale one would say an old tag. */
const resizeSaying =
  (tag: string) =>
  ({ id, width }: PanelResizeEvent) =>
    record.resized.push(`${tag} ${id} ${width}`);
const onPanelResize = shallowRef(resizeSaying('first'));
const tag = shallowRef('first');
/** A connection that says the tag it was made with. */
const syncSaying = (said: string) =>
  clientSync(({ id }) => void record.connected.push(`${said} ${id}`));

record.set = (next) => (props.value = { ...props.value, ...next });
record.setTag = (next) => {
  onPanelResize.value = resizeSaying(next);
  tag.value = next;
};
record.rerender = () => (renders.value += 1);
</script>

<template>
  <!-- The handler goes in with the props, as `v-bind="config"` gives it: a new function, not one
       the template keeps. `:sync` is a new connection on every render: each document that opens
       is connected by the latest. `:commands` is a new array on every render: read once, so its
       change is ignored, with a warning. -->
  <PDFViewer
    v-bind="{ ...props, onPanelResize }"
    :data-renders="renders"
    :sync="syncSaying(tag)"
    :commands="[{ id: 'acme:hello', label: 'Hello', run: () => {} }]"
    style="height: 100vh; display: block"
    @ready="(viewer) => record.viewers.push(viewer)"
  />
</template>
