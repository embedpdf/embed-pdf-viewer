import type { AnnotationRef, SyncChange } from '@embedpdf/engine-core/runtime';
import { createPdfRuntime } from '@embedpdf/engine-runtime';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { RawAnnotationReader } from '../../services/src/features/annotations/RawAnnotationReader';
import { LocalEngine, type LocalDocumentHandle } from '../src/index';
import { InlineTransport } from '../src/transport/InlineTransport';
import { clientSync } from './helpers/syncHandles';
import { annotationsByKey, sortedSnapshot, syncFile } from './helpers/syncNetwork';

describe.each(['wasm', 'native'] as const)('reading remote edits (%s)', (prefer) => {
  let engine: LocalEngine;
  let file: Awaited<ReturnType<typeof syncFile>>;
  const opened: LocalDocumentHandle[] = [];
  const author = {
    identity: { userId: 'author', displayName: 'Author' },
    namePrefix: 'author:',
    scope: ['annotations:create:self', 'annotations:update:self', 'annotations:delete:self'],
  };

  beforeAll(async () => {
    const runtime = await createPdfRuntime({ prefer });
    expect(runtime.kind).toBe(prefer);
    engine = LocalEngine.fromTransport({ transport: new InlineTransport(runtime) });
    file = await syncFile(engine, 90);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const doc of opened.splice(0)) await doc.close();
  });
  afterAll(async () => {
    await engine.destroy();
  });

  async function open() {
    const doc = await engine.open(
      { kind: 'bytes', bytes: file.bytes.slice() },
      {
        sync: 'client',
        scope: ['*'],
        identity: author.identity,
        annotationNamePrefix: author.namePrefix,
      },
    );
    opened.push(doc);
    return doc;
  }

  test.each(['individual', 'combined'] as const)(
    '%s updates never rescan the page after each write',
    async (delivery) => {
      const source = await open();
      const target = await open();
      const annotations = source.page(file.page).annotations;
      const refs: AnnotationRef[] = [];
      for (let index = 0; index < 6; index++) {
        const { annotation } = await annotations.create({
          subtype: 'square',
          rect: { x: 30 * index, y: 150, width: 20, height: 20 },
        });
        refs.push(annotation.ref);
      }
      const initial = await source.sync.snapshot();
      const sync = clientSync(target);
      await sync.apply(initial, { author });
      const changes: SyncChange[] = [];
      clientSync(source).onChange((change) => void changes.push(change));
      for (const ref of refs) await annotations.update(ref, { contents: 'first' });
      for (const ref of refs) await annotations.update(ref, { contents: 'second' });
      expect(changes).toHaveLength(12);

      const updates: string[] = [];
      target.events.subscribe((event) => {
        if (event.type === 'annotations.updated') updates.push(event.annotation.contents!);
      });
      const lists = vi.spyOn(RawAnnotationReader.prototype, 'listOne');
      const inputs =
        delivery === 'individual'
          ? changes
          : [
              {
                base: initial.base,
                records: changes.flatMap((change) => change.records),
                resources: {},
              },
            ];
      for (const input of inputs) expect((await sync.apply(input, { author })).dropped).toEqual([]);
      // Planning several updates can share a list. After a write invalidates it,
      // the next update needs just the annotation it compares against.
      expect(lists.mock.calls.length).toBeLessThanOrEqual(delivery === 'individual' ? 0 : 1);
      lists.mockRestore();
      expect(updates).toEqual([...refs.map(() => 'first'), ...refs.map(() => 'second')]);
      expect(await annotationsByKey(target, file.page)).toEqual(
        await annotationsByKey(source, file.page),
      );
      expect(sortedSnapshot(await sync.snapshot())).toEqual(
        sortedSnapshot(await source.sync.snapshot()),
      );
    },
  );
});
