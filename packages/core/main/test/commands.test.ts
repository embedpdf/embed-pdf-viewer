import { describe, expect, it, vi } from 'vitest';

import { createDocumentCommands } from '../src/commands';
import { createTestCommandContext } from '../src/testing';
import { DocumentsToken, type SaveOptions } from '../src/types';

function standard(platform?: Parameters<typeof createDocumentCommands>[0]) {
  const items = createDocumentCommands(platform);
  return { items, command: (id: string) => items.find((item) => item.id === id)! };
}

describe('createDocumentCommands', () => {
  it('has download and print, with their shortcuts', () => {
    expect(standard().items.map((item) => [item.id, item.shortcut])).toEqual([
      ['document:download', 'Mod+S'],
      ['document:print', 'Mod+P'],
    ]);
  });

  it('saves the document in scope through the kernel', async () => {
    const { command } = standard();
    const documents = {
      save: vi.fn(async () => ({ status: 'saved' })),
      canDownload: () => true,
      canPrint: () => false,
    };
    const context = createTestCommandContext(new Map([[DocumentsToken, documents]]));
    // The documents' own checks say whether the session may: the commands plugin hides them
    // when they say no, with the permission's sentence.
    expect(command('document:download').requires).toBeUndefined();
    expect(command('document:download').allowed?.(context)).toBe(true);
    expect(command('document:print').allowed?.(context)).toBe(false);
    expect(command('document:download').notAllowedKey).toBe('commands.notAllowed.doc-download');
    expect(command('document:print').notAllowedKey).toBe('commands.notAllowed.doc-print');
    expect(command('document:download').enabled?.(context)).toBe(true);
    expect(command('document:print').enabled?.(context)).toBe(false);
    await command('document:download').run?.(context);
    expect(documents.save).toHaveBeenCalledWith('doc', { signal: undefined });
  });

  it('has nothing to download or print without the documents', () => {
    const context = createTestCommandContext(new Map(), { documentId: null });
    for (const { enabled } of standard().items) expect(enabled?.(context)).toBe(false);
  });

  it('saves with the list’s own saveFile when it was made with one', async () => {
    const saveFile = vi.fn();
    const { command } = standard({ saveFile });
    const file = new File([new Uint8Array([1, 2])], 'contract.pdf', { type: 'application/pdf' });
    const documents = {
      save: vi.fn(async (_id: string, options: SaveOptions) => {
        await options.saveFile!(file, { documentId: 'doc', kind: 'document' });
      }),
    };
    const context = createTestCommandContext(new Map([[DocumentsToken, documents]]));
    await command('document:download').run?.(context);
    expect(saveFile).toHaveBeenCalledWith(
      new Uint8Array([1, 2]),
      'contract.pdf',
      'application/pdf',
    );
  });

  it('prints the document in scope through the kernel', async () => {
    const { command } = standard();
    const documents = { print: vi.fn(async () => {}), canPrint: () => true };
    const context = createTestCommandContext(new Map([[DocumentsToken, documents]]));
    expect(command('document:print').allowed?.(context)).toBe(true);
    await command('document:print').run?.(context);
    expect(documents.print).toHaveBeenCalledWith('doc', { signal: undefined });
  });
});
