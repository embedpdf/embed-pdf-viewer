import type { SyncRecord } from '@embedpdf/engine-core/runtime';

import { clientSync, serverSync } from './syncHandles';
import type { LocalDocumentHandle } from '../../src/index';

const MiB = 1024 * 1024;
const rect = { x: 20, y: 30, width: 60, height: 40 };

/** Generate the same recovery workloads in the inline engine and in a browser worker. */
export async function populate(
  scenario: string,
  doc: LocalDocumentHandle,
  seed: LocalDocumentHandle,
) {
  const page = (await doc.pages.list()).pages[0]!.ref;
  const notes = doc.page(page).annotations;
  const square = { subtype: 'square' as const, rect, contents: '0' };
  const file = (i: number) => ({ name: i + '.bin' });
  const attachment = {
    subtype: 'file-attachment' as const,
    rect: { ...rect, width: 20, height: 20 },
    file: file(0),
  };
  switch (scenario) {
    case 'waiting': {
      const source = seed.page(page).annotations;
      await source.create(square);
      await source.create(attachment, { resources: { file: new Uint8Array(MiB).fill(42) } });
      const [shape, blob] = await serverSync(seed).pending();
      const { base } = shape!.change;
      // One hundred writers send replies before their parents. Two threads
      // also refer to the same attachment, in separate transfers.
      for (let i = 0; i < 100; i++) {
        const writer = 'writer-' + i;
        const to = { kind: 'named' as const, page, name: 'parent-' + i };
        const records = Array.from({ length: 100 }, (_, j): SyncRecord => {
          const name = writer + ':' + j;
          const row = (i < 2 && j === 0 ? blob : shape)!.change.records[0]!;
          return {
            ...row,
            key: { kind: 'named', page, name },
            data: { ...row.data!, nm: name, modifiedBy: writer, reply: { to, type: 'reply' } },
          };
        });
        const batch = { base, records, resources: i < 2 ? blob!.change.resources : {} };
        const result =
          doc.sync.order === 'client'
            ? await clientSync(doc).apply(batch, {
                author: { identity: { userId: writer }, scope: ['*'] },
              })
            : await serverSync(doc).apply(batch);
        if (result.waiting.length !== records.length) throw new Error('lost early replies');
      }
      return { pending: 0, visible: 0, resourceBytes: MiB };
    }
    case 'queue': {
      const { annotation } = await notes.create(square);
      for (let i = 1; i < 1000; i++) await notes.update(annotation.ref, { contents: String(i) });
      return { pending: 1000, visible: 1, resourceBytes: 0 };
    }
    case 'shared': {
      const resources = () => ({ resources: { file: new Uint8Array(MiB).fill(42) } });
      const { annotation } = await notes.create(attachment, resources());
      for (let i = 1; i < 32; i++)
        await notes.update(annotation.ref, { file: file(i) }, resources());
      return { pending: 32, visible: 1, resourceBytes: MiB };
    }
    case 'history': {
      await seed.page(page).annotations.create(square);
      const [entry] = await serverSync(seed).pending();
      const { change } = entry!;
      const row = change.records[0]!;
      for (let start = 0; start < 10001; start += 500) {
        const records = Array.from({ length: Math.min(500, 10001 - start) }, (_, i) => {
          const name = 'square-' + (start + i);
          return {
            ...row,
            key: { kind: 'named' as const, page, name },
            data: { ...row.data!, nm: name },
          };
        });
        await doc.sync.apply({ base: change.base, records, resources: {} });
      }
      return { pending: 0, visible: 10001, resourceBytes: 0 };
    }
    case 'large': {
      for (let i = 0; i < 2; i++) {
        await notes.create(
          { ...attachment, file: file(i) },
          { resources: { file: new Uint8Array(26 * MiB).fill(i + 1) } },
        );
        const [entry] = await serverSync(doc).pending();
        const { base, records } = entry!.change;
        await serverSync(doc).answer({
          format: 'embedpdf/sync-answer',
          version: 1,
          base,
          submissionId: entry!.submissionId,
          records,
          none: [],
          resources: {},
        });
      }
      return { pending: 0, visible: 2, resourceBytes: 52 * MiB };
    }
    default:
      throw new Error('Expected queue, shared, history, waiting or large');
  }
}

/** An empty page alone cannot tell us whether any replies survived a restart. */
export async function verifyWaiting(doc: LocalDocumentHandle, unrelated = 0) {
  const { base, records, resources } = await doc.sync.snapshot();
  const files = Object.values(resources);
  if (
    records.length !== 10_000 + unrelated ||
    files.length !== 1 ||
    files[0]!.length !== MiB ||
    !files[0]!.every((byte) => byte === 42)
  )
    throw new Error('wrong waiting snapshot');
  const row = records.find((item) => item.data?.subtype === 'square')!;
  const page = (await doc.pages.list()).pages[0]!.ref;
  const name = 'parent-0';
  const parent = {
    ...row,
    key: { kind: 'named' as const, page, name },
    data: { ...row.data!, nm: name, reply: null },
  };
  await doc.sync.apply({ base, records: [parent], resources: {} });
  const { annotations } = await doc.page(page).annotations.list();
  if (
    annotations.length !== 101 + unrelated ||
    annotations.filter((a) => a.reply).length !== 100 ||
    !annotations.some((a) => a.subtype === 'file-attachment')
  )
    throw new Error('wrong restored thread');
}
