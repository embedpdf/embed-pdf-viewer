import { describe, expect, it, vi } from 'vitest';
import {
  createKernel,
  isPluginError,
  toPageRef,
  type DocumentHandle,
  type Engine,
  type PageLayout,
} from '@embedpdf/core';
import { createTextLayout, pageGeometryOf } from '@embedpdf/engine-core/runtime';
import type {
  PageGeometrySnapshot,
  PageTextSnapshot,
  PdfCoordinates,
} from '@embedpdf/engine-core/runtime';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { InteractionToken } from '@embedpdf/plugin-interaction/contract/host';
import type { PointerSample } from '@embedpdf/plugin-interaction/contract/host';
import { KEPT_TEXT_LAYOUTS } from '../src/controller';
import { selectionPlugin } from '../src/selection.plugin';
import { SELECTION_DEFAULTS, SelectionToken, type SelectionConfig } from '../src/host-contract';
import { selectionState } from '../src/state';
import { pageSpaceBoxesOf } from '@embedpdf/engine-core/runtime';

/** The selection through the real kernel: permissions, the range model, page
 *  arguments, text extraction and cancelling it, the gesture fact, the
 *  declared state, settings, events, invalidation. */

const crop = { left: 0, bottom: 0, right: 200, top: 100 };

const glyph = (left: number, bottom: number, space = false, width = 8, height = 10) => ({
  loose: { left, bottom, right: left + width, top: bottom + height },
  ...(space ? { space: true as const } : {}),
});

/** One upright run of `count` glyphs starting at x=10, y-up row 90..100
 *  (page space: y 0..10). A space at `spaceAt` splits words. */
const simpleGeometry = (count: number, spaceAt?: number): PageGeometrySnapshot<PdfCoordinates> => ({
  runs: [
    {
      rect: { left: 10, bottom: 90, right: 10 + count * 8, top: 100 },
      start: 0,
      glyphs: Array.from({ length: count }, (_, i) => glyph(10 + i * 8, 90, i === spaceAt)),
    },
  ],
});

interface PageFixture {
  pageObjectNumber: number;
  /** In the file's coordinates; the fake engine measures it on the page, as the engine does. */
  geometry: PageGeometrySnapshot<PdfCoordinates>;
  text: PageTextSnapshot;
}

const pageA: PageFixture = {
  pageObjectNumber: 101,
  geometry: simpleGeometry(6),
  text: { text: 'Hello!', charCount: 6 },
};
// Leading non-printing char: 3 character slots, 2 text units.
const pageB: PageFixture = {
  pageObjectNumber: 102,
  geometry: simpleGeometry(3),
  text: { text: 'AB', charCount: 3, charMap: [[1, 0]] },
};
// "Hi wo": a space at slot 2 splits two words.
const pageW: PageFixture = {
  pageObjectNumber: 103,
  geometry: simpleGeometry(5, 2),
  text: { text: 'Hi wo', charCount: 5 },
};

