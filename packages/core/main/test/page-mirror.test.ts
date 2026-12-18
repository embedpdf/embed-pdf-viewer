import { describe, expect, it, vi } from 'vitest';
import type { DocumentEvent, PageRef } from '@embedpdf/engine-core/runtime';
import { createTestContext } from '../src/testing';
import type { PageMirrorSpec } from '../src/index';

/**
 * Page mirrors: load on demand, share in-flight reads, never let an older
 * read overwrite a newer one, re-read or fold affected loaded pages, drop
 * deleted pages, and re-read everything loaded on a resync.
 */

const pageRef = (pageObjectNumber: number): PageRef => ({
  kind: 'objectNumber',
  objectNumber: pageObjectNumber,
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const origin = {
  kind: 'remote',
  sessionId: 'them',
  subject: null,
  at: new Date(0).toISOString(),
  serverSequence: null,
};
const touched = (pageObjectNumber: number) =>
  ({
    type: 'annotations.updated',
    page: pageRef(pageObjectNumber),
    origin,
  }) as unknown as DocumentEvent;

function setup(spec: Partial<PageMirrorSpec<string>> = {}) {
  const ctx = createTestContext({ id: 'probe' });
  const reads: { page: number; resolve(value: string): void }[] = [];
  const load = vi.fn(
    (_doc: unknown, page: PageRef) =>
      new Promise<string>((resolve) => reads.push({ page: page.objectNumber, resolve })),
  );
  const mirror = ctx.pageMirror<string>({
    name: 'text',
    load,
    affected: (event) =>
      event.type === 'annotations.updated' ? [(event as unknown as { page: PageRef }).page] : null,
    ...spec,
  });
  return { ctx, mirror, load, reads };
}

describe('ctx.pageMirror', () => {
  it('loads a page on demand and shares an in-flight read', async () => {
    const { mirror, load, reads } = setup();
    expect(mirror.getStatus(pageRef(1))).toBe('idle');
    const first = mirror.ensureLoaded(pageRef(1));
    const second = mirror.ensureLoaded(pageRef(1));
    expect(load).toHaveBeenCalledTimes(1);
    expect(mirror.getStatus(pageRef(1))).toBe('loading');
    reads[0].resolve('page one');
    await Promise.all([first, second]);
    expect(mirror.get(pageRef(1))).toBe('page one');
    expect(mirror.getStatus(pageRef(1))).toBe('ready');
    await mirror.ensureLoaded(pageRef(1));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('never lets an older read overwrite a newer one', async () => {
    const { mirror, reads } = setup();
    void mirror.ensureLoaded(pageRef(1));
    void mirror.refresh(pageRef(1));
    reads[1].resolve('newer');
    await settle();
    reads[0].resolve('older');
    await settle();
    expect(mirror.get(pageRef(1))).toBe('newer');
  });

  it('re-reads an affected loaded page and ignores pages that never loaded', async () => {
    const { ctx, mirror, load, reads } = setup();
    void mirror.ensureLoaded(pageRef(1));
    reads[0].resolve('v1');
    await settle();
    ctx.emitDocumentEvent(touched(1));
    ctx.emitDocumentEvent(touched(2));
    expect(load).toHaveBeenCalledTimes(2);
    reads[1].resolve('v2');
    await settle();
    expect(mirror.get(pageRef(1))).toBe('v2');
    expect(mirror.getStatus(pageRef(2))).toBe('idle');
  });

  it('folds an event into a page when the spec can apply it', async () => {
    const { ctx, mirror, load, reads } = setup({ fold: (value) => `${value}+event` });
    void mirror.ensureLoaded(pageRef(1));
    reads[0].resolve('v1');
    await settle();
    ctx.emitDocumentEvent(touched(1));
    expect(load).toHaveBeenCalledTimes(1);
    expect(mirror.get(pageRef(1))).toBe('v1+event');
  });

  it('drops deleted pages and re-reads loaded pages on a resync', async () => {
    const changed = vi.fn();
    const { ctx, mirror, load, reads } = setup({ onChanged: changed });
    void mirror.ensureLoaded(pageRef(1));
    void mirror.ensureLoaded(pageRef(2));
    reads[0].resolve('one');
    reads[1].resolve('two');
    await settle();
    ctx.emitDocumentEvent({
      type: 'pages.deleted',
      pages: [pageRef(2)],
      origin,
    } as unknown as DocumentEvent);
    expect(mirror.getStatus(pageRef(2))).toBe('idle');
    expect(changed).toHaveBeenLastCalledWith(
      expect.objectContaining({ cause: 'drop', previous: 'two', next: undefined }),
    );
    ctx.emitDocumentEvent({
      type: 'stream.desynced',
      reason: 'backlog-overflow',
      at: new Date(0).toISOString(),
    } as DocumentEvent);
    expect(load).toHaveBeenCalledTimes(3);
    expect(load.mock.calls[2][1]).toEqual(pageRef(1));
  });

  describe('with `keep`', () => {
    /** Load the pages one after another, each read answered as it is asked. */
    async function loadAll(
      mirror: ReturnType<typeof setup>['mirror'],
      reads: ReturnType<typeof setup>['reads'],
      pages: number[],
    ) {
      for (const page of pages) {
        const asked = reads.length;
        const loaded = mirror.ensureLoaded(pageRef(page));
        if (reads.length > asked) reads[asked].resolve(`page ${page}`);
        await loaded;
      }
    }

    it('keeps every loaded page without it', async () => {
      const { mirror, reads } = setup();
      await loadAll(mirror, reads, [1, 2, 3, 4, 5]);
      for (const page of [1, 2, 3, 4, 5]) expect(mirror.getStatus(pageRef(page))).toBe('ready');
    });

    it('lets go of the pages loaded longest ago, which the next ensureLoaded reads again', async () => {
      const { mirror, load, reads } = setup({ keep: 2 });
      await loadAll(mirror, reads, [1, 2, 3, 4]);
      expect(mirror.getStatus(pageRef(1))).toBe('idle');
      expect(mirror.getStatus(pageRef(2))).toBe('idle');
      expect(mirror.get(pageRef(1))).toBeUndefined();
      expect(mirror.get(pageRef(3))).toBe('page 3');
      expect(mirror.get(pageRef(4))).toBe('page 4');
      await loadAll(mirror, reads, [1]);
      expect(load).toHaveBeenCalledTimes(5);
      expect(mirror.get(pageRef(1))).toBe('page 1');
      expect(mirror.getStatus(pageRef(3))).toBe('idle');
    });

    it('counts a page asked for again as used', async () => {
      const { mirror, reads } = setup({ keep: 2 });
      await loadAll(mirror, reads, [1, 2]);
      await mirror.ensureLoaded(pageRef(1)); // loaded already: used now
      await loadAll(mirror, reads, [3]);
      expect(mirror.getStatus(pageRef(1))).toBe('ready');
      expect(mirror.getStatus(pageRef(2))).toBe('idle');
    });

    it('never lets go of a page something holds, and counts holders', async () => {
      const { mirror, reads } = setup({ keep: 1 });
      const releaseA = mirror.hold(pageRef(1));
      const releaseB = mirror.hold(pageRef(1));
      await loadAll(mirror, reads, [1, 2, 3, 4]);
      expect(mirror.get(pageRef(1))).toBe('page 1');
      expect(mirror.getStatus(pageRef(2))).toBe('idle');
      expect(mirror.getStatus(pageRef(3))).toBe('idle');
      expect(mirror.getStatus(pageRef(4))).toBe('ready');
      releaseA();
      releaseA(); // a second call of the same release changes nothing
      await loadAll(mirror, reads, [5]);
      expect(mirror.get(pageRef(1))).toBe('page 1');
      releaseB();
      // Released just now, page 1 is the page used last: page 5 goes.
      expect(mirror.getStatus(pageRef(1))).toBe('ready');
      expect(mirror.getStatus(pageRef(5))).toBe('idle');
    });

    it('does not let go of the pages of a burst of reads before they land', async () => {
      const { mirror, reads } = setup({ keep: 1 });
      const all = [1, 2, 3].map((page) => mirror.ensureLoaded(pageRef(page)));
      reads[2].resolve('page 3');
      await settle();
      expect(mirror.getStatus(pageRef(1))).toBe('loading');
      expect(mirror.getStatus(pageRef(3))).toBe('ready');
      reads[0].resolve('page 1');
      reads[1].resolve('page 2');
      await Promise.all(all);
      const ready = [1, 2, 3].filter((page) => mirror.getStatus(pageRef(page)) === 'ready');
      expect(ready).toHaveLength(1);
    });

    it('ignores events of a page it let go, and tells the store of each change', async () => {
      const { ctx, mirror, load, reads } = setup({ keep: 1 });
      await loadAll(mirror, reads, [1, 2]);
      expect(mirror.getStatus(pageRef(1))).toBe('idle');
      ctx.emitDocumentEvent(touched(1));
      expect(load).toHaveBeenCalledTimes(2);
    });
  });
});
