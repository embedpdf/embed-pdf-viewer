/**
 * The UI an action may need: opening an address, a message, moving to a page, a print where the
 * kernel has no printer. Per handler: the app's newest adapter that has it (`setUiAdapter`), then
 * the viewer itself. Its platform opens the address and shows the message, with the function the
 * app gave the viewer or the browser's own way, and the Stage goes to the page.
 *
 * `setUiAdapter(null)` turns the viewer's own way off for this document. A function the app gave
 * the viewer still runs.
 */
import { PlatformToken, type Unsubscribe } from '@embedpdf/core';

import type { ActionOrigin, ActionUiAdapter, ActionUiContext } from '../contract';
import type { ActionsContext } from './context';
import type { ActionPorts } from './ports';

/** One installed adapter: an object of its own, so installing one twice makes two. */
interface Installed {
  readonly adapter: ActionUiAdapter;
}

/**
 * How an effect a script asked for ended. `withheld` says why nobody saw it, though someone
 * could have shown it; `nobody` is that nobody could.
 */
export type UiEffectOutcome =
  | { readonly status: 'done' }
  | { readonly status: 'withheld'; readonly reason: string }
  | { readonly status: 'nobody' };

const DONE: UiEffectOutcome = { status: 'done' };
const NOBODY: UiEffectOutcome = { status: 'nobody' };
const withheld = (reason: string): UiEffectOutcome => ({ status: 'withheld', reason });

export function createActionUi(ctx: ActionsContext, ports: Pick<ActionPorts, 'pageNavigator'>) {
  /** Newest first. */
  const own: Installed[] = [];
  /** One per `setUiAdapter(null)` still in force: the viewer's own way is off while there is one. */
  const turnedOff = new Set<object>();

  const adapterWith = (name: keyof ActionUiAdapter): ActionUiAdapter | null =>
    own.find(({ adapter }) => adapter[name])?.adapter ?? null;

  return {
    install(adapter: ActionUiAdapter): Unsubscribe {
      const installed: Installed = { adapter };
      own.unshift(installed);
      return () => {
        const index = own.indexOf(installed);
        if (index >= 0) own.splice(index, 1);
      };
    },
    /** Take every adapter out, and the viewer's own way with them until the returned function runs. */
    turnOff(): Unsubscribe {
      own.length = 0;
      const off = {};
      turnedOff.add(off);
      return () => void turnedOff.delete(off);
    },
    /** The adapter whose handler `name` runs, or null when the app installed none that has it. */
    adapterWith,
    /**
     * Open an action's address: `'opened'`, `'refused'` for one that must not open, or
     * `'nobody'` when the document's UI is turned off and the viewer has no `openUri`.
     */
    openUri(
      uri: string,
      options: { isMap: boolean; origin: ActionOrigin },
    ): 'opened' | 'refused' | 'nobody' {
      const platform = ctx.get(PlatformToken);
      const adapter = adapterWith('openUri');
      if (adapter) {
        const address = platform.addressOf(uri);
        if (address === null) return 'refused';
        adapter.openUri?.(address, options);
        return 'opened';
      }
      if (turnedOff.size > 0 && !platform.isReplaced('openUri')) return 'nobody';
      return platform.openUri(uri) ? 'opened' : 'refused';
    },
    /**
     * Show a script's message. An adapter gets every one and decides for itself. The viewer
     * leaves out the ones nobody asked for: what a document says while it opens, as a page comes
     * up, or around a save and a print, which is often a complaint about the PDF app.
     */
    alert(
      { message, icon, title }: { message: string; icon: number; title?: string },
      uiContext: ActionUiContext,
    ): UiEffectOutcome {
      const adapter = adapterWith('alert');
      if (adapter) {
        adapter.alert?.(message, {
          ...uiContext,
          icon,
          ...(title !== undefined ? { title } : {}),
        });
        return DONE;
      }
      const platform = ctx.get(PlatformToken);
      if (turnedOff.size > 0 && !platform.isReplaced('alert')) return NOBODY;
      if (uiContext.origin === 'lifecycle' || uiContext.phase === 'boot') {
        return withheld('the user did nothing that asked for it');
      }
      platform.alert(message, { title: title ?? null });
      return DONE;
    },
    /**
     * Go to the page a script asks for: `opening` for one it asks for because the document
     * opens. The Stage leaves that page alone once the app or the user chose another.
     */
    goToPage(
      pageIndex: number,
      uiContext: ActionUiContext,
      { opening }: { opening: boolean },
    ): UiEffectOutcome {
      const adapter = adapterWith('goToPage');
      if (adapter) {
        adapter.goToPage?.(pageIndex, uiContext);
        return DONE;
      }
      if (turnedOff.size > 0 || !ports.pageNavigator) return NOBODY;
      // A document's own scripts start with the first script that runs. When that is a click or a
      // value the user filled in, the document has long been open, and its page is the user's.
      if (uiContext.phase === 'boot' && uiContext.origin === 'user') {
        return withheld('the document opened before this script ran');
      }
      return ports.pageNavigator(pageIndex, { opening })
        ? DONE
        : withheld('the app or the user already chose a page');
    },
  };
}
export type ActionUi = ReturnType<typeof createActionUi>;
