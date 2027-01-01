// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Kernel } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import { AnnotationToken } from '@embedpdf/plugin-annotation/contract/host';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { InteractionToken } from '@embedpdf/plugin-interaction/contract/host';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { AnnotationLayer } from '../src/annotation';
import { PageView } from '../src/page-view';
import { useKernel, Viewer } from '../src/runtime';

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

/** The same page in two page views, over a real kernel and engine. */
async function openTwoViews() {
  const bytes = new Uint8Array(await readFile(fixturePath));
  // happy-dom's browser-shaped globals would steer the default wasm
  // resolution toward fetch(); hand the binary over directly instead.
  const wasmBinary = new Uint8Array(await readFile(wasmPath));
  const engine = await createLocalEngine({ runtime: { prefer: 'wasm', wasmBinary } });

  let kernel: Kernel | null = null;
  function Grab() {
    const current = useKernel();
    useEffect(() => {
      kernel = current;
    }, [current]);
    return null;
  }
  const view = render(
    <Viewer
      engine={engine}
      plugins={[interactionPlugin(), annotationPlugin()]}
      initialDocuments={[{ source: { kind: 'bytes', id: 'notes', bytes } }]}
    >
      <Grab />
      {['first', 'second'].map((name) => (
        <PageView key={name} page={0} width={612} className={name}>
          <AnnotationLayer />
        </PageView>
      ))}
    </Viewer>,
  );
  await waitFor(
    () => {
      expect(kernel?.tryCapability(AnnotationToken, undefined)).toBeTruthy();
      expect(view.container.querySelector('.second')).not.toBeNull();
    },
    { timeout: 20_000 },
  );
  const annotation = kernel!.capability(AnnotationToken);
  await act(() => annotation.whenSynced());

  /** Click the page of a view, at a point in its pixels. */
  const click = async (name: string, x: number, y: number) => {
    const surface = [...view.container.querySelectorAll<HTMLElement>(`.${name} div`)].find(
      (element) => element.style.touchAction === 'none',
    )!;
    const event = { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y };
    await act(async () => {
      surface.dispatchEvent(new PointerEvent('pointerdown', event));
      surface.dispatchEvent(new PointerEvent('pointerup', event));
    });
  };
  /** The views with a text box open for typing. */
  const typing = () =>
    ['first', 'second'].filter((name) =>
      view.container.querySelector(`.${name} [contenteditable="true"]`),
    );
  /** The view with the caret. */
  const caret = () =>
    ['first', 'second'].find((name) =>
      view.container.querySelector(`.${name}`)!.contains(document.activeElement),
    );
  const close = async () => {
    view.unmount();
    await engine.destroy();
  };
  return { kernel: kernel!, annotation, click, typing, caret, close };
}

describe('a text box on a page that two views show', () => {
  afterEach(cleanup);

  it.each(['first', 'second'])(
    'opens a new one for typing in the view that was clicked (%s)',
    { timeout: 45_000 },
    async (clicked) => {
      const { kernel, annotation, click, typing, caret, close } = await openTwoViews();
      try {
        act(() => kernel.capability(InteractionToken).activateTool('free-text'));
        await click(clicked, 300, 700);
        await waitFor(() => expect(annotation.getEditingId()).not.toBeNull());
        await waitFor(() => expect(typing()).toEqual([clicked]));
        expect(caret()).toBe(clicked);
      } finally {
        await close();
      }
    },
  );

  it(
    'opens an existing one in the view that was double-clicked, then in the other',
    { timeout: 45_000 },
    async () => {
      const { annotation, click, typing, caret, close } = await openTwoViews();
      try {
        const { rect } = annotation.list().find((entry) => entry.subtype === 'free-text')!;
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        for (const clicked of ['first', 'second', 'first']) {
          await click(clicked, x, y);
          await click(clicked, x, y);
          await waitFor(() => expect(typing()).toEqual([clicked]));
          expect(caret()).toBe(clicked);
          // Long enough that the next press on this view starts a new double-click.
          await new Promise((done) => setTimeout(done, 500));
        }
      } finally {
        await close();
      }
    },
  );
});
