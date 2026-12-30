/**
 * @embedpdf/core/commands — the commands of the documents capability:
 * download and print. Both go through the kernel, which has the app's
 * `saveFile` and `printer`, and the host's; each framework package has the
 * list ready as `documentCommands`. The i18n plugin has their labels.
 */
import type { CommandDefinition } from './command-types';
import { DocumentsToken, type SaveOptions } from './types';

/** What the document's commands may do in a way of their own. */
export interface DocumentCommandsPlatform {
  /**
   * Give the user the bytes as a file, of the given content type, in place of the viewer's
   * `saveFile`. Left out, the document is saved as the viewer saves any file.
   */
  saveFile?(bytes: Uint8Array | Blob, fileName: string, contentType: string): void;
}

/** The document's commands: `document:download` and `document:print`. */
export function createDocumentCommands(
  platform: DocumentCommandsPlatform = {},
): readonly CommandDefinition[] {
  /** The list's own way to save, for each save it does; none is the viewer's. */
  const saving: Pick<SaveOptions, 'saveFile'> = platform.saveFile
    ? {
        saveFile: async (file) =>
          platform.saveFile!(new Uint8Array(await file.arrayBuffer()), file.name, file.type),
      }
    : {};
  return [
    {
      id: 'document:download',
      labelKey: 'commands.document.download',
      label: 'Download',
      icon: 'download',
      shortcut: 'Mod+S',
      categories: ['document'],
      allowed: (context) => context.tryGet(DocumentsToken)?.canDownload() ?? true,
      notAllowedKey: 'commands.notAllowed.doc-download',
      run: async (context) => {
        const documents = context.get(DocumentsToken);
        await documents.save(context.documentId ?? undefined, {
          signal: context.signal,
          ...saving,
        });
      },
      enabled: (context) => context.tryGet(DocumentsToken)?.canDownload() ?? false,
    },
    {
      id: 'document:print',
      labelKey: 'commands.document.print',
      label: 'Print',
      icon: 'print',
      shortcut: 'Mod+P',
      categories: ['document'],
      allowed: (context) => context.tryGet(DocumentsToken)?.canPrint() ?? true,
      notAllowedKey: 'commands.notAllowed.doc-print',
      // The kernel prints the document's pages, and runs the document's own
      // print actions around the dialog when the actions plugin is there.
      run: async (context) => {
        const documents = context.get(DocumentsToken);
        await documents.print(context.documentId ?? undefined, { signal: context.signal });
      },
      enabled: (context) => context.tryGet(DocumentsToken)?.canPrint() ?? false,
    },
  ];
}
