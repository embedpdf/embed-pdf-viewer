/**
 * Every write runs as one layer transaction. A write that fails after all of
 * its work, before its commit, leaves the document as it was: the same saved
 * objects (only the trailer's `/Size` may grow, counting the object numbers
 * the failed write used), the same page revisions, and a session that takes
 * the same write again. A commit that fails makes the session unusable.
 *
 * The failure is forced at the check the session makes before it keeps a
 * transaction (`EPDFLayer_IsInTransaction`), which every write type reaches
 * only after doing its work. Annotation imports also fail at every native pass
 * in `annotation-import.test.ts`.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import {
  EngineError,
  EngineErrorCode,
  OBJECT_NUMBER_CEILING,
  measureFromKnownLength,
  type AnnotationRef,
  type AttachmentRef,
  type FormBundle,
  type FormField,
  type FormFieldRef,
  type PageRef,
} from '@embedpdf/engine-core';
import { createPdfRuntime, type PdfRuntimeModule } from '@embedpdf/engine-runtime';
import { describe, expect, test } from 'vitest';

import { LocalEngine } from '../src/LocalEngine';
import { InlineTransport } from '../src/transport/InlineTransport';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => readFile(resolve(here, 'fixtures', name));

/** Force a native call to throw or return a number once, after `skip` calls go through. */
function failing(runtime: PdfRuntimeModule) {
  let armed: string | null = null;
  let skip = 0;
  let forcedNumber: number | undefined;
  let fired = false;
  const fn = new Proxy(runtime.fn, {
    get(target, name, receiver) {
      const original = Reflect.get(target, name, receiver) as unknown;
      if (name !== armed || typeof original !== 'function') return original;
      return (...args: unknown[]) => {
        if (skip > 0) {
          skip--;
          return (original as (...a: unknown[]) => unknown)(...args);
        }
        armed = null;
        fired = true;
        if (forcedNumber !== undefined) return forcedNumber;
        throw new Error(`forced failure in ${String(name)}`);
      };
    },
  });
  return {
    runtime: Object.create(runtime, { fn: { value: fn } }) as PdfRuntimeModule,
    arm(name: string, calls = 0, returnValue?: number) {
      armed = name;
      forcedNumber = returnValue;
      skip = calls;
      fired = false;
    },
    fired: () => fired,
  };
}

/** A save with what may differ between equal documents blanked: the second id and `/Size`. */
function comparable(bytes: Uint8Array): string {
  return new TextDecoder('latin1')
    .decode(bytes)
    .replace(/\/ID\s*\[\s*<[0-9A-Fa-f]*>\s*<[0-9A-Fa-f]*>\s*\]/g, '/ID[]')
    .replace(/\/Size \d+/g, '/Size _');
}

const fqn = (name: string): FormFieldRef => ({ kind: 'fqn', name });
/** `bundle` with `change` made to each of its fields. */
const withFields = (bundle: FormBundle, change: Partial<FormField>): FormBundle => ({
  ...bundle,
  fields: bundle.fields.map(({ data }) => ({ data: { ...data, ...change } as FormField })),
});
const rect = (x: number) => ({ x, y: 40, width: 40, height: 30 });

