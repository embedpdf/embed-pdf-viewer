import {
  createCapabilityToken,
  createKernel,
  DocumentsToken,
  type AnyPlugin,
  type DocumentHandle,
  type Engine,
} from '@embedpdf/core';
import { createDocumentCommands } from '@embedpdf/core/commands';
import { describe, expect, it, vi } from 'vitest';

import { i18nPlugin } from '@embedpdf/plugin-i18n';
import { I18nToken } from '@embedpdf/plugin-i18n/contract';

import { isFreed } from '../../../core/main/test/helpers';
import { commandsPlugin } from '../src/commands.plugin';
import type { CommandDefinition } from '../src/contract';
import { CommandsToken } from '../src/host-contract';

/**
 * The commands capability inside a document's scope: a call that leaves out the document
 * targets the document in scope, and a call outside any scope the active one.
 */

/** An engine whose documents open at once, each with no pages. */
const engine = {
  open: (input: { id: string }) =>
    Promise.resolve({
      id: input.id,
      events: { subscribe: () => () => {}, lastServerSequence: () => null },
      pages: { list: () => Promise.resolve({ pageCount: 0, labels: [], pages: [] }) },
      security: { allows: () => true },
      close: () => Promise.resolve(),
    } as unknown as DocumentHandle),
  destroy: () => Promise.resolve(),
} as unknown as Engine;

const openDocument = (id: string) => ({ kind: 'bytes' as const, id, bytes: new Uint8Array() });

/** Documents `a` and `b`, with `b` active, and two commands that show their target. */
async function twoDocuments() {
  const ran: (string | null)[] = [];
  const commands: CommandDefinition[] = [
    { id: 'show', label: 'show', run: (context) => void ran.push(context.documentId) },
    { id: 'only-a', label: 'only a', enabled: (context) => context.documentId === 'a' },
  ];
  const kernel = createKernel({ engine, plugins: [commandsPlugin({ commands })] });
  await kernel.start();
  await kernel.documents.open(openDocument('a'));
  await kernel.documents.open(openDocument('b'));
  expect(kernel.documents.getActiveId()).toBe('b');
  return { kernel, ran };
}

