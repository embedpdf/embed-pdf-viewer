<!--
  <Viewer>: owns the kernel. It creates and starts the kernel when it mounts
  (never on the server) and destroys it when it unmounts; the components inside
  read it through composables. `engine`, `plugins` and `initialDocuments` are
  read once; `identity`, `scope`, `sync`, `annotationNamePrefix`, `openUri`,
  `saveFile`, `pickFile`, `alert`, `printer`, `fetch`, `accent` and `page` are the
  viewer's settings and follow the props.
-->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef, toRaw, watch } from 'vue';
import {
  createAppFunctionsFollower,
  createKernel,
  createSyncFollower,
  isLocalEngine,
  viewerSettingsOf,
} from '@embedpdf/core';
import { browserClock, browserPlatform, browserPrinter, browserTextMeasurer } from '@embedpdf/web';
import type {
  AnyPlugin,
  Engine,
  EngineFactory,
  HostFetch,
  HostPrinter,
  Alert,
  Identity,
  InitialDocument,
  Kernel,
  OpenUri,
  PickFile,
  SaveFile,
  ViewerPageSettings,
  ViewerSettings,
  ViewerSync,
} from '@embedpdf/core';
import { devWarn } from '../dev';
import { provideViewer } from './kernel';

const props = defineProps<{
  /**
   * The engine, as an instance or a function. An instance is borrowed: the
   * viewer uses it and never destroys it (a module-level `localEngine()`
   * shared by every viewer). A function is the viewer's own: it calls it when
   * it mounts and destroys the engine when it unmounts. Read once.
   */
  engine: Engine | EngineFactory;
  /** The plugins, created once next to the engine. Read once. */
  plugins: AnyPlugin[];
  /** Documents to open when the viewer starts, with optional tab names. Read once. */
  initialDocuments?: InitialDocument[];
  /**
   * Who the user is, for every document opened without an `identity` of its
   * own (which replaces this one). Documents opened after a change use the new
   * value; open ones keep theirs. With the cloud engine the document's token
   * decides, and a share link takes it as the visitor's answers to what the
   * link asks.
   * Left out or `null`: nobody.
   */
  identity?: Identity | null;
  /**
   * What the user may do, as permissions, in every document opened without a
   * `scope` of its own. Left out or `null`, they may do everything. Changes reach the
   * documents opened after them, as `identity`.
   */
  scope?: readonly string[] | null;
  /**
   * Annotation sync for every document opened without a `sync` of its own (which replaces
   * this one): `'client'` or `'server'` for the engine's order alone, or `clientSync(connect)`
   * or `serverSync(connect)` to connect each document to your transport as it opens. A new
   * connection at every render is fine: each document is connected by the `connect` given as
   * it started to open, and open documents keep their connection. Changing the order reaches
   * the documents opened after it. Left out or `null`: no sync.
   */
  sync?: ViewerSync;
  /**
   * What the names of new annotations start with, in every document opened without an
   * `annotationNamePrefix` of its own: one prefix per author, such as `dana:`. Left out or
   * `null`: no prefix.
   */
  annotationNamePrefix?: string | null;
  /** The color every part without a color of its own follows. CSS `--epdf-accent` wins over it. */
  accent?: string;
  /** How pages look: `background` before the picture arrives, and the `shadow` under each page. */
  page?: Partial<ViewerPageSettings>;
  /**
   * How a link in a document opens: your own function, in place of a new browser tab. It gets the
   * address, already checked (a website, an email address or a phone number), and
   * `{ documentId }`, during the user's click. A new function at every render is fine: each link
   * calls the latest one. `openExternalUri` is the viewer's own way, for the links you leave to
   * it. Left out or `null`: a new tab.
   */
  openUri?: OpenUri | null;
  /**
   * How the viewer saves a file: your own function, in place of a browser download. It gets the
   * `File`, and `{ kind, documentId }`: only `'document'` is the document itself, an
   * attachment or a snapshot comes from a document too. A promise is waited for; reject with an
   * `AbortError` when the user cancelled. A new function at every render is fine: each
   * save calls the latest one. `saveFile` is the viewer's
   * own way, for the files you leave to it. Left out or `null`: a download.
   */
  saveFile?: SaveFile | null;
  /**
   * How the viewer asks the user for a file: your own function, in place of the browser's file
   * dialog. It gets `{ kind, accept, documentId, tool }`: `kind` says what the file is for, such as
   * `'document'` for one to open and `'stamp'` for a picture to place, and `tool` which tool asks
   * and where the user clicked. Return the `File`, or `null` when the user picks none; a promise is
   * waited for. A new function at every render is fine: each time calls the latest one. `pickFile`
   * is the viewer's own way, for the files you leave to it. Left out or `null`: the file dialog.
   */
  pickFile?: PickFile | null;
  /**
   * How the viewer shows a message from the PDF: your own function, in place of the browser's
   * `alert()`. It gets the message, and `{ title, documentId }`. The PDF doesn't wait for it, so
   * keep messages in a list: a second one can come while the first still shows. Only for what
   * the PDF says (a script in it, or why its form refuses a value), not for what the viewer tells the
   * user. A new function at every render is fine: each message calls the latest one.
   * Left out or `null`: the browser's `alert()`.
   */
  alert?: Alert | null;
  /**
   * Where prints go: your own printer, in place of the browser's print dialog. Each print uses
   * the latest one.
   * `browserPrinter()` is the viewer's own. Left out or `null`: the browser's
   * print dialog.
   */
  printer?: HostPrinter | null;
  /**
   * How a document at a URL downloads: your own `fetch`, to add headers or cookies. It gets the
   * URL and an `init` with the document's cancel `signal`, to pass on. Each download calls the
   * latest one. Left out or `null`: the browser's.
   */
  fetch?: HostFetch | null;
}>();