const ALL = new Set(['doc.text.select', 'doc.text.copy']);
const SELECT_ONLY = new Set(['doc.text.select']);
const NONE = new Set<string>();

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function boot(fixtures: PageFixture[], allow = ALL, config?: SelectionConfig) {
  const pages = [...fixtures];
  const listeners = new Set<(event: unknown) => void>();
  const failing = new Set<number>();
  const geometryReads = vi.fn((pageObjectNumber: number) => {
    if (failing.has(pageObjectNumber)) return Promise.reject(new Error('read failed'));
    const page = pages.find((fixture) => fixture.pageObjectNumber === pageObjectNumber);
    return page
      ? Promise.resolve(page.geometry)
      : Promise.reject(new Error(`no geometry for ${pageObjectNumber}`));
  });
  const textReads = vi.fn((pageObjectNumber: number) => {
    const page = pages.find((fixture) => fixture.pageObjectNumber === pageObjectNumber);
    return page
      ? Promise.resolve(page.text)
      : Promise.reject(new Error(`no text for ${pageObjectNumber}`));
  });
  const layout = (rotation = 0) =>
    pages.map(
      (fixture, index) =>
        ({
          index,
          ref: toPageRef(fixture.pageObjectNumber),
          label: null,
          size: { width: 200, height: 100 },
          rotation,
          userUnit: 1,
          boxes: pageSpaceBoxesOf({
            media: { ...crop },
            crop: { ...crop },
            bleed: { ...crop },
            trim: { ...crop },
            art: { ...crop },
          }),
          pdfCropBox: { ...crop },
        }) as PageLayout,
    );
  const handle = {
    id: 'd',
    events: {
      subscribe: (listener: (event: unknown) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      lastServerSequence: () => null,
    },
    pages: {
      list: () => Promise.resolve({ pageCount: pages.length, labels: [], pages: layout() }),
    },
    security: { allows: (scope: string) => allow.has(scope) },
    page: (ref: { objectNumber: number }) => ({
      text: {
        get: () => textReads(ref.objectNumber),
        layout: () =>
          geometryReads(ref.objectNumber).then((geometry) =>
            createTextLayout(pageGeometryOf(geometry, crop)),
          ),
      },
    }),
    close: () => Promise.resolve(),
  } as unknown as DocumentHandle;
  const engine = {
    open: () => Promise.resolve(handle),
    destroy: () => Promise.resolve(),
  } as unknown as Engine;
  const emit = (event: unknown) => listeners.forEach((listener) => listener(event));

  const kernel = createKernel({
    engine,
    plugins: [interactionPlugin(), selectionPlugin(config)],
  });
  await kernel.start();
  await kernel.documents.open({ kind: 'bytes', id: 'd', bytes: new Uint8Array() });
  return {
    kernel,
    selection: kernel.capability(SelectionToken, 'd'),
    geometryReads,
    textReads,
    /** Page object numbers whose geometry reads fail. */
    failing,
    emit,
    /** Replace a page's content, as a redaction or flatten would. */
    replacePage: (fixture: PageFixture) => {
      pages.splice(
        pages.findIndex((page) => page.pageObjectNumber === fixture.pageObjectNumber),
        1,
        fixture,
      );
    },
    /** A structural edit: the registry swaps and the revision bumps. */
    removePage: (pageObjectNumber: number) => {
      pages.splice(
        pages.findIndex((page) => page.pageObjectNumber === pageObjectNumber),
        1,
      );
      emit({
        type: 'pages.deleted',
        pages: [toPageRef(pageObjectNumber)],
        layout: { pageCount: pages.length, labels: [], pages: layout() },
      });
    },
    rotateAll: () =>
      emit({
        type: 'pages.rotated',
        layout: { pageCount: pages.length, labels: [], pages: layout(90) },
      }),
  };
}

describe('selection — permissions', () => {
  it('canSelect / canCopy mirror the engine predicate', async () => {
    const some = await boot([pageA], SELECT_ONLY);
    expect(some.selection.canSelect()).toBe(true);
    expect(some.selection.canCopy()).toBe(false);
    const none = await boot([pageA], NONE);
    expect(none.selection.canSelect()).toBe(false);
    await some.kernel.destroy();
    await none.kernel.destroy();
  });

  it('writes throw permission-denied without doc.text.select; clear stays allowed', async () => {
    const { kernel, selection } = await boot([pageA], NONE);
    const denied = expect.objectContaining({
      code: 'permission-denied',
      capability: 'selection',
      permission: 'doc.text.select',
    });
    expect(() => selection.select({ page: toPageRef(101), start: 0, count: 2 })).toThrow(denied);
    expect(() => selection.selectAll()).toThrow(denied);
    expect(() => selection.selectPage(toPageRef(101))).toThrow(denied);
    expect(() => selection.selectWordAt(toPageRef(101), { x: 14, y: 5 })).toThrow(denied);
    expect(() => selection.clear()).not.toThrow();
    await kernel.destroy();
  });

  it('ensureLoaded is inert without doc.text.select (no guaranteed-to-fail reads)', async () => {
    const fixture = await boot([pageA], NONE);
    await fixture.selection.ensureLoaded(toPageRef(101));
    expect(fixture.geometryReads).not.toHaveBeenCalled();
    expect(fixture.selection.isLoaded(toPageRef(101))).toBe(false);
    await fixture.kernel.destroy();
  });

  it('readText rejects permission-denied without doc.text.copy, before any read', async () => {
    const fixture = await boot([pageA], SELECT_ONLY);
    const denied = { code: 'permission-denied', permission: 'doc.text.copy' };
    // Refused whether or not anything is selected: the answer never depends on the selection.
    await expect(fixture.selection.readText()).rejects.toMatchObject(denied);
    fixture.selection.select({ page: toPageRef(101), start: 0, count: 5 });
    await settle();
    await expect(fixture.selection.readText()).rejects.toMatchObject(denied);
    await expect(
      fixture.selection.readTextInRange(fixture.selection.getRange()!),
    ).rejects.toMatchObject(denied);
    expect(fixture.textReads).not.toHaveBeenCalled();
    await fixture.kernel.destroy();
  });
});

describe('selection — programmatic selection', () => {
  it('select({ page, start, count }) materializes segments and a round-trippable range', async () => {
    const { kernel, selection } = await boot([pageA]);
    selection.select({ page: toPageRef(101), start: 1, count: 3 });
    await settle(); // geometry warms, the page-loaded recompute fills the segments
    expect(selection.hasSelection()).toBe(true);
    expect(selection.listSegments(toPageRef(101)).length).toBeGreaterThan(0);
    expect(selection.listRects(toPageRef(101)).length).toBe(1);
    const range = selection.getRange()!;
    expect(range).toEqual({
      start: { page: toPageRef(101), index: 1 },
      end: { page: toPageRef(101), index: 4 },
    });
    // Round trip: the range is a valid select() input.
    selection.select(range);
    await settle();
    expect(selection.getRange()).toEqual(range);
    await kernel.destroy();
  });

  it('an empty range clears; an unknown page is not-found', async () => {
    const { kernel, selection } = await boot([pageA]);
    selection.select({ page: toPageRef(101), start: 2, count: 2 });
    await settle();
    selection.select({ page: toPageRef(101), start: 2, count: 0 });
    expect(selection.hasSelection()).toBe(false);
    expect(() => selection.select({ page: toPageRef(999), start: 0, count: 1 })).toThrow(
      expect.objectContaining({ code: 'not-found' }),
    );
    await kernel.destroy();
  });

  it('selectAll spans every page and clamps its open end once geometry loads', async () => {
    const { kernel, selection } = await boot([pageA, pageB]);
    selection.selectAll();
    await settle();
    const range = selection.getRange()!;
    expect(range.start).toEqual({ page: toPageRef(101), index: 0 });
    expect(range.end).toEqual({ page: toPageRef(102), index: 3 }); // clamped to page B's charCount
    expect(selection.listSelectedPages()).toEqual([toPageRef(101), toPageRef(102)]);
    await kernel.destroy();
  });

  it('selectPage takes one page; selectWordAt takes the word under a point', async () => {
    const { kernel, selection } = await boot([pageA, pageW]);
    selection.selectPage(toPageRef(103));
    await settle();
    expect(selection.getRange()).toEqual({
      start: { page: toPageRef(103), index: 0 },
      end: { page: toPageRef(103), index: 5 },
    });
    expect(selection.selectWordAt(toPageRef(103), { x: 36, y: 5 })).toBe(true); // over "wo"
    expect(selection.getRange()).toEqual({
      start: { page: toPageRef(103), index: 3 },
      end: { page: toPageRef(103), index: 5 },
    });
    expect(selection.selectWordAt(toPageRef(103), { x: 150, y: 50 })).toBe(false); // blank space
    expect(selection.isSelecting()).toBe(false); // programmatic: born settled
    await kernel.destroy();
  });
});

describe('selection — page arguments', () => {
  it('verbs take a ref or an index, and refuse a page that is not in the document', async () => {
    const { kernel, selection } = await boot([pageA, pageW]);
    selection.selectPage(1);
    await settle();
    expect(selection.getRange()).toEqual({
      start: { page: toPageRef(103), index: 0 },
      end: { page: toPageRef(103), index: 5 },
    });
    expect(selection.selectWordAt(1, { x: 36, y: 5 })).toBe(true); // over "wo"
    expect(selection.getRange()!.start).toEqual({ page: toPageRef(103), index: 3 });
    expect(selection.selectLineAt(toPageRef(103), { x: 14, y: 5 })).toBe(true);
    expect(selection.getRange()!.start).toEqual({ page: toPageRef(103), index: 0 });

    const notFound = expect.objectContaining({ code: 'not-found' });
    expect(() => selection.selectPage(2)).toThrow(notFound);
    expect(() => selection.selectPage(toPageRef(999))).toThrow(notFound);
    expect(() => selection.selectWordAt(-1, { x: 14, y: 5 })).toThrow(notFound);
    expect(() => selection.selectLineAt(5, { x: 14, y: 5 })).toThrow(notFound);
    expect(() => selection.extendTo(toPageRef(999), { x: 14, y: 5 })).toThrow(notFound);
    expect(selection.getRange()!.start).toEqual({ page: toPageRef(103), index: 0 }); // untouched
    await kernel.destroy();
  });

  it('reads take a ref or an index, and are empty for a page that is not in the document', async () => {
    const { kernel, selection } = await boot([pageA, pageW]);
    selection.selectAll();
    await settle();
    expect(selection.listSegments(1).length).toBeGreaterThan(0);
    expect(selection.listSegments(1)).toBe(selection.listSegments(toPageRef(103)));
    expect(selection.listRects(0)).toBe(selection.listRects(toPageRef(101)));
    expect(selection.listSegments(7)).toEqual([]);
    expect(selection.listRects(toPageRef(999))).toEqual([]);
    await kernel.destroy();
  });
});

describe('selection — readText', () => {
  it('slices through the charMap (a dropped char contributes nothing)', async () => {
    const { kernel, selection } = await boot([pageB]);
    selection.select({ page: toPageRef(102), start: 0, count: 3 });
    await settle();
    await expect(selection.readText()).resolves.toBe('AB');
    selection.select({ page: toPageRef(102), start: 2, count: 1 });
    await settle();
    await expect(selection.readText()).resolves.toBe('B');
    await kernel.destroy();
  });

  it('joins pages with \\n and caches page text across calls', async () => {
    const fixture = await boot([pageA, pageB]);
    fixture.selection.selectAll();
    await settle();
    await expect(fixture.selection.readText()).resolves.toBe('Hello!\nAB');
    await expect(fixture.selection.readText()).resolves.toBe('Hello!\nAB');
    expect(fixture.textReads).toHaveBeenCalledTimes(2); // once per page, cached after
    await fixture.kernel.destroy();
  });

  it('readTextInRange reads any range without touching the selection; readText is empty without one', async () => {
    const { kernel, selection } = await boot([pageA, pageB]);
    await expect(selection.readText()).resolves.toBe('');
    await expect(
      selection.readTextInRange({
        start: { page: toPageRef(101), index: 1 },
        end: { page: toPageRef(102), index: 0 }, // ends at the page boundary
      }),
    ).resolves.toBe('ello!');
    expect(selection.hasSelection()).toBe(false);
    const aborted = new AbortController();
    aborted.abort();
    await expect(selection.readText({ signal: aborted.signal })).resolves.toBe(''); // nothing selected: nothing to cancel
    selection.selectAll();
    await expect(selection.readText({ signal: aborted.signal })).rejects.toMatchObject({
      code: 'operation-cancelled',
    });
    await kernel.destroy();
  });
});

describe('selection — cancelling', () => {
  it('a signal stops a text read at once; the page read it started still fills the cache', async () => {
    const fixture = await boot([pageA]);
    fixture.selection.selectAll();
    await settle();
    let release: (text: PageTextSnapshot) => void = () => {};
    fixture.textReads.mockImplementationOnce(
      () => new Promise<PageTextSnapshot>((resolve) => (release = resolve)),
    );
    const controller = new AbortController();
    const reading = fixture.selection.readText({ signal: controller.signal });
    await settle();
    controller.abort();
    await expect(reading).rejects.toMatchObject({ code: 'operation-cancelled' });

    release(pageA.text);
    await expect(fixture.selection.readText()).resolves.toBe('Hello!');
    expect(fixture.textReads).toHaveBeenCalledTimes(1); // the cancelled read's answer was kept
    await fixture.kernel.destroy();
  });

  it('a signal that already fired starts no read', async () => {
    const fixture = await boot([pageA]);
    fixture.selection.selectAll();
    await settle();
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      fixture.selection.readTextInRange(fixture.selection.getRange()!, { signal: aborted.signal }),
    ).rejects.toMatchObject({ code: 'operation-cancelled' });
    expect(fixture.textReads).not.toHaveBeenCalled();
    await fixture.kernel.destroy();
  });
});

