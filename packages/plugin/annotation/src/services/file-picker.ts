import { PlatformToken } from '@embedpdf/core';
import type { Point } from '@embedpdf/core-annotation';
import { toPageRef, type AttachmentFileSource, type PageRef } from '@embedpdf/engine-core/runtime';
import { InteractionToken } from '@embedpdf/plugin-interaction/contract';

import type { FilePickerProvider } from '../contract';
import type { AnnotationContext } from './context';
import type { ResolvedTool } from '../tools/definitions';

/**
 * Where every click-then-pick tool gets its file: a stamp with a `'prompt'`
 * source, and the file attachment tool. The document's own provider
 * ({@link FilePickerProvider}) goes first; without one the viewer asks the
 * user (`PlatformToken`: the app's `pickFile`, else the browser's file dialog).
 */
export function createFilePickerPort(ctx: Pick<AnnotationContext, 'get' | 'isOpen'>) {
  /** The document's own, while one is installed. A `null` provider turns the tools off. */
  let installed: { readonly provider: FilePickerProvider | null } | null = null;

  const set = (provider: FilePickerProvider | null) => {
    const own = { provider };
    installed = own;
    return () => {
      if (installed === own) installed = null;
    };
  };

  const ask = async (
    tool: ResolvedTool,
    page: PageRef,
    point: Point,
  ): Promise<AttachmentFileSource | null> => {
    const accept = tool.source?.kind === 'prompt' ? tool.source.accept : undefined;
    if (installed?.provider) {
      return installed.provider({ toolId: tool.id, subtype: tool.subtype, accept, page, point });
    }
    const kind = tool.subtype === 'stamp' ? 'stamp' : 'attachment';
    const file = await ctx
      .get(PlatformToken)
      .pickFile({ kind, accept, tool: { id: tool.id, page, point } });
    return file && { data: file };
  };

  /**
   * Ask for a click-then-pick tool's file, inside the click. The file goes to
   * the spot that was clicked, also when the user went to another document
   * meanwhile. It's dropped when the user picks none, closes the document, or
   * switches to another tool, even if they switch back: the click was the
   * tool's. While the tools are off, decline the click (let a lower-priority
   * handler act) rather than swallow it.
   */
  const promptAt = (
    tool: ResolvedTool,
    pageObjectNumber: number,
    point: Point,
    place: (picked: AttachmentFileSource) => void,
  ): boolean => {
    if (installed && !installed.provider) return false;
    let toolLeft = false;
    const stopWatching = ctx.get(InteractionToken).onToolChanged(({ toolId }) => {
      if (toolId !== tool.id) toolLeft = true;
    });
    ask(tool, toPageRef(pageObjectNumber), point)
      .finally(stopWatching)
      .then(
        (picked) => {
          if (picked && !toolLeft && ctx.isOpen()) place(picked);
        },
        (error) => console.error('[annotation] picking a file failed:', error),
      );
    return true;
  };

  return { set, promptAt };
}

export type FilePickerPort = ReturnType<typeof createFilePickerPort>;