const emit = defineEmits<{
  /**
   * The kernel has started: before the default slot mounts and before
   * `initialDocuments` open. The door for code outside Vue components
   * (register commands, subscribe to events).
   */
  ready: [kernel: Kernel];
}>();

defineSlots<{
  /** The viewer's content, mounted once the kernel has started. */
  default?(): unknown;
  /** Shown while the kernel starts; the composables already work in it. */
  fallback?(): unknown;
  /** Shown when the kernel couldn't be created or started. Without it, a failed start shows nothing. */
  error?(props: { error: unknown }): unknown;
}>();

// A new `sync` connection at each render: the setting keeps one, whose `connect` is the latest.
const followSync = createSyncFollower();
// The same for the app's functions: one of each, which calls the latest.
const followFunctions = createAppFunctionsFollower();

/**
 * The viewer's settings as the props give them: a prop left out is its
 * default. Values reach the kernel raw: a reactive copy would be another object
 * to it, and can't be sent to a worker.
 */
const settingsOf = (): ViewerSettings =>
  viewerSettingsOf({
    identity: toRaw(props.identity),
    scope: toRaw(props.scope),
    sync: followSync(toRaw(props.sync)),
    annotationNamePrefix: props.annotationNamePrefix,
    ...followFunctions({
      openUri: props.openUri,
      saveFile: props.saveFile,
      pickFile: props.pickFile,
      alert: props.alert,
      printer: toRaw(props.printer),
      fetch: props.fetch,
    }),
    accent: props.accent,
    page: toRaw(props.page),
  });

const kernel = shallowRef<Kernel | null>(null);
const phase = shallowRef<'booting' | 'ready' | 'error'>('booting');
const bootError = shallowRef<unknown>(null);
// Goes up on every kernel change; every reader's computed depends on it.
const revision = shallowRef(0);

provideViewer({
  get kernel() {
    return kernel.value;
  },
  track: () => {
    void revision.value;
  },
});

// Read once: a changed engine or plugin list can't mean "rebuild the
// workspace", which would drop every open document. Raw, because the kernel
// knows a plugin's token by identity, and a reactive copy is another object.
const initial = {
  engine: toRaw(props.engine),
  plugins: toRaw(props.plugins),
  initialDocuments: toRaw(props.initialDocuments),
};
watch(
  () => props.plugins,
  () =>
    devWarn(
      'viewer-plugins-init-only',
      '<Viewer> plugins are read once, when it mounts; a new list is ignored. ' +
        'Create the list once, next to the engine, not inline in the template.',
    ),
);
watch(
  () => props.engine,
  (engine) => {
    // An inline `:engine="() => localEngine()"` is a new function on every
    // render; only another engine instance is worth a warning.
    if (typeof engine === 'function') return;
    devWarn(
      'viewer-engine-init-only',
      '<Viewer> engine is read once, when it mounts; another engine is ignored. ' +
        'To use another engine, mount a new <Viewer>, for example with a new `key`.',
    );
  },
);

let teardown: (() => void) | null = null;

onMounted(() => {
  // A function is the viewer's own engine: called now, destroyed on unmount.
  // An instance is borrowed. Construction is synchronous and inert either way,
  // so warming up a local engine overlaps its boot with the plugins' start.
  const ownsEngine = typeof initial.engine === 'function';
  const engine: Engine = ownsEngine
    ? (initial.engine as EngineFactory)()
    : (initial.engine as Engine);
  if (isLocalEngine(engine)) engine.warmup();
  let created: Kernel;
  try {
    created = createKernel({
      engine,
      plugins: initial.plugins,
      settings: settingsOf(),
      clock: browserClock(),
      printer: browserPrinter(),
      measurer: browserTextMeasurer(),
      platform: browserPlatform(),
    });
  } catch (error) {
    // A plan or dependency error shows in the `error` slot.
    bootError.value = error;
    phase.value = 'error';
    if (ownsEngine) void engine.destroy();
    return;
  }
  const stopTracking = created.subscribe(() => {
    revision.value += 1;
  });
  // The kernel is on the binding from now on, so the fallback can use it.
  kernel.value = created;
  let alive = true;
  created.start().then(
    () => {
      if (!alive) return;
      emit('ready', created);
      phase.value = 'ready';
      // Every tab appears at once, in order; the `active` entry (else the
      // first) is selected; a failure shows as that document's status.
      created.documents.openAll(initial.initialDocuments ?? []);
    },
    (error: unknown) => {
      if (!alive) return;
      bootError.value = error;
      phase.value = 'error';
    },
  );
  teardown = () => {
    alive = false;
    stopTracking();
    // The kernel first (it closes every document's handle), then the engine
    // the viewer owns.
    void created.destroy().then(() => {
      if (ownsEngine) void engine.destroy();
    });
  };
});

// After the content has unmounted, so its own cleanups still reach a live kernel.
onUnmounted(() => teardown?.());

// Props compare by value: an inline `:page="{ shadow: 'none' }"` is a new
// object on every render, and settings that didn't change change nothing.
// A watcher of this component runs before its children's, so a child that opens a document as
// its own props change opens it with the settings that came with them.
watch(settingsOf, (settings) => kernel.value?.updateSettings(settings));

defineExpose({
  /** The started kernel; null before it starts and after a failed start. */
  kernel: computed(() => (phase.value === 'ready' ? kernel.value : null)),
});
</script>

<template>
  <slot v-if="phase === 'error'" name="error" :error="bootError" />
  <template v-else-if="kernel">
    <slot v-if="phase === 'ready'" />
    <slot v-else name="fallback" />
  </template>
</template>
