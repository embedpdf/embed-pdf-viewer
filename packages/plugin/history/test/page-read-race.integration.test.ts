import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createKernel, type Engine } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import type { Annotation, DocumentHandle } from '@embedpdf/engine-core/runtime';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import {
  AnnotationToken,
  type AnnotationHostCapability,
} from '@embedpdf/plugin-annotation/contract/host';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { historyPlugin, HistoryToken, type HistoryCapability } from '../src';

/**
 * Delete, undo, redo on a real engine, with the page read an undo asks for
 * answered late or not at all, as a server's read is when it arrives after
 * the answer to a later write.
 */

const here = dirname(fileURLToPath(import.meta.url));
const fixture = resolve(here, '../../../engine/main/test/fixtures/hello_world.pdf');

/**
 * The engine, with a gate behind the page reads of annotations: while it is
 * held, a read is made at once and its answer waits, so it lands as the page
 * was when the read was made.
 */
function gated(engine: Engine) {
  let waiting: ((fail: Error | null) => void)[] | null = null;
  let handle: DocumentHandle | null = null;
  const gate = (target: DocumentHandle): DocumentHandle =>
    new Proxy(target, {
      get(doc, name) {
        const value = Reflect.get(doc, name, doc);
        if (name !== 'annotations') return typeof value === 'function' ? value.bind(doc) : value;
        const annotations = value as DocumentHandle['annotations'];
        return new Proxy(annotations, {
          get(inner, member) {
            const real = Reflect.get(inner, member, inner);
            if (member !== 'list') return typeof real === 'function' ? real.bind(inner) : real;
            return (options?: { pages?: unknown }) => {
              const read = inner.list(options as never);
              if (!waiting || !options?.pages) return read;
              const queue = waiting;
              return read.then(
                (answer) =>
                  new Promise((land, fail) =>
                    queue.push((error) => (error ? fail(error) : land(answer))),
                  ),
              );
            };
          },
        });
      },
    });
  const wrapped = new Proxy(engine, {
    get(target, name) {
      if (name === 'open') {
        return (...args: Parameters<Engine['open']>) => {
          const task = target.open(...args);
          const opened = task.then((doc) => (handle = gate(doc)));
          return Object.assign(opened, { abort: task.abort?.bind(task) });
        };
      }
      const value = Reflect.get(target, name, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const letGo = (error: Error | null) => {
    const queue = waiting ?? [];
    waiting = null;
    for (const go of queue) go(error);
  };
  return {
    engine: wrapped as Engine,
    handle: () => handle!,
    hold: () => {
      waiting = [];
    },
    held: () => waiting?.length ?? 0,
    /** Land the read that waits longest, and keep holding the others and those to come. */
    releaseOne: () => waiting?.shift()?.(null),
    release: () => letGo(null),
    fail: (error: Error) => letGo(error),
  };
}

const subtypes = (annotations: readonly Annotation[]) =>
  annotations.map((each) => each.subtype).sort();

let engine: Engine;
beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
});
afterAll(async () => {
  await engine.destroy();
});

async function boot() {
  const gate = gated(engine);
  const kernel = createKernel({
    engine: gate.engine,
    plugins: [interactionPlugin(), annotationPlugin(), historyPlugin()],
  });
  const bytes = new Uint8Array(await readFile(fixture));
  await kernel.documents.open({ kind: 'bytes', id: `race-${Math.random()}`, bytes });
  const annotation: AnnotationHostCapability = kernel.capability(AnnotationToken);
  const history: HistoryCapability = kernel.capability(HistoryToken);
  await annotation.refresh();
  const answered = () =>
    new Promise<void>((done, fail) => {
      const offs = [
        history.onUndone(() => {
          offs.forEach((off) => off());
          done();
        }),
        history.onUndoFailed((event) => {
          offs.forEach((off) => off());
          fail(event.error);
        }),
      ];
    });
  return {
    annotation,
    history,
    gate,
    truth: async () => subtypes((await gate.handle().annotations.list()).annotations),
    view: () => subtypes(annotation.list()),
    async step(direction: 'undo' | 'redo') {
      const done = answered();
      history[direction]();
      await done;
    },
    async quiet() {
      for (let tries = 0; tries < 20; tries += 1) await new Promise((go) => setTimeout(go, 5));
      await annotation.whenSynced();
    },
    destroy: () => kernel.destroy(),
  };
}

/** Let every held read land, so a test that failed half way doesn't leave the document waiting. */
const letReadsLand = (booted: { gate: { release(): void } }) => booted.gate.release();

describe('delete, undo, redo', () => {
  it('shows what the engine holds when the page read of the undo lands after the redo', async () => {
    const booted = await boot();
    try {
      const { annotation, history, gate } = booted;
      const created = await annotation.create(0, {
        subtype: 'square',
        box: { x: 100, y: 100, width: 60, height: 40 },
      });
      await booted.quiet();
      history.clear();
      const before = await booted.truth();
      expect(before).toContain('square');

      await annotation.delete(created.annotation.ref);
      await booted.quiet();
      const without = await booted.truth();
      expect(without).not.toContain('square');

      gate.hold();
      await booted.step('undo');
      // The undo's page read is made (the square is back in it), and its answer is on the way.
      for (let tries = 0; tries < 50 && gate.held() === 0; tries += 1) {
        await new Promise((go) => setTimeout(go, 5));
      }
      expect(gate.held()).toBe(1);
      await booted.step('redo');
      // The redo is confirmed and the undo's read hasn't landed: the square is gone already.
      expect(booted.view()).toEqual(without);
      gate.release();
      await booted.quiet();

      expect(await booted.truth()).toEqual(without);
      expect(booted.view()).toEqual(without);
    } finally {
      await booted.destroy();
    }
  });

  it('shows a delete by hand over the undo while its page read is on its way', async () => {
    const booted = await boot();
    try {
      const { annotation, history, gate } = booted;
      const created = await annotation.create(0, {
        subtype: 'square',
        box: { x: 100, y: 100, width: 60, height: 40 },
      });
      await booted.quiet();
      history.clear();
      await annotation.delete(created.annotation.ref);
      await booted.quiet();
      const without = await booted.truth();

      gate.hold();
      await booted.step('undo');
      for (let tries = 0; tries < 50 && gate.held() === 0; tries += 1) {
        await new Promise((go) => setTimeout(go, 5));
      }
      // Not a redo: the user deletes the square that came back.
      await annotation.delete(created.annotation.ref);
      expect(await booted.truth()).toEqual(without);
      expect(booted.view()).toEqual(without);
      gate.release();
      await booted.quiet();
      expect(booted.view()).toEqual(without);
    } finally {
      await booted.destroy();
    }
  });

  it('shows what the engine holds through a second undo and redo, as each read lands', async () => {
    const booted = await boot();
    try {
      const { annotation, history, gate } = booted;
      const created = await annotation.create(0, {
        subtype: 'square',
        box: { x: 100, y: 100, width: 60, height: 40 },
      });
      await booted.quiet();
      history.clear();
      await annotation.delete(created.annotation.ref);
      await booted.quiet();
      const without = await booted.truth();
      const pause = () => new Promise((go) => setTimeout(go, 50));

      gate.hold();
      await booted.step('undo');
      for (let tries = 0; tries < 50 && gate.held() === 0; tries += 1) {
        await new Promise((go) => setTimeout(go, 5));
      }
      await booted.step('redo');
      await booted.step('undo');
      await booted.step('redo');
      expect(await booted.truth()).toEqual(without);
      expect(booted.view()).toEqual(without);
      // The first undo's read lands; the second one's is asked for, and held.
      gate.releaseOne();
      await pause();
      expect(booted.view()).toEqual(without);
      gate.release();
      await booted.quiet();
      expect(booted.view()).toEqual(without);
    } finally {
      letReadsLand(booted);
      await booted.destroy();
    }
  });

  it('holds a created annotation as the engine made it once `create()` has answered', async () => {
    const booted = await boot();
    try {
      const { annotation, history, gate } = booted;
      const first = await annotation.create(0, {
        subtype: 'square',
        box: { x: 100, y: 100, width: 60, height: 40 },
      });
      await booted.quiet();
      history.clear();
      await annotation.delete(first.annotation.ref);
      await booted.quiet();

      gate.hold();
      await booted.step('undo');
      for (let tries = 0; tries < 50 && gate.held() === 0; tries += 1) {
        await new Promise((go) => setTimeout(go, 5));
      }
      // A page read is on its way. A new annotation is created meanwhile.
      let announced = 0;
      const off = annotation.onCreated(() => (announced += 1));
      const made = await annotation.create(0, {
        subtype: 'circle',
        box: { x: 300, y: 300, width: 60, height: 40 },
      });
      off();
      const read = annotation.get(made.annotation.ref);
      expect(made.annotation.nm).not.toBeNull();
      expect({ announced, nm: read?.nm, createdAt: read?.createdAt }).toEqual({
        announced: 1,
        nm: made.annotation.nm,
        createdAt: made.annotation.createdAt,
      });
      gate.release();
      await booted.quiet();
    } finally {
      letReadsLand(booted);
      await booted.destroy();
    }
  });

  it('shows an edit made outside this viewer over ours while the page read of an undo is on its way', async () => {
    const booted = await boot();
    try {
      const { annotation, history, gate } = booted;
      const square = await annotation.create(0, {
        subtype: 'square',
        box: { x: 100, y: 100, width: 60, height: 40 },
      });
      const circle = await annotation.create(0, {
        subtype: 'circle',
        box: { x: 300, y: 300, width: 60, height: 40 },
        color: '#111111',
      });
      await booted.quiet();
      history.clear();
      await annotation.delete(square.annotation.ref);
      await booted.quiet();
      const colorOf = (each: Annotation | null | undefined) =>
        (each as { color?: string } | null | undefined)?.color;
      const circleRef = JSON.stringify(circle.annotation.ref);
      const colorHeld = async () =>
        colorOf(
          (await gate.handle().annotations.list()).annotations.find(
            (each) => JSON.stringify(each.ref) === circleRef,
          ),
        );

      gate.hold();
      await booted.step('undo');
      for (let tries = 0; tries < 50 && gate.held() === 0; tries += 1) {
        await new Promise((go) => setTimeout(go, 5));
      }
      // The square's page read is on its way. We recolor the circle, and the engine confirms it.
      await annotation.update(circle.annotation.ref, { subtype: 'circle', color: '#222222' });
      // Then it is recolored by a change this viewer didn't make: the engine's own verb.
      await gate.handle().apply({
        ops: [
          {
            type: 'annotations.update',
            ref: circle.annotation.ref,
            patch: { subtype: 'circle', color: '#333333' },
          },
        ],
      });
      await new Promise((go) => setTimeout(go, 50));
      const held = await colorHeld();
      expect(held).toBe('#333333');
      expect(colorOf(annotation.get(circle.annotation.ref))).toBe(held);
      gate.release();
      await booted.quiet();
      expect(colorOf(annotation.get(circle.annotation.ref))).toBe(held);
    } finally {
      letReadsLand(booted);
      await booted.destroy();
    }
  });

  it('shows what the engine holds after the page read of the undo failed', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const booted = await boot();
    try {
      const { annotation, history, gate } = booted;
      const created = await annotation.create(0, {
        subtype: 'square',
        box: { x: 100, y: 100, width: 60, height: 40 },
      });
      await booted.quiet();
      history.clear();
      const before = await booted.truth();

      await annotation.delete(created.annotation.ref);
      await booted.quiet();

      gate.hold();
      await booted.step('undo');
      for (let tries = 0; tries < 50 && gate.held() === 0; tries += 1) {
        await new Promise((go) => setTimeout(go, 5));
      }
      gate.fail(new Error('offline'));
      await booted.quiet();
      // The undo is in the engine, and the viewer shows it.
      expect(await booted.truth()).toEqual(before);
      expect(booted.view()).toEqual(before);

      // The user deletes the square again: it goes, in the engine and on screen.
      await annotation.delete(created.annotation.ref);
      await booted.quiet();
      expect(await booted.truth()).not.toContain('square');
      expect({ status: annotation.getStatus(), view: booted.view() }).toEqual({
        status: 'ready',
        view: await booted.truth(),
      });
    } finally {
      errors.mockRestore();
      await booted.destroy();
    }
  });
});
