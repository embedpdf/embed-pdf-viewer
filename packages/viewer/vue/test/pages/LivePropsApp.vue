<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import { PDFViewer, clientSync } from '@embedpdf/viewer-vue';
import type { HostPrinter, PanelResizeEvent, PickFileRequest } from '@embedpdf/viewer-vue';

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
  saves: false,
});
/** The viewer's own props: `opensLinks` and `saves` are the page's. */
const viewerProps = computed(() => {
  const { opensLinks: _opensLinks, saves: _saves, ...rest } = props.value;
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
/** A `saveFile` that says the tag it was made with. */
const saveFileSaying = (said: string) => (file: File) => record.saved.push(`${said} ${file.name}`);
/** A `pickFile` that says the tag it was made with, and picks nothing. */
const pickFileSaying =
  (said: string) =>
  ({ kind }: PickFileRequest) => {
    record.saved.push(`${said} picks ${kind}`);
    return null;
  };
/** An `alert` that says the tag it was made with. */
const alertSaying = (said: string) => (message: string) =>
  record.saved.push(`${said} says ${message}`);
/** A printer that says the tag it was made with. */
const printerSaying = (said: string): HostPrinter => ({
  stage: async (_sheets, { name }) => ({
    print: async () => void record.saved.push(`${said} print ${name}`),
    destroy: () => {},
  }),
});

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
       is connected by the latest, and so are `:open-uri`, `:save-file`, `:pick-file` and
       `:printer` new.
       `:commands` is a new array on every render: read once, so its change is ignored, with a
       warning. -->
  <PDFViewer
    v-bind="{ ...viewerProps, onPanelResize }"
    :data-renders="renders"
    :sync="syncSaying(tag)"
    :open-uri="props.opensLinks ? openUriSaying(tag) : undefined"
    :save-file="props.saves ? saveFileSaying(tag) : undefined"
    :pick-file="props.saves ? pickFileSaying(tag) : undefined"
    :alert="props.saves ? alertSaying(tag) : undefined"
    :printer="props.saves ? printerSaying(tag) : undefined"
    :commands="[{ id: 'acme:hello', label: 'Hello', run: () => {} }]"
    style="height: 100vh; display: block"
    @ready="(viewer) => record.viewers.push(viewer)"
  />
</template>