describe.each(['wasm', 'native'] as const)(
  'every write is one transaction (%s runtime)',
  (prefer) => {
    async function open() {
      const fault = failing(await createPdfRuntime({ prefer }));
      const engine = LocalEngine.fromTransport({ transport: new InlineTransport(fault.runtime) });
      const doc = await engine.open(
        {
          kind: 'bytes',
          id: `tx-${prefer}`,
          bytes: new Uint8Array(await fixture('hello_world.pdf')),
        },
        { sync: 'client' as const, scope: ['*'] },
      );
      const firstPage: PageRef = (await doc.pages.list()).pages[0]!.ref;
      return { fault, engine, doc, firstPage };
    }

    test('a direct create can retry the same operation id after rollback', async () => {
      const { fault, engine, doc, firstPage } = await open();
      try {
        const page = doc.page(firstPage).annotations;
        const opId = 'retry-create';
        const create = () => page.create({ subtype: 'square', box: rect(20) }, { opId });
        fault.arm('EPDFLayer_IsInTransaction');
        await expect(create()).rejects.toThrow('forced failure');
        expect((await page.list()).annotations).toHaveLength(0);
        expect((await doc.sync.snapshot()).records).toHaveLength(0);
        await expect(doc.apply({ undoOf: opId })).rejects.toMatchObject({
          code: EngineErrorCode.UndoUnavailable,
        });

        const created = await create();
        expect((await page.list()).annotations).toEqual([created.annotation]);
        expect((await doc.sync.snapshot()).records).toHaveLength(1);
        expect((await create()).annotation.ref).toEqual(created.annotation.ref);
        expect((await page.list()).annotations).toHaveLength(1);
        await doc.apply({ undoOf: opId });
        expect((await page.list()).annotations).toHaveLength(0);
      } finally {
        await engine.destroy();
      }
    });

    test('a refusal at commit is kept instead of the staged success', async () => {
      const { fault, engine, doc, firstPage } = await open();
      try {
        const page = doc.page(firstPage).annotations;
        const create = (opId: string) =>
          page.create({ subtype: 'square', box: rect(20) }, { opId });
        fault.arm('EPDFLayer_GetLastObjectNumber', 0, OBJECT_NUMBER_CEILING + 1);
        await expect(create('full')).rejects.toMatchObject({ code: EngineErrorCode.LayerFull });
        expect(fault.fired()).toBe(true);
        // The native call now succeeds. Only a new operation can use it.
        await expect(create('full')).rejects.toMatchObject({ code: EngineErrorCode.LayerFull });
        expect((await page.list()).annotations).toHaveLength(0);
        expect((await doc.sync.snapshot()).records).toHaveLength(0);
        await create('next');
        expect((await page.list()).annotations).toHaveLength(1);
      } finally {
        await engine.destroy();
      }
    });

    test('undo and redo can each retry a rolled back change and replay a committed one', async () => {
      const { fault, engine, doc, firstPage } = await open();
      try {
        const page = doc.page(firstPage).annotations;
        const created = await page.create({ subtype: 'square', box: rect(20) });
        let undoOf = created.meta.opId;
        for (const [opId, count] of [
          ['undo', 0],
          ['redo', 1],
        ] as const) {
          const apply = () => doc.apply({ undoOf }, { opId });
          const before = await doc.sync.snapshot();
          fault.arm('EPDFLayer_IsInTransaction');
          await expect(apply()).rejects.toThrow('forced failure');
          expect(await doc.sync.snapshot()).toEqual(before);
          expect((await page.list()).annotations).toHaveLength(1 - count);
          const result = await apply();
          expect((await page.list()).annotations).toHaveLength(count);
          const after = await doc.sync.snapshot();
          expect(after.records[0]!.rev.n).toBe(before.records[0]!.rev.n + 1);
          expect(await apply()).toEqual(result);
          expect(await doc.sync.snapshot()).toEqual(after);
          undoOf = opId;
        }
      } finally {
        await engine.destroy();
      }
    });

    test('a rolled back no-op cannot reserve the operation id of a later edit', async () => {
      const { fault, engine, doc, firstPage } = await open();
      try {
        const page = doc.page(firstPage).annotations;
        const created = await page.create({ subtype: 'square', box: rect(20) });
        await page.update(created.annotation.ref, { contents: 'changed' });
        const skip = () => doc.apply({ undoOf: created.meta.opId }, { opId: 'skip' });
        fault.arm('EPDFLayer_IsInTransaction');
        await expect(skip()).rejects.toThrow('forced failure');
        await expect(doc.apply({ undoOf: 'skip' })).rejects.toMatchObject({
          code: EngineErrorCode.UndoUnavailable,
        });
        expect((await skip()).items[0]?.type).toBe('skipped');
        expect((await doc.apply({ undoOf: 'skip' })).items).toEqual([]);
      } finally {
        await engine.destroy();
      }
    });

    test('a failed batch before the first sync call preserves earlier records and can retry', async () => {
      const { fault, engine, doc, firstPage } = await open();
      try {
        const page = doc.page(firstPage).annotations;
        const { annotation: note } = await page.create({
          subtype: 'text',
          rect: rect(10),
          contents: 'before',
        });
        const before = await page.list();
        const batch = () =>
          doc.apply(
            {
              ops: [
                { type: 'annotations.update', ref: note.ref, patch: { contents: 'after' } },
                {
                  type: 'annotations.create',
                  page: firstPage,
                  data: {
                    subtype: 'file-attachment',
                    rect: rect(50),
                    file: { name: 'child.bin' },
                    reply: { to: note.ref },
                  },
                  resources: { file: new Uint8Array([0, 1, 2, 3]) },
                },
                { type: 'annotations.delete', ref: note.ref },
              ],
            },
            { opId: 'retry-batch' },
          );
        fault.arm('EPDFLayer_IsInTransaction');
        await expect(batch()).rejects.toThrow();
        expect(fault.fired()).toBe(true);
        expect(await page.list()).toEqual(before);
        const snapshot = await doc.sync.snapshot();
        expect(snapshot.records).toMatchObject([{ rev: { n: 1 }, data: { contents: 'before' } }]);
        expect(snapshot.resources).toEqual({});
        expect(await doc.sync.refOf(snapshot.records[0]!.key)).toEqual(note.ref);

        await batch();
        const retried = await doc.sync.snapshot();
        expect(retried.records).toHaveLength(2);
        expect(retried.records).toContainEqual(
          expect.objectContaining({
            key: snapshot.records[0]!.key,
            rev: expect.objectContaining({ n: 2 }),
            data: null,
          }),
        );
        expect(Object.values(retried.resources)).toEqual([new Uint8Array([0, 1, 2, 3])]);
      } finally {
        await engine.destroy();
      }
    });

    test('a failed structural commit preserves the sync base and waiting resources', async () => {
      const { fault, engine, doc, firstPage } = await open();
      try {
        const page = doc.page(firstPage).annotations;
        const { annotation: note } = await page.create({ subtype: 'text', rect: rect(10) });
        await page.create(
          {
            subtype: 'file-attachment',
            rect: rect(50),
            file: { name: 'note.bin' },
            reply: { to: note.ref },
          },
          { resources: { file: new Uint8Array([0, 1, 2, 3]) } },
        );
        await page.delete(note.ref);
        const saved = await doc.sync.snapshot();
        expect(Object.values(saved.resources)).toHaveLength(1);
        fault.arm('EPDFLayer_IsInTransaction');
        await expect(
          doc.pages.insertBlank({ size: { width: 200, height: 200 } }),
        ).rejects.toThrow();
        expect(fault.fired()).toBe(true);
        expect(await doc.sync.snapshot()).toEqual(saved);
        const cancelled = doc.pages.insertBlank({ size: { width: 200, height: 200 } });
        cancelled.abort();
        await expect(cancelled).rejects.toThrow();
        expect(await doc.sync.snapshot()).toEqual(saved);
      } finally {
        await engine.destroy();
      }
    });

    test('a write that fails before its commit leaves nothing behind, and applies afterwards', async () => {
      const { fault, engine, doc, firstPage } = await open();
      const artwork = new Uint8Array(await fixture('signature_artwork.pdf'));
      const page = doc.page(firstPage);
      let n = 0;
      let square: AnnotationRef | null = null;
      let victim: AnnotationRef | null = null;
      let redact: AnnotationRef | null = null;
      let widget: AnnotationRef | null = null;
      let attachment: AttachmentRef | null = null;
      let blank: PageRef | null = null;
      let probe: FormBundle | null = null;
      const circle = async (x: number) =>
        (await page.annotations.create({ subtype: 'circle', box: rect(x) })).annotation.ref;

      /** Each write fails once and then applies; `setup` runs first, unarmed. */
      const writes: Array<{
        what: string;
        setup?: () => Promise<unknown>;
        write: () => Promise<unknown>;
      }> = [
        { what: 'metadata.update', write: () => doc.metadata.update({ title: `title ${++n}` }) },
        {
          what: 'metadata.updateCustom',
          write: () => doc.metadata.custom.update({ Probe: `value ${++n}` }),
        },
        {
          what: 'annotations.create',
          write: async () => {
            square = (await page.annotations.create({ subtype: 'square', box: rect(20) }))
              .annotation.ref;
          },
        },
        {
          what: 'annotations.update',
          write: () => page.annotations.update(square!, { box: rect(20 + ++n) }),
        },
        {
          what: 'annotations.reorder',
          setup: () => circle(70),
          write: () => page.annotations.reorder([square!], 'end'),
        },
        {
          what: 'annotations.flatten',
          write: () => page.annotations.flatten([square!], { usage: 'display' }),
        },
        {
          what: 'annotations.delete',
          setup: async () => {
            victim = await circle(120);
          },
          write: () => page.annotations.delete(victim!),
        },
        {
          what: 'forms.create',
          write: () =>
            doc.forms.create({
              kind: 'text',
              name: 'probe',
              widgets: [{ page: firstPage, rect: rect(160) }],
            }),
        },
        {
          what: 'forms.setValue',
          write: () => doc.forms.setValue(fqn('probe'), { value: `value ${++n}` }),
        },
        {
          what: 'apply',
          write: () =>
            doc.apply({
              ops: [
                { type: 'forms.setValue', field: fqn('probe'), value: { value: `apply ${++n}` } },
                { type: 'forms.setDisplay', field: fqn('probe'), display: 'noPrint' },
              ],
            }),
        },
        { what: 'forms.reset', write: () => doc.forms.reset(fqn('probe')) },
        {
          what: 'forms.import',
          setup: async () => {
            probe = await doc.forms.export({ fields: [fqn('probe')] });
          },
          write: () => doc.forms.import(withFields(probe!, { name: `copy${++n}` })),
        },
        {
          what: 'forms.importValues',
          write: () => {
            const value = `imported ${++n}`;
            return doc.forms.importValues(
              withFields(probe!, { value, valueEntry: { kind: 'scalar', value } }),
            );
          },
        },
        {
          what: 'forms.update',
          write: () => doc.forms.update(fqn('probe'), { required: ++n % 2 === 0 }),
        },
        {
          what: 'forms.addWidget',
          write: async () => {
            const { field } = await doc.forms.addWidget(fqn('probe'), {
              page: firstPage,
              rect: rect(210),
            });
            widget = field.widgets.at(-1)!.ref;
          },
        },
        { what: 'forms.removeWidget', write: () => doc.forms.removeWidget(fqn('probe'), widget!) },
        {
          what: 'forms.setSignatureAppearance',
          setup: () =>
            doc.forms.create({
              kind: 'signature',
              name: 'sig',
              widgets: [{ page: firstPage, rect: rect(260) }],
            }),
          write: () => doc.forms.setSignatureAppearance(fqn('sig'), { pdf: artwork }),
        },
        { what: 'forms.delete', write: () => doc.forms.delete(fqn('probe')) },
        { what: 'forms.repair', write: () => doc.forms.repair() },
        {
          what: 'pages.insertBlank',
          write: async () => {
            const { layout } = await doc.pages.insertBlank({ size: { width: 200, height: 200 } });
            blank = layout.pages.at(-1)!.ref;
          },
        },
        { what: 'pages.rotate', write: () => doc.pages.rotate([blank!], 90) },
        { what: 'pages.reorder', write: () => doc.pages.reorder([blank!], 'start') },
        {
          what: 'pages.setName',
          write: () => doc.pages.setName({ name: 'probe', page: firstPage }),
        },
        { what: 'pages.removeName', write: () => doc.pages.removeName({ name: 'probe' }) },
        {
          what: 'pages.flatten',
          write: () => doc.pages.flatten([firstPage], { usage: 'display' }),
        },
        { what: 'pages.delete', write: () => doc.pages.delete([blank!]) },
        {
          what: 'pages.insert',
          write: async () => doc.pages.insert(new Uint8Array(await fixture('hello_world.pdf'))),
        },
        {
          what: 'redaction.apply',
          setup: async () => {
            redact = (await page.annotations.create({ subtype: 'redact', rect: rect(300) }))
              .annotation.ref;
          },
          write: () => doc.redaction.apply({ annotations: [redact!] }),
        },
        {
          what: 'attachments.create',
          write: async () => {
            const data = new File([new Uint8Array([1, 2, 3])], 'probe.csv', { type: 'text/csv' });
            attachment = (await doc.attachments.create({ data })).attachment.ref;
          },
        },
        { what: 'attachments.delete', write: () => doc.attachments.delete(attachment!) },
        {
          what: 'measure.setScale',
          write: () =>
            page.measure.setScale(measureFromKnownLength(100 + ++n, { value: 3, unit: 'm' })),
        },
        {
          what: 'pieceInfo.update',
          write: () => doc.pieceInfo.update('EMBD_Probe', { name: `piece ${++n}` }),
        },
        { what: 'pieceInfo.delete', write: () => doc.pieceInfo.delete('EMBD_Probe') },
      ];

      const state = async () => ({
        save: comparable(await doc.download({ mode: 'incremental' })),
        annotations: await page.annotations.list(),
        fields: await doc.forms.list(),
        pages: await doc.pages.list(),
      });

      try {
        const problems: string[] = [];
        for (const { what, setup, write } of writes) {
          await setup?.();
          const before = await state();
          fault.arm('EPDFLayer_IsInTransaction');
          const failed = await write().then(
            () => null,
            (error: unknown) => error,
          );
          if (!fault.fired()) problems.push(`${what}: never reached its commit`);
          if (!(failed instanceof Error)) problems.push(`${what}: was not refused`);
          const after = await state();
          for (const part of Object.keys(before) as Array<keyof typeof before>) {
            if (!isDeepStrictEqual(after[part], before[part]))
              problems.push(`${what}: left ${part} changed`);
          }
          await write();
        }
        expect(problems).toEqual([]);
      } finally {
        await engine.destroy();
      }
    }, 120_000);

    test('a commit that fails makes the session unusable', async () => {
      const { fault, engine, doc, firstPage } = await open();
      try {
        fault.arm('EPDFLayer_CommitTransaction');
        await expect(
          doc.page(firstPage).annotations.create({ subtype: 'square', box: rect(20) }),
        ).rejects.toBeInstanceOf(Error);
        expect(fault.fired()).toBe(true);
        const after = await doc.pages.list().then(
          () => null,
          (error: unknown) => error,
        );
        expect(EngineError.is(after, EngineErrorCode.DocNotOpen)).toBe(true);
      } finally {
        await engine.destroy();
      }
    });

    test('a batch that fails on a later page leaves the earlier pages as they were', async () => {
      const { fault, engine, doc, firstPage } = await open();
      try {
        const { layout } = await doc.pages.insertBlank({ size: { width: 200, height: 200 } });
        const secondPage = layout.pages.at(-1)!.ref;
        const marks = async () => {
          for (const page of [firstPage, secondPage]) {
            await doc.page(page).annotations.create({ subtype: 'square', box: rect(20) });
            await doc.page(page).annotations.create({ subtype: 'redact', rect: rect(80) });
          }
        };
        await marks();
        const state = async () => comparable(await doc.download({ mode: 'incremental' }));
        const before = await state();
        const batches = [
          {
            native: 'EPDFPage_Flatten',
            write: () => doc.pages.flatten([firstPage, secondPage], { usage: 'display' }),
          },
          {
            native: 'EPDFPage_ApplyRedactions',
            write: () => doc.redaction.apply({ pages: [firstPage, secondPage] }),
          },
        ];
        for (const { native, write } of batches) {
          fault.arm(native, 1);
          await expect(write()).rejects.toBeInstanceOf(Error);
          expect(fault.fired()).toBe(true);
          expect(await state()).toBe(before);
        }
        const flattened = await doc.pages.flatten([firstPage, secondPage], { usage: 'display' });
        expect(flattened.results.map((result) => result.status)).toEqual(['applied', 'applied']);
      } finally {
        await engine.destroy();
      }
    });
  },
);
