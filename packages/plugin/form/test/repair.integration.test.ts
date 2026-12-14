/**
 * A repair, with the real plugin on a real engine. The engine answers a repair with counts, and
 * the fields as they are now come with the read its `forms.repaired` event starts. `repair()`
 * resolves once that read has landed, so the form it resolves to is the repaired one; the
 * document's close and the caller's cancel end the wait, since the repair itself is done.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createKernel } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { formPlugin } from '../src/form.plugin';
import { FormToken } from '../src/host-contract';

type LocalEngine = Awaited<ReturnType<typeof createLocalEngine>>;

const here = dirname(fileURLToPath(import.meta.url));
/** `linked_text` is in the form's list; two more fields are on the page only, until a repair. */
const fixturePath = resolve(
  here,
  '..',
  '..',
  '..',
  'engine',
  'main',
  'test',
  'fixtures',
  'orphan_widgets.pdf',
);

let engine: LocalEngine;
let orphans: Uint8Array;

beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  orphans = new Uint8Array(await readFile(fixturePath));
});
afterAll(async () => {
  await engine.destroy();
});

/** Let `count` tasks pass. */
const tasks = async (count: number): Promise<void> => {
  for (let passed = 0; passed < count; passed += 1) {
    await new Promise((done) => setTimeout(done, 0));
  }
};

async function boot() {
  const reports: unknown[] = [];
  /** Set to hold the answer to every read of the whole form from then on, until it is released. */
  let failNextRead = false;
  const reads: { held: { release: Promise<void>; asked(): void } | null } = { held: null };
  /** The document as the plugin gets it: its form answers `list()` once a hold is released. */
  const holding = <Handle extends object>(handle: Handle): Handle =>
    new Proxy(handle, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target) as unknown;
        if (prop === 'forms') return holding(value as object);
        if (typeof value !== 'function') return value;
        const call = value as (...args: unknown[]) => unknown;
        if (prop === 'with') {
          return (...args: unknown[]) => holding(call.apply(target, args) as object);
        }
        if (prop !== 'list') return call.bind(target);
        return (...args: unknown[]) => {
          if (failNextRead) {
            failNextRead = false;
            return Promise.reject(new Error('form unavailable'));
          }
          const { held } = reads;
          if (!held) return call.apply(target, args);
          held.asked();
          return held.release.then(() => call.apply(target, args));
        };
      },
    });
  const opening = new Proxy(engine, {
    get(target, prop) {
      if (prop === 'open') {
        return async (...args: Parameters<LocalEngine['open']>) =>
          holding(await target.open(...args));
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
    },
  });
  const kernel = createKernel({
    engine: opening,
    report: (error) => reports.push(error),
    plugins: [interactionPlugin(), formPlugin()],
  });
  const id = `repair-${Math.random()}`;
  await kernel.documents.open({ kind: 'bytes', id, bytes: orphans.slice() });
  const form = kernel.capability(FormToken);
  await form.refresh();
  let release!: () => void;
  let asked!: () => void;
  const reached = new Promise<void>((done) => (asked = done));
  return {
    kernel,
    form,
    reports,
    failNextFormRead: () => {
      failNextRead = true;
    },
    /** How each field got into the form, by name. */
    origins: (): Record<string, string> =>
      Object.fromEntries(form.list().map((field) => [field.name, field.origin] as const)),
    /** Hold the form's reads from now on. */
    hold: (): void => {
      reads.held = { release: new Promise<void>((done) => (release = done)), asked };
    },
    /** The form is being read again, and the repair's answer has reached the plugin. */
    reading: async (): Promise<void> => {
      await reached;
      await tasks(3);
    },
    release: (): void => {
      reads.held = null;
      release?.();
    },
    close: () => kernel.documents.close(id),
  };
}

const recoveredIn = (origins: Record<string, string>): number =>
  Object.values(origins).filter((origin) => origin === 'recovered').length;

describe('repair()', () => {
  it('keeps the repair counts when the reload fails and recovers on refresh', async () => {
    const session = await boot();
    try {
      const { form } = session;
      let resynced = 0;
      form.onResynced(() => resynced++);
      session.failNextFormRead();
      expect((await form.repair()).fieldsLinked).toBe(2);
      expect(form.getStatus()).toBe('error');
      expect(recoveredIn(session.origins())).toBe(2);
      expect(resynced).toBe(0);
      await form.refresh();
      expect(form.getStatus()).toBe('ready');
      expect(recoveredIn(session.origins())).toBe(0);
      expect(resynced).toBe(1);
    } finally {
      await session.kernel.destroy();
    }
  });

  it('resolves once the form is read again: the fields it linked are the form’s own', async () => {
    const session = await boot();
    try {
      const { form } = session;
      expect(recoveredIn(session.origins())).toBe(2);
      let resynced = 0;
      form.onResynced(() => (resynced += 1));
      session.hold();
      let resolved = false;
      const repairing = form.repair().then((repaired) => {
        resolved = true;
        return repaired;
      });
      await session.reading();
      // Repaired in the document, and the form not read yet: the call hasn't resolved to a
      // form that still lists the two fields as recovered.
      expect(recoveredIn(session.origins())).toBe(2);
      expect(resolved).toBe(false);
      session.release();
      const repaired = await repairing;
      expect(repaired.fieldsLinked).toBe(2);
      expect(resynced).toBe(1);
      expect(recoveredIn(session.origins())).toBe(0);
    } finally {
      session.release();
      await session.kernel.destroy();
    }
  });

  it('a document that closes meanwhile ends the wait, and nothing is reported', async () => {
    const session = await boot();
    try {
      session.hold();
      const repairing = session.form.repair();
      await session.reading();
      await session.close();
      expect((await repairing).fieldsLinked).toBe(2);
      expect(session.reports).toEqual([]);
    } finally {
      session.release();
      await session.kernel.destroy();
    }
  });

  it('a caller that cancels meanwhile ends the wait: the repair is done, and it resolves', async () => {
    const session = await boot();
    try {
      const cancel = new AbortController();
      session.hold();
      const repairing = session.form.repair({ signal: cancel.signal });
      await session.reading();
      cancel.abort();
      expect((await repairing).fieldsLinked).toBe(2);
      // Nothing waited for the read: the form shows the repair once it lands.
      expect(recoveredIn(session.origins())).toBe(2);
      session.release();
      await session.form.whenSynced();
      expect(recoveredIn(session.origins())).toBe(0);
    } finally {
      session.release();
      await session.kernel.destroy();
    }
  });
});