describe('selection — the gesture fact', () => {
  it('tracks the drag: active from beginGestureAt, settled at endGesture, which commits once', async () => {
    const { kernel, selection } = await boot([pageA]);
    await selection.ensureLoaded(toPageRef(101));
    const commits: unknown[] = [];
    selection.onCommitted((event) => commits.push(event.range));
    expect(selection.isSelecting()).toBe(false);
    expect(selection.beginGestureAt(toPageRef(101), { x: 14, y: 5 })).toBe(true);
    expect(selection.isSelecting()).toBe(true);
    selection.extendTo(toPageRef(101), { x: 30, y: 5 });
    expect(selection.isSelecting()).toBe(true);
    selection.endGesture();
    expect(selection.isSelecting()).toBe(false);
    expect(selection.hasSelection()).toBe(true); // the selection survives settling
    expect(commits).toEqual([
      { start: { page: toPageRef(101), index: 0 }, end: { page: toPageRef(101), index: 3 } },
    ]);
    // Over blank space nothing opens.
    expect(selection.beginGestureAt(toPageRef(101), { x: 150, y: 50 })).toBe(false);
    await kernel.destroy();
  });

  it('programmatic selections are born settled and never commit', async () => {
    const { kernel, selection } = await boot([pageA]);
    const commits: unknown[] = [];
    selection.onCommitted((event) => commits.push(event));
    selection.select({ page: toPageRef(101), start: 0, count: 4 });
    await settle();
    expect(selection.isSelecting()).toBe(false);
    expect(selection.getAnchor()).not.toBeNull();
    expect(commits).toEqual([]);
    await kernel.destroy();
  });

  it('derived recomputes never touch the fact mid-gesture; clear leaves it to the gesture owner', async () => {
    const fixture = await boot([pageA]);
    await fixture.selection.ensureLoaded(toPageRef(101));
    fixture.selection.beginGestureAt(toPageRef(101), { x: 14, y: 5 });
    fixture.rotateAll(); // registry refresh → recompute
    await settle();
    expect(fixture.selection.isSelecting()).toBe(true);
    fixture.selection.clear();
    expect(fixture.selection.isSelecting()).toBe(true);
    fixture.selection.endGesture(); // nothing to commit
    expect(fixture.selection.isSelecting()).toBe(false);
    await fixture.kernel.destroy();
  });
});

