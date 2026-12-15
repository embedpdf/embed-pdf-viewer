import { CHANGE_FIXTURE_PDF } from '@embedpdf/engine-core/conformance';
import { describe, expect, it } from 'vitest';

import { createLocalEngine } from '../src/index';

describe('document inputs with the inline transport', () => {
  it('uses the submitted data through resource preparation, even on an idle queue', async () => {
    const engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
    try {
      const doc = await engine.open(
        { kind: 'bytes', id: 'inputs', bytes: CHANGE_FIXTURE_PDF.slice() },
        { scope: ['*'], identity: { userId: 'ann', displayName: 'Ann' } },
      );
      const patch = new Proxy({ title: 'Original' }, {});
      const update = doc.metadata.update(patch);
      patch.title = '';
      expect((await update).metadata.title).toBe('Original');

      const page = (await doc.pages.list()).pages[0]!.ref;
      const annotations = doc.page(page).annotations;
      const draft = {
        subtype: 'square' as const,
        box: { x: 10, y: 15, width: 20, height: 30 },
        contents: 'Draft',
      };
      const created = annotations.create(draft);
      draft.contents = '';
      const { annotation } = await created;
      expect(annotation.contents).toBe('Draft');

      const direct = { contents: 'Direct' };
      const changed = annotations.update(annotation.ref, direct);
      direct.contents = '';
      expect((await changed).annotation.contents).toBe('Direct');

      const comment = new Proxy({ contents: 'Staged' }, {});
      const pending = doc.apply({
        ops: [{ type: 'annotations.update', ref: annotation.ref, patch: comment }],
      });
      comment.contents = '';
      const result = await pending;
      expect(result.items[0]).toMatchObject({ annotation: { contents: 'Staged' } });
    } finally {
      await engine.destroy();
    }
  });
});
