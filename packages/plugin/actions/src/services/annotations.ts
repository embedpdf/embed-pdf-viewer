/**
 * The annotations scripts read: the annotation plugin's, with this session's changes that are still
 * on their way, when it registered a reader (`registerAnnotReader`). The engine's otherwise, and
 * then only those of the pages at hand: it is read again for every script.
 */
import type { Annotation, PageRef } from '@embedpdf/engine-core/runtime';

import type { ActionsContext } from './context';
import type { ActionPorts } from './ports';

/** One page's annotations, in the page's order, or `null` when they couldn't be read. */
export type AnnotationsOf = (page: PageRef) => readonly Annotation[] | null;

export interface ActionsAnnotations {
  /** Reads them, once for a script. `atHand` are the pages the engine is read for. */
  read(atHand: readonly PageRef[]): Promise<AnnotationsOf>;
}

function byPage(annotations: readonly Annotation[]): ReadonlyMap<number, Annotation[]> {
  const pages = new Map<number, Annotation[]>();
  for (const annotation of annotations) {
    const page = pages.get(annotation.page.objectNumber);
    if (page) page.push(annotation);
    else pages.set(annotation.page.objectNumber, [annotation]);
  }
  return pages;
}

export function createAnnotations(ctx: ActionsContext, ports: ActionPorts): ActionsAnnotations {
  return {
    read: async (atHand) => {
      const list = await ports.annotReader?.();
      if (list) {
        // Listed when a script first asks: most never do.
        let pages: ReturnType<typeof byPage> | null = null;
        return ({ objectNumber }) => (pages ??= byPage(list())).get(objectNumber) ?? [];
      }
      const read = new Map<number, readonly Annotation[]>();
      await Promise.all(
        atHand.map(async (page) => {
          try {
            const { annotations } = await ctx.doc.page(page).annotations.list();
            read.set(page.objectNumber, annotations);
          } catch {
            // A session that may not read annotations still runs its scripts: one that asks for
            // them gets none, and a diagnostic.
          }
        }),
      );
      return ({ objectNumber }) => read.get(objectNumber) ?? null;
    },
  };
}