describe('selection — the declared state', () => {
  it("reads the page's State fields, and follows a drag", async () => {
    const { kernel, selection } = await boot([pageA, pageB]);
    expect(selectionState.read(selection)).toEqual(selectionState.empty);

    await selection.ensureLoaded(toPageRef(101));
    selection.beginGestureAt(toPageRef(101), { x: 14, y: 5 });
    selection.extendTo(toPageRef(101), { x: 30, y: 5 });
    expect(selectionState.read(selection)).toEqual({
      hasSelection: true,
      isSelecting: true,
      range: { start: { page: toPageRef(101), index: 0 }, end: { page: toPageRef(101), index: 3 } },
      pages: [toPageRef(101)],
    });
    selection.endGesture();
    expect(selectionState.read(selection).isSelecting).toBe(false);

    // Unchanged fields keep their values, so a reader compares them field by field.
    const before = selectionState.read(selection);
    const after = selectionState.read(selection);
    expect(after.range).toBe(before.range);
    expect(after.pages).toBe(before.pages);
    await kernel.destroy();
  });
});

/** A press on page A at its first glyph, then a move of `travelledPx` viewport pixels onto its third. */
function pressAndDrag(
  interaction: { dispatchPointer(sample: PointerSample): void },
  travelledPx: number,
): void {
  const sample = (phase: PointerSample['phase'], x: number, pageX: number): PointerSample => ({
    phase,
    viewport: { x, y: 0 },
    page: { ref: toPageRef(101), point: { x: pageX, y: 5 } },
    modifiers: { shift: false, alt: false, ctrl: false, meta: false },
    pointerType: 'mouse',
  });
  interaction.dispatchPointer(sample('down', 0, 14));
  interaction.dispatchPointer(sample('move', travelledPx, 30));
  interaction.dispatchPointer(sample('up', travelledPx, 30));
}

