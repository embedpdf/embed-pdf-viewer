/**
 * `withFilePicker(provider)`: a function of your own that gives the `stamp` and `attachment` tools
 * their file after a click. The config's `pickFile` is the newer way: it serves everything the
 * viewer asks a file for. Without either, those tools open the browser's file dialog.
 */
import { DestroyRef, inject } from '@angular/core';
import { devWarn, injectKernelHost, type EmbedPdfFeature } from '@embedpdf/angular/runtime';
import {
  AnnotationToken,
  type AnnotationCapability,
  type FilePickerProvider,
} from '@embedpdf/plugin-annotation';
import { pickRequestedFile } from '@embedpdf/web';

/**
 * The browser's file dialog as a provider, filtered by the tool's `accept`.
 * @deprecated The `stamp` and `attachment` tools open the dialog by themselves. For a `pickFile` of
 * your own that leaves some files to it, import `pickFile`. Goes in 4.0.
 */
export const filePickerProvider: FilePickerProvider = pickRequestedFile;

/**
 * Give the `stamp` and `attachment` tools a file from your own function, in every document the
 * viewer opens: it gets the tool, the page and the point, and returns the file, or `null` to
 * cancel. Pass `null` to turn those tools off. Without a function it does nothing: they open the
 * file dialog by themselves.
 * @deprecated Give `provideEmbedPdf()` a `pickFile`: it serves everything the viewer asks a file
 * for, gets the document's id, and may use `inject()`. Goes in 4.0.
 */
export function withFilePicker(provider?: FilePickerProvider | null): EmbedPdfFeature {
  if (provider === undefined) return { plugins: [] };
  return { plugins: [], setup: () => installFilePicker(provider) };
}

/** Give every open document's annotation plugin the provider, for as long as the viewer lives. */
function installFilePicker(provider: FilePickerProvider | null): void {
  const host = injectKernelHost('withFilePicker()');
  if (!host.provides(AnnotationToken)) {
    devWarn(
      'file-picker-without-annotation',
      'withFilePicker() has no annotation plugin to give your function to. Add withAnnotation() to provideEmbedPdf().',
    );
    return;
  }
  // One install per document's plugin, removed when the document closes.
  const installed = new Map<AnnotationCapability, () => void>();
  // On every change of the kernel, not in an effect: a document is given the provider in the
  // same change that makes it ready, before anyone can click with a stamp tool.
  const follow = () => {
    const kernel = host.kernel();
    if (!kernel) return;
    const open = new Set<AnnotationCapability>();
    for (const document of kernel.documents.list()) {
      const annotation = kernel.tryCapability(AnnotationToken, document.id);
      if (!annotation) continue;
      open.add(annotation);
      if (!installed.has(annotation)) {
        installed.set(annotation, annotation.setFilePickerProvider(provider));
      }
    }
    for (const [annotation, remove] of installed) {
      if (open.has(annotation)) continue;
      remove();
      installed.delete(annotation);
    }
  };
  const stop = host.subscribe(follow);
  follow();
  inject(DestroyRef).onDestroy(() => {
    stop();
    for (const remove of installed.values()) remove();
    installed.clear();
  });
}
