<script setup lang="ts">
import { computed, shallowRef } from 'vue';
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
  opensLinks: false,
});
/** The viewer's own props: `opensLinks` is the page's. */
const viewerProps = computed(() => {
  const { opensLinks: _opensLinks, ...rest } = props.value;
  return rest;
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
/** An `openUri` that says the tag it was made with. */
const openUriSaying = (said: string) => (uri: string) => record.opened.push(`${said} ${uri}`);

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
       is connected by the latest, and so is `:open-uri` a new function. `:commands` is a new array on every render: read once, so its
       change is ignored, with a warning. -->
  <PDFViewer
    v-bind="{ ...viewerProps, onPanelResize }"
    :data-renders="renders"
    :sync="syncSaying(tag)"
    :open-uri="props.opensLinks ? openUriSaying(tag) : undefined"
    :commands="[{ id: 'acme:hello', label: 'Hello', run: () => {} }]"
    style="height: 100vh; display: block"
    @ready="(viewer) => record.viewers.push(viewer)"
  />
</template>