describe('selection — settings', () => {
  it('start from the defaults, with what the app registered merged over them', async () => {
    const { kernel, selection } = await boot([pageA], ALL, { handles: { color: '#e91e63' } });
    expect(selection.getSettings()).toEqual({
      ...SELECTION_DEFAULTS,
      handles: { ...SELECTION_DEFAULTS.handles, color: '#e91e63' },
    });
    await kernel.destroy();
  });

  it('a drag threshold change applies to the next press', async () => {
    const fixture = await boot([pageA]);
    await fixture.selection.ensureLoaded(toPageRef(101));
    const interaction = fixture.kernel.capability(InteractionToken, 'd');

    pressAndDrag(interaction, 6); // past the default 4 px: a drag selects
    expect(fixture.selection.getRange()).toEqual({
      start: { page: toPageRef(101), index: 0 },
      end: { page: toPageRef(101), index: 3 },
    });

    fixture.selection.updateSettings({ dragThresholdPx: 10 });
    pressAndDrag(interaction, 6); // within 10 px: a click, which clears
    expect(fixture.selection.hasSelection()).toBe(false);
    await fixture.kernel.destroy();
  });

  it('a color change keeps what it leaves out, fires once, and reset goes back to what was registered', async () => {
    const { kernel, selection } = await boot([pageA], ALL, { color: 'rgb(0 0 255 / 0.3)' });
    const changes: unknown[] = [];
    selection.onSettingsChanged((event) => changes.push(event.changedKeys));

    selection.updateSettings({ handles: { color: '#e91e63' } });
    expect(selection.getSettings().handles).toEqual({
      color: '#e91e63',
      shadow: SELECTION_DEFAULTS.handles.shadow,
    });
    selection.updateSettings({ color: null }); // back to the viewer's accent
    expect(selection.getSettings().color).toBeNull();
    expect(changes).toEqual([['handles'], ['color']]);

    selection.resetSettings();
    expect(selection.getSettings()).toEqual({ ...SELECTION_DEFAULTS, color: 'rgb(0 0 255 / 0.3)' });
    await kernel.destroy();
  });
});

