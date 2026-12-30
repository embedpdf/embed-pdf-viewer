// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLocalEngine } from '@embedpdf/engine';
import { AnnotationToken } from '@embedpdf/plugin-annotation/contract/host';
import { cleanup, waitFor } from '@testing-library/react';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  annotationPlugin,
  useFilePickerProvider,
  type FilePickerProvider,
} from '../src/annotation';
import { InteractionToken, interactionPlugin } from '../src/interaction';
import type { PickFile } from '../src/runtime';
import { viewerWith } from './counter-plugin';

/**
 * The stamp and attachment tools over a real kernel and engine: a click on a page asks for the
 * file with nothing installed, through the viewer's `pickFile`, and `useFilePickerProvider()` puts
 * one document's own function before it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const packages = resolve(here, '..', '..', '..');
const notes = resolve(packages, '../examples/engine-runtime-demo/public/annotations.pdf');
const wasm = resolve(packages, 'engine/runtime/npm/wasm32/lib/embedpdf.wasm');

const AT = { x: 100, y: 120 };

/** The Viewer with the document `notes` open, and a click on its first page with a tool. */
async function openNotes(children: React.ReactNode, pickFile?: PickFile) {
  const wasmBinary = new Uint8Array(await readFile(wasm));
  const engine = await createLocalEngine({ runtime: { prefer: 'wasm', wasmBinary } });
  const { kernel, rerender } = await viewerWith(
    [interactionPlugin(), annotationPlugin()],
    children,
    engine,
    pickFile ? { pickFile } : {},
  );
  const bytes = new Uint8Array(await readFile(notes));
  await kernel.documents.open({ kind: 'bytes', id: 'notes', bytes });
  await waitFor(() => expect(kernel.tryCapability(AnnotationToken, 'notes')).not.toBeNull(), {
    timeout: 20_000,
  });
  const annotation = kernel.capability(AnnotationToken, 'notes');
  await annotation.whenSynced();
  const { page } = annotation.list()[0]!;
  const clickWith = (tool: string) => {
    kernel.capability(InteractionToken, 'notes').activateTool(tool);
    return annotation.placeAt(page, AT);
  };
  const close = async () => {
    cleanup();
    // The kernel closes its documents first (a second destroy joins the viewer's), then the
    // engine goes.
    await kernel.destroy();
    await engine.destroy();
  };
  return { clickWith, page, rerender, close };
}

function Hook({ provider }: { provider?: FilePickerProvider | null }) {
  useFilePickerProvider(provider);
  return null;
}

afterEach(() => vi.restoreAllMocks());

describe('the stamp and attachment tools', () => {
  it('open the file dialog with nothing installed', async () => {
    const dialogs: string[] = [];
    vi.spyOn(HTMLElement.prototype, 'click').mockImplementation(function (this: HTMLElement) {
      dialogs.push((this as HTMLInputElement).accept);
      this.dispatchEvent(new Event('cancel'));
    });
    const { clickWith, close } = await openNotes(null);
    try {
      expect(clickWith('stamp')).toBe(true);
      expect(clickWith('attachment')).toBe(true);
      expect(dialogs).toEqual(['image/png,image/jpeg,application/pdf', '*/*']);
    } finally {
      await close();
    }
  }, 45_000);

  it('ask the viewer’s pickFile, with the document, the tool and the spot, also with a bare hook', async () => {
    const pickFile = vi.fn<PickFile>(() => null);
    const { clickWith, page, close } = await openNotes(<Hook />, pickFile);
    try {
      expect(clickWith('attachment')).toBe(true);
      expect(pickFile.mock.calls).toEqual([
        [
          {
            kind: 'attachment',
            accept: null,
            documentId: 'notes',
            tool: { id: 'attachment', page, point: AT },
          },
        ],
      ]);
    } finally {
      await close();
    }
  }, 45_000);

  it('ask the hook’s function first, are off with null, and the viewer’s again without it', async () => {
    const pickFile = vi.fn<PickFile>(() => null);
    const provider = vi.fn<FilePickerProvider>(async () => null);
    const { clickWith, rerender, close } = await openNotes(<Hook provider={provider} />, pickFile);
    try {
      expect(clickWith('stamp')).toBe(true);
      expect(provider).toHaveBeenCalledWith(expect.objectContaining({ toolId: 'stamp' }));
      expect(pickFile).not.toHaveBeenCalled();

      rerender(<Hook provider={null} />);
      expect(clickWith('stamp')).toBe(false);
      expect(pickFile).not.toHaveBeenCalled();

      rerender(null);
      expect(clickWith('stamp')).toBe(true);
      expect(pickFile).toHaveBeenCalledTimes(1);
      expect(provider).toHaveBeenCalledTimes(1);
    } finally {
      await close();
    }
  }, 45_000);
});
