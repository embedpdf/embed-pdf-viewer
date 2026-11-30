// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { annotationKey, type Kernel } from '@embedpdf/core';
import { pageTransform } from '@embedpdf/core-geometry';
import { createLocalEngine } from '@embedpdf/engine';
import { annotationPlugin, type Annotation } from '@embedpdf/plugin-annotation';
import { AnnotationToken } from '@embedpdf/plugin-annotation/contract/host';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AnnotationLayer,
  useAnnotationAnchor,
  useAnnotationState,
  useRichTextEditor,
  type AnnotationRenderer,
  type AnnotationRendererProps,
  type HandleProps,
} from '../src/annotation';
import { makePageContext, PageProvider, useKernel, Viewer } from '../src/runtime';
import type { PageContextValue } from '../src/runtime';

const here = dirname(fileURLToPath(import.meta.url));
const packages = resolve(here, '..', '..', '..');
const fixturePath = resolve(
  packages,
  '..',
  'examples',
  'engine-runtime-demo',
  'public',
  'annotations.pdf',
);
const wasmPath = resolve(packages, 'engine', 'runtime', 'npm', 'wasm32', 'lib', 'embedpdf.wasm');

/** The first bytes of a PNG `width` × `height`: as much as a stamp's sniff reads. */
function stampPng(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/**
 * The annotation layer over a real kernel and engine: renderers get the
 * record, your own handles draw in place of the layer's, the chrome paints
 * through its CSS variables, and the hooks follow the annotation.
 */
async function mount(
  layer: (page: PageContextValue) => React.ReactNode,
  rotation: 0 | 90 = 0,
  zoom = 1,
) {
  const bytes = new Uint8Array(await readFile(fixturePath));
  const wasmBinary = new Uint8Array(await readFile(wasmPath));
  const engine = await createLocalEngine({ runtime: { prefer: 'wasm', wasmBinary } });

  let kernel: Kernel | null = null;
  let setPage!: (page: PageContextValue) => void;
  function Grab() {
    const current = useKernel();
    useEffect(() => {
      kernel = current;
    }, [current]);
    return null;
  }
  function Stagelet() {
    const [page, set] = useState<PageContextValue | null>(null);
    setPage = set;
    return page ? <PageProvider value={page}>{layer(page)}</PageProvider> : null;
  }
  const view = render(
    <Viewer
      engine={engine}
      plugins={[interactionPlugin(), annotationPlugin()]}
      initialDocuments={[{ source: { kind: 'bytes', id: 'notes', bytes } }]}
    >
      <Grab />
      <Stagelet />
    </Viewer>,
  );
  await waitFor(
    () => {
      expect(kernel).not.toBeNull();
      expect(kernel!.tryCapability(AnnotationToken, undefined)).not.toBeNull();
    },
    { timeout: 20_000 },
  );
  const annotation = kernel!.capability(AnnotationToken);
  await annotation.whenSynced();
  const first = annotation.list()[0]!;
  const size = { width: 612, height: 792 };
  // `zoom` against a 100% of 1 pixel per point.
  const transform = pageTransform({ pageSize: size, rotation, scale: zoom, baseScale: 1, dpr: 1 });
  act(() =>
    setPage(
      makePageContext(
        'notes',
        'test-view',
        first.page,
        0,
        { top: 0, right: 0, bottom: 0, left: 0 },
        transform,
        () =>
          ({
            left: 0,
            top: 0,
            right: size.width,
            bottom: size.height,
            width: size.width,
            height: size.height,
            x: 0,
            y: 0,
            toJSON() {},
          }) as DOMRect,
      ),
    ),
  );
  const close = async () => {
    view.unmount();
    await engine.destroy();
  };
  return { annotation, view, close };
}

describe('the annotation layer', () => {
  afterEach(cleanup);

  it('renderers get the record, the frame and the hover; your handles draw in place of the layer’s', async () => {
    const seen: AnnotationRendererProps[] = [];
    const handles: HandleProps[] = [];
    const renderers: AnnotationRenderer[] = [
      {
        for: (annotation) => annotation.subtype === 'free-text',
        component: (props: AnnotationRendererProps) => {
          seen.push(props);
          return <span data-testid="look">{props.annotation.subtype}</span>;
        },
      },
    ];
    const Handle = (props: HandleProps): React.ReactElement => {
      handles.push(props);
      return <i data-testid="handle" />;
    };
    const { annotation, view, close } = await mount(() => (
      <AnnotationLayer renderers={renderers} components={{ Handle }} />
    ));
    try {
      await waitFor(() => expect(view.getAllByTestId('look').length).toBeGreaterThan(0));
      const last = seen[seen.length - 1]!;
      expect(last.annotation.subtype).toBe('free-text');
      expect(last.frame.width).toBeGreaterThan(0);
      expect(last.hovered).toBe(false);
      expect(last.selected).toBe(false);
      expect(last.interactive).toBe(false);

      const square = annotation
        .list()
        .find((entry) => entry.subtype === 'square' || entry.subtype === 'circle');
      expect(square).toBeDefined();
      act(() => annotation.selection.select([square!.ref]));
      await waitFor(() => expect(view.getAllByTestId('handle').length).toBeGreaterThan(0));
      expect(handles.some((handle) => handle.kind === 'corner')).toBe(true);
      // The outline is painted through its variable, then the accent's.
      const painted = [...view.container.querySelectorAll('[style]')].map(
        (element) => element.getAttribute('style') ?? '',
      );
      expect(painted.some((style) => style.includes('--epdf-annotation-outline'))).toBe(true);
    } finally {
      await close();
    }
  }, 30_000);

  it('an interactive renderer takes the pointer; one that only draws stays inert', async () => {
    const renderers: AnnotationRenderer[] = [
      {
        for: (annotation) => annotation.subtype === 'free-text',
        component: ({ interactive }: AnnotationRendererProps) => (
          <button data-testid="widget">{interactive ? 'live' : 'drawn'}</button>
        ),
        interactive: true,
      },
      {
        for: (annotation) => annotation.subtype === 'square' || annotation.subtype === 'circle',
        component: () => <span data-testid="drawn" />,
      },
    ];
    const { view, close } = await mount(() => <AnnotationLayer renderers={renderers} />);
    try {
      await waitFor(() => expect(view.getAllByTestId('widget').length).toBeGreaterThan(0));
      const widget = view.getAllByTestId('widget')[0]!;
      expect(widget.textContent).toBe('live');
      expect(widget.closest('[inert]')).toBeNull();
      // The frame (around the look's scaled box) takes the pointer.
      expect(widget.parentElement!.parentElement!.style.pointerEvents).toBe('auto');
      await waitFor(() => expect(view.getAllByTestId('drawn').length).toBeGreaterThan(0));
      expect(view.getAllByTestId('drawn')[0]!.closest('[inert]')).not.toBeNull();
    } finally {
      await close();
    }
  }, 30_000);

  it('a tool’s preview rises above the layers after it; what is made stays in their order', async () => {
    const { annotation, view, close } = await mount(() => <AnnotationLayer />);
    try {
      /** The frames raised above the layers after this one (the form's fields among them). */
      const raised = () =>
        [...view.container.querySelectorAll<HTMLElement>('div')].filter(
          (element) => element.style.zIndex === '1',
        );
      await waitFor(() => expect(view.container.querySelectorAll('svg').length).toBeGreaterThan(0));
      expect(raised()).toHaveLength(0);
      const page = annotation.list()[0]!.page;
      act(() => annotation.hoverGhostAt('note', page, { x: 300, y: 300 }));
      await waitFor(() => expect(raised()).toHaveLength(1));
      act(() => annotation.clearGhost());
      await waitFor(() => expect(raised()).toHaveLength(0));
    } finally {
      await close();
    }
  }, 30_000);

  it('a tool with fixed stamp bytes shows them as its ghost, in the box its click places them in', async () => {
    const { annotation, view, close } = await mount(() => <AnnotationLayer />);
    try {
      const ghosts = () =>
        [...view.container.querySelectorAll<HTMLImageElement>('img')].filter((image) =>
          image.src.startsWith('blob:'),
        );
      annotation.tools.register({
        id: 'approved',
        extends: 'stamp',
        ghost: true,
        source: { kind: 'bytes', source: stampPng(120, 60) },
      });
      const page = annotation.list()[0]!.page;
      act(() => annotation.hoverGhostAt('approved', page, { x: 300, y: 300 }));
      await waitFor(() => expect(ghosts()).toHaveLength(1));
      expect(ghosts()[0]!.style).toMatchObject({
        left: '240px',
        top: '270px',
        width: '120px',
        height: '60px',
      });
      act(() => annotation.clearGhost());
      await waitFor(() => expect(ghosts()).toHaveLength(0));
    } finally {
      await close();
    }
  }, 30_000);

  it('a renderer draws into a frame placed and turned like the annotation', async () => {
    const renderers: AnnotationRenderer[] = [
      {
        for: (annotation) => annotation.subtype === 'square' || annotation.subtype === 'circle',
        component: ({ native }: AnnotationRendererProps) => (
          <span data-testid="look">{native}</span>
        ),
      },
    ];
    const { annotation, view, close } = await mount(() => (
      <AnnotationLayer renderers={renderers} />
    ));
    try {
      await waitFor(() => expect(view.getAllByTestId('look').length).toBeGreaterThan(0));
      const square = annotation
        .list()
        .find((entry) => entry.subtype === 'square' || entry.subtype === 'circle')!;
      // Turn it: the frame turns with it. Where the native drawing sits inside
      // the frame is `rasterInFrame`'s, tested in the core.
      await act(() => annotation.update(square.ref, { rotation: 30 }));
      await waitFor(() => {
        const frame = view.getAllByTestId('look')[0]!.parentElement!.parentElement!;
        expect(frame.style.transform).toBe('rotate(30deg)');
      });
      const frame = view.getAllByTestId('look')[0]!.parentElement!.parentElement!;
      expect(parseFloat(frame.style.width)).toBeGreaterThan(0);
    } finally {
      await close();
    }
  }, 30_000);

  it('on a turned page, a note drawn your way stays upright like its icon', async () => {
    const seen: AnnotationRendererProps[] = [];
    const renderers: AnnotationRenderer[] = [
      {
        for: (annotation) => annotation.subtype === 'text',
        component: (props: AnnotationRendererProps) => {
          seen.push(props);
          return <span data-testid="note" />;
        },
      },
    ];
    const { annotation, view, close } = await mount(
      () => <AnnotationLayer renderers={renderers} />,
      90,
    );
    try {
      const page = annotation.list()[0]!.page;
      await act(() =>
        annotation.create(page, {
          subtype: 'text',
          rect: { x: 100, y: 100, width: 24, height: 24 },
          contents: 'Upright',
        }),
      );
      await waitFor(() => expect(view.getAllByTestId('note').length).toBeGreaterThan(0));
      // The page turns the layer a quarter; the frame turns back, so the note reads upright.
      const frame = view.getAllByTestId('note')[0]!.parentElement!.parentElement!;
      expect(frame.style.transform).toBe('rotate(270deg)');
      expect(seen[seen.length - 1]!.frame.rotation).toBe(0);
    } finally {
      await close();
    }
  }, 30_000);

  it.each([
    [0.5, 0.5],
    [2, 1],
  ])(
    'at %s zoom a note drawn your way is drawn at its own size and scaled by %s',
    async (zoom, scale) => {
      const seen: AnnotationRendererProps[] = [];
      const renderers: AnnotationRenderer[] = [
        {
          for: (annotation) => annotation.subtype === 'text',
          component: (props: AnnotationRendererProps) => {
            seen.push(props);
            return <span data-testid="note" />;
          },
        },
      ];
      const { annotation, view, close } = await mount(
        () => <AnnotationLayer renderers={renderers} />,
        0,
        zoom,
      );
      try {
        const page = annotation.list()[0]!.page;
        await act(() =>
          annotation.create(page, {
            subtype: 'text',
            rect: { x: 100, y: 100, width: 24, height: 24 },
            contents: 'Scaled',
          }),
        );
        await waitFor(() => expect(view.getAllByTestId('note').length).toBeGreaterThan(0));
        // Drawn at its 100% size, 24 pixels here, and scaled as a whole: text and all.
        const props = seen[seen.length - 1]!;
        expect(props.frame.width).toBeCloseTo(24);
        expect(props.frame.scale).toBeCloseTo(scale);
        const scaled = view.getAllByTestId('note')[0]!.parentElement!;
        expect(scaled.style.transform).toBe(`scale(${scale})`);
        expect(parseFloat(scaled.style.width)).toBeCloseTo(24);
      } finally {
        await close();
      }
    },
    30_000,
  );

  it('useAnnotationState, useAnnotationAnchor and useRichTextEditor follow the annotation', async () => {
    const states: { selected: readonly Annotation[]; editing: Annotation | null }[] = [];
    const anchors: unknown[] = [];
    const editing = new Map<string, boolean>();
    let target: Annotation | null = null;
    function Probe() {
      states.push(useAnnotationState());
      anchors.push(useAnnotationAnchor(target?.ref ?? null));
      return null;
    }
    const TextBox = ({ annotation }: AnnotationRendererProps) => {
      const editor = useRichTextEditor(annotation);
      const key = annotationKey(annotation.ref);
      editing.set(key, editor.editing);
      return <div ref={editor.ref} data-testid={key} style={editor.style} />;
    };
    const renderers: AnnotationRenderer[] = [
      { for: (annotation) => annotation.subtype === 'free-text', component: TextBox },
    ];
    const { annotation, view, close } = await mount(() => (
      <>
        <AnnotationLayer renderers={renderers} />
        <Probe />
      </>
    ));
    try {
      target = annotation.list().find((entry) => entry.subtype === 'free-text')!;
      act(() => annotation.selection.select([target!.ref]));
      await waitFor(() => expect(states[states.length - 1]!.selected).toHaveLength(1));
      expect(anchors[anchors.length - 1]).toMatchObject({ page: target.page });

      act(() => annotation.text.begin(target!.ref));
      await waitFor(() => expect(states[states.length - 1]!.editing?.ref).toEqual(target!.ref));
      const key = annotationKey(target.ref);
      await waitFor(() => expect(editing.get(key)).toBe(true));
      // The renderer's element is the editor; the layer draws no text box of its own for it.
      expect(view.getByTestId(key).getAttribute('contenteditable')).toBe('true');
      expect(view.container.querySelectorAll('[contenteditable="true"]')).toHaveLength(1);
      // It can take the keys and the pointer: nothing above it is inert while typing.
      expect(view.getByTestId(key).closest('[inert]')).toBeNull();
      expect(view.getByTestId(key).style.pointerEvents).toBe('auto');

      await act(() => annotation.text.end());
      await waitFor(() => expect(editing.get(key)).toBe(false));
      expect(view.getByTestId(key).closest('[inert]')).not.toBeNull();
    } finally {
      await close();
    }
  }, 30_000);
});