describe('commands in a document scope', () => {
  it('executes for the document in scope, and for the active one outside', async () => {
    const { kernel, ran } = await twoDocuments();
    const executed = vi.fn();
    kernel.capability(CommandsToken).onExecuted(executed);

    await kernel.capability(CommandsToken, 'a').execute('show', { args: 1 });
    await kernel.capability(CommandsToken).execute('show');
    await kernel.capability(CommandsToken, 'a').execute('show', { documentId: 'b' }); // named wins
    expect(ran).toEqual(['a', 'b', 'b']);
    expect(executed).toHaveBeenNthCalledWith(1, { commandId: 'show', documentId: 'a', args: 1 });
    await kernel.destroy();
  });

  it('resolves, lists, searches and checks against the document in scope', async () => {
    const { kernel } = await twoDocuments();
    const inA = kernel.capability(CommandsToken, 'a');
    const outside = kernel.capability(CommandsToken);

    expect(inA.canExecute('only-a')).toBe(true);
    expect(outside.canExecute('only-a')).toBe(false);
    expect(inA.canExecute('only-a', 'b')).toBe(false);
    expect(inA.resolveCommand('only-a')?.enabled).toBe(true);
    expect(inA.resolveCommand('only-a')).toBe(outside.resolveCommand('only-a', 'a'));
    expect(inA.listCommands()).toBe(outside.listCommands('a'));
    expect(inA.searchCommands('only')[0]?.enabled).toBe(true);
    expect(outside.searchCommands('only')[0]?.enabled).toBe(false);
    expect(await inA.execute('only-a')).toEqual({ status: 'executed' });
    expect(await outside.execute('only-a')).toEqual({ status: 'rejected', reason: 'disabled' });
    await kernel.destroy();
  });

  it('never runs on the active document for one that is not open', async () => {
    const { kernel, ran } = await twoDocuments();
    const read = vi.fn();
    kernel.capability(CommandsToken).registerCommand({
      id: 'read',
      label: 'read',
      run: (context) => void read(context.get(DocumentsToken).get()),
    });
    await kernel.documents.close('a');

    // What a scope reads as its document's id once it has closed.
    const closedId = kernel.capability(DocumentsToken, 'a').get()?.id ?? '';
    for (const run of [
      (id: string) => kernel.capability(CommandsToken, 'a').execute(id),
      (id: string) => kernel.capability(CommandsToken, 'a').execute(id, { documentId: closedId }),
      (id: string) => kernel.capability(CommandsToken).execute(id, { documentId: closedId }),
      (id: string) => kernel.capability(CommandsToken).execute(id, { documentId: 'never' }),
    ]) {
      await run('show');
      await run('read');
    }
    expect(ran).toEqual(['a', '', '', 'never']);
    expect(read.mock.calls).toEqual([[null], [null], [null], [null]]);
    await kernel.destroy();
  });

  it('can download only a document that is open', async () => {
    const { kernel } = await twoDocuments();
    const commands = kernel.capability(CommandsToken);
    commands.registerCommands(createDocumentCommands());
    const canDownload = (id?: string) => commands.canExecute('document:download', id);
    expect([canDownload(), canDownload('a')]).toEqual([true, true]);

    const opening = kernel.documents.open(openDocument('c'), { activate: false });
    expect(canDownload('c')).toBe(false);
    await opening;
    expect(canDownload('c')).toBe(true);

    await kernel.documents.close('a');
    expect([canDownload('a'), canDownload(''), canDownload('never')]).toEqual([
      false,
      false,
      false,
    ]);
    expect(kernel.capability(CommandsToken, 'a').canExecute('document:download')).toBe(false);
    expect(canDownload()).toBe(true);
    await kernel.destroy();
  });

  it('matches a shortcut to the command that can run for the active document', async () => {
    const { kernel } = await twoDocuments();
    const commands = kernel.capability(CommandsToken);
    commands.registerCommands([
      { id: 'on-a', label: 'a', shortcut: 'x', enabled: (context) => context.documentId === 'a' },
      { id: 'on-b', label: 'b', shortcut: 'x', enabled: (context) => context.documentId === 'b' },
    ]);
    const press = { key: 'x', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
    const matched = () => commands.matchStroke(press, { isMac: false })?.commandId;
    expect(matched()).toBe('on-b');
    kernel.documents.setActive('a');
    expect(matched()).toBe('on-a');
    await kernel.destroy();
  });

  it('is the same object on every call for one document', async () => {
    const { kernel } = await twoDocuments();
    const inA = kernel.capability(CommandsToken, 'a');
    expect(kernel.capability(CommandsToken, 'a')).toBe(inA);
    expect(kernel.tryCapability(CommandsToken, 'a')).toBe(inA);
    expect(inA.matchStroke).toBe(kernel.capability(CommandsToken).matchStroke); // the host lens stays
    await kernel.destroy();
  });
});

describe('commands of a document that closed', () => {
  const NotesToken = createCapabilityToken<{ canAdd(): boolean }>('notes');
  /** A plugin each document has an instance of, which goes with the document. */
  const notesPlugin: AnyPlugin = {
    id: 'notes',
    scope: 'document',
    token: NotesToken,
    create: () => ({ api: { canAdd: () => true } }),
  };
  const addNote: CommandDefinition = {
    id: 'add-note',
    label: 'Add a note',
    enabled: (context) => context.get(NotesToken).canAdd(),
  };

  async function started() {
    const plugins = [notesPlugin, commandsPlugin({ commands: [addNote] })];
    const kernel = createKernel({ engine, plugins });
    await kernel.start();
    return { kernel, commands: kernel.capability(CommandsToken) };
  }

  it("lets the document's plugins go, also while someone holds what a command showed", async () => {
    const { kernel, commands } = await started();
    const press = { key: 'x', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
    const reads: ((id: string) => unknown)[] = [
      (id) => commands.resolveCommand('add-note', id),
      () => commands.resolveCommand('add-note'), // the active document
      (id) => commands.listCommands(id),
      () => commands.listCommandIds(),
      (id) => commands.canExecute('add-note', id),
      (id) => commands.getRefusal('add-note', id),
      () => commands.matchStroke(press, { isMac: false }),
      (id) => commands.execute('add-note', { documentId: id }),
    ];
    const held: unknown[] = [];
    for (const [index, read] of reads.entries()) {
      const id = `document-${index}`;
      await kernel.documents.open(openDocument(id));
      held.push(await read(id));
      const notes = new WeakRef(kernel.capability(NotesToken, id));
      await kernel.documents.close(id);
      await isFreed(notes);
    }
    expect(held[0]).toMatchObject({ id: 'add-note', enabled: true });
    await kernel.destroy();
  });

  it('lets a removed command go, with the plugin its functions captured', async () => {
    const { kernel, commands } = await started();
    await kernel.documents.open(openDocument('shown'));
    const toolbar = [
      commands.resolveCommand('add-note'),
      commands.resolveCommand('add-note', 'shown'),
    ];
    const reads: ((id: string) => unknown)[] = [
      () => commands.resolveCommand('approve'),
      () => commands.resolveCommand('approve', 'shown'),
      (id) => commands.resolveCommand('approve', id),
      () => commands.listCommands(),
      () => commands.listCommandIds(),
      () => commands.listShortcuts(),
      (id) => commands.execute('approve', { documentId: id }),
    ];
    /** Read a command that captures its document's plugin, then remove it and close the document. */
    const readOnce = async (id: string, read: (id: string) => unknown) => {
      await kernel.documents.open(openDocument(id), { activate: false });
      const notes = kernel.capability(NotesToken, id);
      const remove = commands.registerCommand({
        id: 'approve',
        label: 'Approve',
        shortcut: 'a',
        enabled: () => notes.canAdd(),
      });
      await read(id);
      remove();
      await kernel.documents.close(id);
      return new WeakRef(notes);
    };
    for (const [index, read] of reads.entries()) {
      await isFreed(await readOnce(`document-${index}`, read));
    }
    expect(commands.resolveCommand('approve')).toBeNull();
    expect(commands.resolveCommand('add-note', 'shown')).toBe(toolbar[1]);
    await kernel.destroy();
  });

  it('gives the same objects while someone holds one, for an id that is open or not', async () => {
    const { kernel, commands } = await started();
    await kernel.documents.open(openDocument('open'));
    await kernel.documents.open(openDocument('closed'));
    await kernel.documents.close('closed');
    for (const id of [undefined, 'open', 'closed', 'never', '']) {
      const resolved = commands.resolveCommand('add-note', id);
      const listed = commands.listCommands(id);
      const ids = commands.listCommandIds();
      const expectSame = () => {
        expect(commands.resolveCommand('add-note', id)).toBe(resolved);
        expect(commands.listCommands(id)).toBe(listed);
        expect(commands.listCommandIds()).toBe(ids);
      };
      await isFreed(new WeakRef({})); // a collection ran
      expectSame();
      commands.updateSettings({ appState: {} }); // every command is asked again
      expectSame();
    }
    await kernel.destroy();
  });

  it('keeps nothing once nobody holds it, and answers the same when asked again', async () => {
    const { kernel, commands } = await started();
    await kernel.documents.open(openDocument('closed'));
    await kernel.documents.close('closed');
    for (const id of ['closed', 'never', '']) {
      await isFreed(new WeakRef(commands.resolveCommand('add-note', id)!));
      await isFreed(new WeakRef(commands.listCommands(id)));
      expect(commands.resolveCommand('add-note', id)).toMatchObject({ enabled: false });
      expect(commands.listCommands(id)).toEqual([commands.resolveCommand('add-note', id)]);
    }
    await kernel.destroy();
  });
});

describe('a label with values', () => {
  interface Outbox {
    recipients: string[];
  }

  /** A command whose label says how many people it sends to, from your app's state. */
  const send: CommandDefinition<Outbox> = {
    id: 'acme:send',
    labelKey: 'acme.send',
    label: 'Send ({count})',
    labelParams: ({ appState }) => ({ count: appState.recipients.length }),
  };

  const english = {
    code: 'en',
    name: 'English',
    translations: {
      acme: { send: { one: 'Send to {count} person', other: 'Send to {count} people' } },
    },
  };

  it("fills its translation's slots, picks the plural for a count, and follows the values", async () => {
    const kernel = createKernel({
      engine,
      plugins: [
        i18nPlugin({ locales: [english] }),
        commandsPlugin<Outbox>({ appState: { recipients: ['ana'] }, commands: [send] }),
      ],
    });
    await kernel.start();
    const commands = kernel.capability(CommandsToken);
    expect(commands.resolveCommand('acme:send')?.label).toBe('Send to 1 person');
    commands.updateSettings({ appState: { recipients: ['ana', 'bo', 'cy'] } });
    expect(commands.resolveCommand('acme:send')?.label).toBe('Send to 3 people');
    expect(commands.searchCommands('3 people').map((command) => command.id)).toEqual(['acme:send']);

    // A string under the command's id takes the same values.
    kernel.capability(I18nToken).addTranslations('en', { 'acme:send': 'Mail {count}' });
    expect(commands.resolveCommand('acme:send')?.label).toBe('Mail 3');
    await kernel.destroy();
  });

  it('fills `label` without the i18n plugin, and shows the slots when labelParams throws', async () => {
    const kernel = createKernel({
      engine,
      plugins: [
        commandsPlugin<Outbox>({
          appState: { recipients: ['ana', 'bo'] },
          commands: [
            { ...send, labelKey: undefined },
            {
              id: 'acme:broken',
              label: 'Broken ({count})',
              labelParams: () => {
                throw new Error('not there yet');
              },
            },
          ],
        }),
      ],
    });
    await kernel.start();
    const commands = kernel.capability(CommandsToken);
    expect(commands.resolveCommand('acme:send')?.label).toBe('Send (2)');
    commands.updateSettings({ appState: { recipients: ['ana', 'bo', 'cy', 'di', 'ed'] } });
    expect(commands.resolveCommand('acme:send')?.label).toBe('Send (5)');
    expect(commands.resolveCommand('acme:broken')?.label).toBe('Broken ({count})');
    await kernel.destroy();
  });
});
