import { createTestCommandContext } from '@embedpdf/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { DocumentsToken, PlatformToken, type CapabilityToken } from '@embedpdf/core';

import { createRenderCommands } from '../src/commands';
import { RenderToken } from '../src/contract';

function standard(more: { saveFile?: () => void } = {}) {
  const platform = { copyImage: vi.fn(async () => {}), ...more };
  const items = createRenderCommands(platform);
  return { items, command: (id: string) => items.find((item) => item.id === id)!, platform };
}

describe('createRenderCommands', () => {
  it("has the snapshot tool and the snapshot's commands, with their shortcuts", () => {
    expect(standard().items.map((item) => [item.id, item.shortcut ?? null])).toEqual([
      ['tool:snapshot', null],
      ['snapshot:copy', 'Mod+C'],
      ['snapshot:save', null],
      ['snapshot:clear', 'Escape'],
    ]);
  });

  it('switches to the snapshot tool only when the user may take snapshots', () => {
    const { command } = standard();
    const render = { canSnapshot: () => false, getSnapshot: () => null };
    const context = createTestCommandContext(new Map([[RenderToken, render]]));
    expect(command('tool:snapshot').allowed?.(context)).toBe(false);
    expect(command('tool:snapshot').notAllowedKey).toBe('commands.notAllowed.doc-content-copy');
    render.canSnapshot = () => true;
    expect(command('tool:snapshot').allowed?.(context)).toBe(true);
    expect(command('tool:snapshot').labelKey).toBe('commands.tool.snapshot');
  });

  /** A command context with a snapshot of page 2 of `Report.pdf`, once `show()` was called. */
  function withSnapshot() {
    const blob = new Blob(['png'], { type: 'image/png' });
    const image = Promise.resolve({ blob: async () => blob });
    const snapshot = { page: { objectNumber: 22 }, rect: {}, image };
    const render = {
      getSnapshot: vi.fn((): typeof snapshot | null => null),
      clearSnapshot: vi.fn(),
    };
    const documents = {
      get: () => ({ name: 'Report.pdf' }),
      listPages: () => [{ ref: { objectNumber: 11 } }, { ref: { objectNumber: 22 } }],
    };
    const saveFile = vi.fn(async (_file: File, _options: { purpose: string }) => ({
      status: 'saved',
    }));
    const context = createTestCommandContext(
      new Map<CapabilityToken<unknown>, unknown>([
        [RenderToken, render],
        [DocumentsToken, documents],
        [PlatformToken, { saveFile }],
      ]),
    );
    const show = () => render.getSnapshot.mockReturnValue(snapshot);
    return { blob, image, render, saveFile, context, show };
  }

  it('copies, saves and clears the snapshot, while there is one', async () => {
    const { command, platform } = standard();
    const { image, render, saveFile, context, show } = withSnapshot();
    for (const id of ['snapshot:copy', 'snapshot:save', 'snapshot:clear']) {
      expect(command(id).enabled?.(context)).toBe(false);
    }
    show();
    for (const id of ['snapshot:copy', 'snapshot:save', 'snapshot:clear']) {
      expect(command(id).enabled?.(context)).toBe(true);
    }
    // The copy starts in the press: the picture goes to the clipboard as it comes.
    void command('snapshot:copy').run?.(context);
    expect(platform.copyImage).toHaveBeenCalledWith(image);
    await command('snapshot:save').run?.(context);
    const [file, options] = saveFile.mock.calls[0]!;
    expect(file).toMatchObject({ name: 'Report p2.png', type: 'image/png', size: 3 });
    expect(options).toEqual({ purpose: 'snapshot:save' });
    await command('snapshot:clear').run?.(context);
    expect(render.clearSnapshot).toHaveBeenCalled();
  });

  it('saves with the list’s own saveFile when it was made with one', async () => {
    const own = vi.fn();
    const { command } = standard({ saveFile: own });
    const { blob, saveFile, context, show } = withSnapshot();
    show();
    await command('snapshot:save').run?.(context);
    expect(own).toHaveBeenCalledWith(blob, 'Report p2.png', 'image/png');
    expect(saveFile).not.toHaveBeenCalled();
  });
});