describe('selection — the anchor', () => {
  it('is null without a selection, and unions the page segments with one', async () => {
    const { kernel, selection } = await boot([pageA]);
    expect(selection.getAnchor()).toBeNull();
    selection.select({ page: toPageRef(101), start: 1, count: 3 });
    await settle();
    const anchor = selection.getAnchor()!;
    expect(anchor.page).toEqual(toPageRef(101));
    // Glyphs are 8px cells starting at x=10: chars 1..3 span x 18..42.
    expect(anchor.bounds.x).toBeCloseTo(18);
    expect(anchor.bounds.width).toBeCloseTo(24);
    expect(anchor.bounds.height).toBeGreaterThan(0);
    await kernel.destroy();
  });

  it('anchors a cross-page selection on the end page', async () => {
    const { kernel, selection } = await boot([pageA, pageB]);
    selection.selectAll();
    await settle();
    expect(selection.getAnchor()!.page).toEqual(toPageRef(102));
    await kernel.destroy();
  });
});

describe('selection — reads are reference-stable', () => {
  it('returns the same snapshot, page list and rects until the selection changes', async () => {
    const { kernel, selection } = await boot([pageA]);
    selection.select({ page: toPageRef(101), start: 0, count: 2 });
    await settle();
    expect(selection.getSnapshot()).toBe(selection.getSnapshot());
    expect(selection.listSelectedPages()).toBe(selection.listSelectedPages());
    expect(selection.listRects(toPageRef(101))).toBe(selection.listRects(toPageRef(101)));
    expect(selection.listSegments(toPageRef(101))).toBe(selection.listSegments(toPageRef(101)));
    const before = selection.getSnapshot();
    selection.select({ page: toPageRef(101), start: 0, count: 3 });
    expect(selection.getSnapshot()).not.toBe(before);
    await kernel.destroy();
  });

  it('keeps the range and the page list when only the gesture or the highlight changes', async () => {
    const { kernel, selection } = await boot([pageA]);
    selection.select({ page: toPageRef(101), start: 0, count: 2 });
    await settle();
    const [range, pages] = [selection.getRange(), selection.listSelectedPages()];
    selection.setHighlightVisible(false);
    selection.beginGesture();
    expect(selection.getRange()).toBe(range);
    expect(selection.listSelectedPages()).toBe(pages);
    selection.endGesture();
    await kernel.destroy();
  });
});

