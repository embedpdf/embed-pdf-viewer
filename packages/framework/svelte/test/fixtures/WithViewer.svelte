<!-- A `<Viewer>` around one component, for tests: `content` with `contentProps`, its kernel through `onReady`, and any other prop of the viewer. -->
<script lang="ts">
  import type { Component } from 'svelte';
  import type { AnyPlugin, Engine, Kernel } from '@embedpdf/core';
  import { Viewer } from '../../src/runtime';
  import type { ViewerProps } from '../../src/runtime';

  let {
    engine,
    plugins,
    onReady,
    content,
    contentProps = {},
    ...viewer
  }: {
    engine: Engine;
    plugins: AnyPlugin[];
    onReady?: (kernel: Kernel) => void;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    content: Component<any>;
    contentProps?: Record<string, unknown>;
  } & Partial<Omit<ViewerProps, 'engine' | 'plugins' | 'onReady'>> = $props();

  const Content = $derived(content);
</script>

<Viewer {...viewer} {engine} {plugins} {onReady}>
  <div data-testid="mounted"><Content {...contentProps} /></div>
</Viewer>
