import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import type { DocumentHandle, Engine, PageLayout } from '@embedpdf/engine-core/runtime';
import { pageSpaceBoxesOf } from '@embedpdf/engine-core/runtime';
import { expect, vi } from 'vitest';

import type { HostPrinter } from '../src/types';

/** Shared fakes for kernel tests: an engine that opens immediately. */
const box = { left: 0, bottom: 0, right: 600, top: 800 } as const;
export const page = (pageObjectNumber: number, index: number): PageLayout =>
  ({
    index,
    ref: { kind: 'objectNumber', objectNumber: pageObjectNumber },
    label: null,
    size: { width: 600, height: 800 },
    rotation: 0,
    userUnit: 1,
    boxes: pageSpaceBoxesOf({
      media: { ...box },
      crop: { ...box },
      bleed: { ...box },
      trim: { ...box },
      art: { ...box },
    }),
    pdfCropBox: { ...box },
  }) as PageLayout;

export function makeHandle(id: string, pages: PageLayout[] = [page(1, 0)]): DocumentHandle {
  const listeners = new Set<(event: unknown) => void>();
  return {
    id,
    events: {
      subscribe: (listener: (event: unknown) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      emit: (event: unknown) => listeners.forEach((listener) => listener(event)),
      lastServerSequence: () => null,
    },
    pages: { list: () => Promise.resolve({ pageCount: pages.length, labels: [], pages }) },
    security: { allows: () => true },
    close: () => Promise.resolve(),
    // Calls' facts change no result: the same document, also for a copy that adds members.
    with(this: DocumentHandle) {
      return this;
    },
    setWorkingSet: () => {},
  } as unknown as DocumentHandle;
}

export function immediateEngine(handles: Record<string, DocumentHandle> = {}): Engine {
  return {
    canOpenFiles: true,
    open: (input: { id?: string }) => {
      const id = input.id ?? 'doc';
      return Promise.resolve(handles[id] ?? makeHandle(id));
    },
    destroy: () => Promise.resolve(),
  } as unknown as Engine;
}

export const bytesInput = (id: string) => ({ kind: 'bytes' as const, id, bytes: new Uint8Array() });

/** A printer that takes every print and opens no dialog. */
export const quietPrinter = (): HostPrinter => ({
  stage: async () => ({ print: async () => {}, destroy: () => {} }),
});
export const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Wait until nothing holds the object any more. */
export const isFreed = async (target: WeakRef<object>): Promise<void> => {
  setFlagsFromString('--expose-gc');
  const collectGarbage = runInNewContext('gc') as () => void;
  await vi.waitFor(() => {
    collectGarbage();
    expect(target.deref() === undefined).toBe(true);
  });
};