describe('selection — events', () => {
  it('onChanged carries the range and the pages; onCleared follows a clear', async () => {
    const { kernel, selection } = await boot([pageA]);
    await selection.ensureLoaded(toPageRef(101));
    const log: string[] = [];
    selection.onChanged((event) =>
      log.push(`changed:${event.range ? event.range.end.index : '-'}:${event.pages.length}`),
    );
    selection.onCleared(() => log.push('cleared'));
    selection.select({ page: toPageRef(101), start: 0, count: 2 });
    selection.beginGestureAt(toPageRef(101), { x: 14, y: 5 });
    selection.extendTo(toPageRef(101), { x: 30, y: 5 });
    selection.endGesture();
    selection.clear();
    selection.clear(); // clearing nothing is not a change
    expect(log).toEqual(['changed:2:1', 'changed:1:1', 'changed:3:1', 'changed:-:0', 'cleared']);
    await kernel.destroy();
  });

  it('fires only when the range or its segments change', async () => {
    const fixture = await boot([pageA]);
    await fixture.selection.ensureLoaded(toPageRef(101));
    let changes = 0;
    fixture.selection.onChanged(() => changes++);
    fixture.selection.beginGestureAt(toPageRef(101), { x: 14, y: 5 });
    fixture.selection.extendTo(toPageRef(101), { x: 30, y: 5 });
    const snapshot = fixture.selection.getSnapshot();
    fixture.selection.extendTo(toPageRef(101), { x: 31, y: 5 }); // the same glyph
    fixture.selection.select(fixture.selection.getRange()!); // the same range
    expect(changes).toBe(2);
    expect(fixture.selection.getSnapshot()).toBe(snapshot);
    fixture.rotateAll(); // page space is unrotated: the segments stay the same
    await settle();
    expect(changes).toBe(2);
    await fixture.kernel.destroy();
  });

  it("a boundary page's geometry arriving mid-selection fills its segments and fires onChanged", async () => {
    const { kernel, selection } = await boot([pageA, pageB]);
    const pageCounts: number[] = [];
    selection.onChanged((event) => pageCounts.push(event.pages.length));
    selection.selectAll();
    expect(pageCounts).toEqual([0]); // nothing loaded yet: the range, no segments
    await settle();
    expect(pageCounts.length).toBeGreaterThan(1);
    expect(pageCounts[pageCounts.length - 1]).toBe(2);
    await kernel.destroy();
  });

  it('a throwing listener neither breaks its siblings nor the write', async () => {
    const { kernel, selection } = await boot([pageA]);
    const seen: number[] = [];
    selection.onChanged(() => {
      throw new Error('boom');
    });
    selection.onChanged(() => seen.push(1));
    expect(() => selection.select({ page: toPageRef(101), start: 0, count: 2 })).not.toThrow();
    expect(seen).toEqual([1]);
    expect(selection.hasSelection()).toBe(true);
    await kernel.destroy();
  });
});

const origin = { kind: 'local', sessionId: 's1', subject: null, at: new Date(1).toISOString() };
const applied = (pageObjectNumber: number, status = 'applied') => ({
  page: toPageRef(pageObjectNumber),
  status,
});

describe('selection — invalidation', () => {
  it('an applied redaction clears the selection and re-reads the page geometry', async () => {
    const fixture = await boot([pageA]);
    fixture.selection.select({ page: toPageRef(101), start: 0, count: 4 });
    await settle();
    expect(fixture.geometryReads).toHaveBeenCalledTimes(1);
    fixture.emit({ type: 'redaction.applied', origin, results: [applied(101)] });
    expect(fixture.selection.hasSelection()).toBe(false);
    await settle();
    expect(fixture.geometryReads).toHaveBeenCalledTimes(2);
    await fixture.kernel.destroy();
  });

  it('a redaction that applied nothing leaves the selection and the geometry alone', async () => {
    const fixture = await boot([pageA]);
    fixture.selection.select({ page: toPageRef(101), start: 0, count: 4 });
    await settle();
    fixture.emit({ type: 'redaction.applied', origin, results: [applied(101, 'skipped')] });
    await settle();
    expect(fixture.selection.hasSelection()).toBe(true);
    expect(fixture.geometryReads).toHaveBeenCalledTimes(1);
    await fixture.kernel.destroy();
  });

  it('a flattened page clears the selection and re-reads its geometry and text', async () => {
    const fixture = await boot([pageA]);
    fixture.selection.selectAll();
    await settle();
    await expect(fixture.selection.readText()).resolves.toBe('Hello!');
    fixture.emit({
      type: 'pages.flattened',
      origin,
      pages: [toPageRef(101)],
      results: [applied(101)],
    });
    expect(fixture.selection.hasSelection()).toBe(false);
    await settle();
    expect(fixture.geometryReads).toHaveBeenCalledTimes(2);
    fixture.selection.selectAll();
    await fixture.selection.readText();
    expect(fixture.textReads).toHaveBeenCalledTimes(2);
    await fixture.kernel.destroy();
  });

  it('isLoaded tracks the geometry actually held across a content change', async () => {
    // Regression: the loaded flag outlived a content change, so isLoaded(page)
    // reported true while the page had no geometry to hit-test.
    const fixture = await boot([pageA]);
    await fixture.selection.ensureLoaded(toPageRef(101));
    expect(fixture.selection.isLoaded(toPageRef(101))).toBe(true);
    expect(fixture.selection.isOverText(toPageRef(101), { x: 46, y: 5 })).toBe(true); // glyph 4
    // The redaction leaves two glyphs on the page.
    fixture.replacePage({
      ...pageA,
      geometry: simpleGeometry(2),
      text: { text: 'He', charCount: 2 },
    });
    fixture.emit({ type: 'redaction.applied', origin, results: [applied(101)] });
    await settle();
    expect(fixture.selection.isLoaded(toPageRef(101))).toBe(true);
    expect(fixture.selection.isOverText(toPageRef(101), { x: 14, y: 5 })).toBe(true); // glyph 0
    expect(fixture.selection.isOverText(toPageRef(101), { x: 46, y: 5 })).toBe(false); // gone
    await fixture.kernel.destroy();
  });

  it('a failed re-read leaves the page unloaded with no geometry, and a later warm retries', async () => {
    const fixture = await boot([pageA]);
    await fixture.selection.ensureLoaded(toPageRef(101));
    fixture.failing.add(101);
    fixture.emit({ type: 'redaction.applied', origin, results: [applied(101)] });
    await settle();
    expect(fixture.selection.isLoaded(toPageRef(101))).toBe(false);
    expect(fixture.selection.isOverText(toPageRef(101), { x: 14, y: 5 })).toBe(false);
    fixture.failing.delete(101);
    await fixture.selection.ensureLoaded(toPageRef(101));
    expect(fixture.selection.isLoaded(toPageRef(101))).toBe(true);
    expect(fixture.selection.isOverText(toPageRef(101), { x: 14, y: 5 })).toBe(true);
    await fixture.kernel.destroy();
  });

  it('clears when an endpoint page leaves the registry', async () => {
    const fixture = await boot([pageA, pageB]);
    fixture.selection.selectAll();
    await settle();
    expect(fixture.selection.hasSelection()).toBe(true);
    fixture.removePage(102);
    await settle();
    expect(fixture.selection.hasSelection()).toBe(false);
    expect(fixture.selection.isLoaded(toPageRef(102))).toBe(false);
    await fixture.kernel.destroy();
  });

  it('closing the document disposes the instance: a late geometry read is dropped silently', async () => {
    const fixture = await boot([pageA]);
    const pending = fixture.selection.ensureLoaded(toPageRef(101));
    await fixture.kernel.documents.close('d');
    await expect(pending).resolves.toBeUndefined();
    expect(isPluginError(new Error('x'))).toBe(false);
    await fixture.kernel.destroy();
  });
});

