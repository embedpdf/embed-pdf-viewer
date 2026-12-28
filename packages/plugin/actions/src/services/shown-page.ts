/** The page that shows, as the Stage last reported it: what the document's scripts read as `this.pageNum`. */
import type { PageRef } from '@embedpdf/engine-core/runtime';

import type { PageStateReport } from '../host-contract';
import type { ActionsContext } from './context';

export function createShownPage(ctx: ActionsContext) {
  let shown: PageRef | null = null;
  return {
    note({ placed, currentPage }: PageStateReport): void {
      if (placed) shown = currentPage;
    },
    /** The page, or `null` when no Stage shows one. */
    ref: (): PageRef | null => (shown && ctx.getPage(shown) ? shown : null),
    /** Its place in the document, from zero, or `null` when no Stage shows one. */
    index: (): number | null => (shown && ctx.getPage(shown)?.index) ?? null,
  };
}
export type ShownPage = ReturnType<typeof createShownPage>;
