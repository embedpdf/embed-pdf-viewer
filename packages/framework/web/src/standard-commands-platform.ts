/**
 * The browser's part of the command lists that reach it: copying the selected
 * text (`createSelectionCommands`) and the snapshot's picture
 * (`createRenderCommands`). Every framework adapter builds its lists, and so
 * its `standardCommands`, with these. Saving and printing are the kernel's,
 * with `browserPlatform()` and `browserPrinter()`.
 */
import { copyImage, copySelection } from './clipboard';
import { saveFile } from './file-picker';

/** What the command lists need from the browser: the structural twin of each list's platform type. */
export interface StandardCommandsBrowser {
  copySelection: typeof copySelection;
  copyImage: typeof copyImage;
  /**
   * A file as a browser download, for a kernel made without a `platform`. A list made with it
   * saves its own way, past the viewer's `saveFile`.
   */
  saveFile(bytes: Uint8Array | Blob, fileName: string, contentType: string): void;
}

export const standardCommandsBrowser: StandardCommandsBrowser = {
  copySelection,
  copyImage,
  saveFile,
};