describe('selection — what stays loaded', () => {
  const many: PageFixture[] = Array.from({ length: KEPT_TEXT_LAYOUTS + 4 }, (_, index) => ({
    pageObjectNumber: 200 + index,
    geometry: simpleGeometry(4),
    text: { text: 'abcd', charCount: 4 },
  }));
  const ref = (index: number) => toPageRef(200 + index);

  it('keeps the pages used last, a page a layer holds and the pages of the selection; the rest is read again when asked', async () => {
    const fixture = await boot(many);
    const { selection } = fixture;
    const release = selection.hold(ref(0)); // a layer shows the first page
    selection.select({ page: ref(1), start: 0, count: 2 });
    for (let index = 2; index < many.length; index++) await selection.ensureLoaded(ref(index));
    await settle();
    // Eighteen pages were loaded beside the two: the two used longest ago went.
    expect(selection.isLoaded(ref(0))).toBe(true);
    expect(selection.isLoaded(ref(1))).toBe(true);
    expect(selection.isLoaded(ref(2))).toBe(false);
    expect(selection.isLoaded(ref(3))).toBe(false);
    expect(selection.isLoaded(ref(4))).toBe(true);
    expect(selection.isLoaded(ref(many.length - 1))).toBe(true);
    expect(selection.listSegments(ref(1))).toHaveLength(1);

    const reads = fixture.geometryReads.mock.calls.length;
    await selection.ensureLoaded(ref(2));
    expect(fixture.geometryReads.mock.calls.length).toBe(reads + 1);
    expect(selection.isLoaded(ref(2))).toBe(true);

    release();
    release(); // a second call of the same release changes nothing
    await fixture.kernel.destroy();
  });

  it('lets the pages of a selection go once it is cleared', async () => {
    const fixture = await boot(many);
    const { selection } = fixture;
    selection.select({ page: ref(0), start: 0, count: 2 });
    await settle();
    selection.clear();
    for (let index = 1; index < many.length; index++) await selection.ensureLoaded(ref(index));
    await settle();
    expect(selection.isLoaded(ref(0))).toBe(false);
    await fixture.kernel.destroy();
  });
});
