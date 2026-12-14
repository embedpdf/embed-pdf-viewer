import type { LocalDocumentHandle } from '../../src/index';
import { serverSync } from './syncHandles';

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
      throw new Error('Expected queue, shared, history or large');
  }
}
