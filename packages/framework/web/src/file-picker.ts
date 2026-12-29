/**
 * A one-shot file dialog. Opens a throwaway `<input type=file>`, resolves the
 * chosen `File`, or `null` when the dialog is dismissed. Must be called
 * synchronously from a user gesture (a click) or the browser refuses to open it.
 *
 * A `File` is a `Blob`, which is a `BinarySource` everywhere in the stack, so the
 * caller can hand the result straight to the engine — this module stays a pure
 * DOM utility with no EmbedPDF types. It also holds the file dialog as a
 * provider of the annotation plugin's ({@link pickRequestedFile}), and that
 * provider's one install per document ({@link installFilePickerProvider}).
 */
const IMAGE_ACCEPT = 'image/png,image/jpeg,application/pdf';
const ANY_ACCEPT = '*/*';

export interface PickFileOptions {
  /**
   * Which files the dialog offers, as an `<input accept>` says it; `null` for any. Left out,
   * `pickFile()` offers any file and `pickImageFile()` PNG, JPEG and PDF.
   */
  accept?: string | null;
  /** Allow multiple selection (returns the first file). Defaults to false. */
  multiple?: boolean;
}

/** Open the file dialog; resolve the picked file, or null if cancelled. */
export function pickImageFile(options: PickFileOptions = {}): Promise<File | null> {
  const { accept = IMAGE_ACCEPT, multiple = false } = options;
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept ?? ANY_ACCEPT;
    input.multiple = multiple;
    input.style.display = 'none';

    let settled = false;
    const finish = (value: File | null): void => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(value);
    };

    // The dialog says how it closed: `change` with the picked file, or `cancel`, which every
    // browser the viewer runs in fires. Nothing else is a sign: the window can get its focus back
    // before the picked file arrives (a file in iCloud Drive or on a network drive, an app's
    // embedded browser), and taking that for a cancel would drop the user's pick.
    input.addEventListener('change', () => finish(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => finish(null), { once: true });

    document.body.appendChild(input);
    input.click();
  });
}

/**
 * Ask the user for a file with the browser's file dialog, which offers any file unless `accept`
 * says which; `null` when they pick none. This is what the viewer does when the app gives it no
 * `pickFile` of its own, so an app's `pickFile` calls it, with the request it got, for the files it
 * leaves to the browser. Call it while the user's click is handled, before anything is awaited.
 */
export const pickFile = (options: PickFileOptions = {}): Promise<File | null> =>
  pickImageFile({ ...options, accept: options.accept ?? null });

/**
 * Give the user a file as a browser download: a `File` under its own name, or bytes under the
 * name given. This is what the viewer does when the app gives it no `saveFile` of its own, so an
 * app's `saveFile` calls it for the files it leaves to the browser.
 */
export function saveFile(file: File): void;
export function saveFile(bytes: Uint8Array | Blob, name: string, mimeType?: string): void;
export function saveFile(bytes: Uint8Array | Blob, name?: unknown, mimeType?: string): void {
  const blob =
    bytes instanceof Blob
      ? bytes
      : new Blob([bytes as BlobPart], { type: mimeType ?? 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  // Given to a viewer as it is (`saveFile={saveFile}`), it's called with the file and what the
  // file is: only text is a name.
  anchor.download = typeof name === 'string' ? name : ((bytes as Partial<File>).name ?? '');
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The file dialog as an annotation plugin's `FilePickerProvider`, honouring the
 * request's `accept` filter. A picked `File` carries its own name and type, so
 * it goes straight through as the engine's file source; a dismissed dialog
 * answers `null`.
 * @deprecated The stamp and attachment tools open the dialog by themselves. To
 * open it from your own code, call {@link pickFile}. Goes in 4.0.
 */
export async function pickRequestedFile(request: {
  accept?: string | null;
}): Promise<{ data: File } | null> {
  const file = await pickFile({ accept: request.accept });
  return file ? { data: file } : null;
}

/** Where a provider goes: the annotation plugin's port (its capability satisfies it). */
export interface FilePickerPort<Provider> {
  /** Install the provider, `null` to make click-then-pick tools do nothing. Returns its removal. */
  setFilePickerProvider(provider: Provider | null): () => void;
}

/** How many mounted installs each document's port has: one is the rule. */
const filePickerInstalls = new WeakMap<object, number>();

/**
 * Install `provider` as a document's file picker, until the call it returns
 * removes it. A document has one port, so a second install while the first
 * is there silently replaces it: `onRepeat` hears of it (an adapter warns in
 * development, saying where to install it once).
 */
export function installFilePickerProvider<Provider>(
  annotation: FilePickerPort<Provider>,
  provider: Provider | null,
  onRepeat: () => void,
): () => void {
  const installed = (filePickerInstalls.get(annotation) ?? 0) + 1;
  filePickerInstalls.set(annotation, installed);
  if (installed > 1) onRepeat();
  const remove = annotation.setFilePickerProvider(provider);
  return () => {
    filePickerInstalls.set(annotation, (filePickerInstalls.get(annotation) ?? 1) - 1);
    remove();
  };
}
