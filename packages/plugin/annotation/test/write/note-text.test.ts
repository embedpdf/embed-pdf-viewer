/**
 * A note asks for its text: the user who places one with its tool wants to
 * write it, so the plugin asks the UI to put the cursor there. Only for that
 * user's own click: nothing asks for a note code creates, or one another
 * session does.
 */
import { annotationKey, type AnnotationRef } from '@embedpdf/engine-core/runtime';
import { describe, expect, it, vi } from 'vitest';

import type { AnnotationConfig } from '../../src/contract';
import { annotationHarness, PAGE, type FileAnnotation } from '../harness';

const AT = { x: 300, y: 400 };

/** The note tool active on an empty page, and what asked for its text. */
const withNoteTool = async (config?: AnnotationConfig) => {
  const activateDefaultTool = vi.fn();
  const harness = annotationHarness({
    config,
    interaction: {
      getActiveToolId: () => 'note',
      activateDefaultTool,
    },
  });
  await harness.load([]);
  harness.create.mockImplementation(
    async (_page: unknown, draft: Record<string, unknown>) =>
      ({ annotation: { ...NOTE, ...draft } }) as unknown as { annotation: FileAnnotation },
  );
  const asked: AnnotationRef[] = [];
  harness.capability.comments.onTextRequested(({ ref }) => asked.push(ref));
  return { harness, asked, activateDefaultTool };
};

const NOTE = {
  page: PAGE,
  index: 0,
  subtype: 'text',
  icon: 'comment',
  contents: null,
  reply: null,
  popup: null,
  state: null,
  stateModel: null,
};

describe('a note placed with its tool', () => {
  it('is selected and asks for its text', async () => {
    const { harness, asked } = await withNoteTool();
    expect(harness.capability.placeAt(PAGE, AT)).toBe(true);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    expect(harness.model().selected).toEqual([annotationKey(asked[0]!)]);
  });

  it('asks for nothing with editText off, for every tool or for this one', async () => {
    for (const config of [
      { afterCreate: { select: true, tool: 'stay', editText: false } },
      { tools: [{ id: 'note', afterCreate: { editText: false } }] },
    ] as AnnotationConfig[]) {
      const { harness, asked } = await withNoteTool(config);
      harness.capability.placeAt(PAGE, AT);
      await vi.waitFor(() => expect(harness.model().selected).toHaveLength(1));
      expect(asked).toEqual([]);
    }
  });

  it('asks once the tool has gone back to the default one', async () => {
    const { harness, asked, activateDefaultTool } = await withNoteTool({
      afterCreate: { select: true, tool: 'default', editText: true },
    });
    let activeFirst = false;
    harness.capability.comments.onTextRequested(() => {
      activeFirst = activateDefaultTool.mock.calls.length === 1;
    });
    harness.capability.placeAt(PAGE, AT);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    expect(activeFirst).toBe(true);
  });
});

describe('a note code creates', () => {
  it('asks for nothing until requestText() does', async () => {
    const { harness, asked } = await withNoteTool();
    const { annotation } = await harness.capability.create(PAGE, {
      subtype: 'text',
      rect: { x: 10, y: 10, width: 20, height: 20 },
      icon: 'comment',
    });
    expect(asked).toEqual([]);
    harness.capability.comments.requestText(annotation.ref);
    expect(asked).toEqual([annotation.ref]);
  });
});
