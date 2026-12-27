/**
 * The UI an action may need: opening an address, an alert, moving the view, a print where the
 * kernel has no printer. The app installs handlers for it (`setUiAdapter`), and a framework
 * binding the browser's defaults (`setDefaultUiAdapter`). The two are kept apart, so a default
 * never hides what the app gave. Per handler: the app's newest adapter that has it, then the
 * default.
 *
 * An address goes through the kernel's platform, which says whether it may open at all and knows
 * the viewer's own `openUri`. That setting comes between the app's adapter and the default.
 */
import { PlatformToken, type Unsubscribe } from '@embedpdf/core';

import type { ActionOrigin, ActionUiAdapter } from '../contract';
import type { ActionsContext } from './context';

/** One installed adapter: an object of its own, so installing one twice makes two. */
interface Installed {
  readonly adapter: ActionUiAdapter;
}

export function createActionUi(ctx: ActionsContext) {
  /** Newest first. */
  const own: Installed[] = [];
  const defaults: Installed[] = [];

  const install = (list: Installed[], adapter: ActionUiAdapter): Unsubscribe => {
    const installed: Installed = { adapter };
    list.unshift(installed);
    return () => {
      const index = list.indexOf(installed);
      if (index >= 0) list.splice(index, 1);
    };
  };

  return {
    install: (adapter: ActionUiAdapter): Unsubscribe => install(own, adapter),
    installDefault: (adapter: ActionUiAdapter): Unsubscribe => install(defaults, adapter),
    /** Take every adapter out, the defaults too. */
    clear(): void {
      own.length = 0;
      defaults.length = 0;
    },
    /** Whether anyone installed a UI for this document. */
    isInstalled: (): boolean => own.length + defaults.length > 0,
    /** The adapter whose handler `name` runs, or null when none has it. */
    adapterWith: (name: 'alert' | 'goToPage' | 'print'): ActionUiAdapter | null =>
      [...own, ...defaults].find(({ adapter }) => adapter[name])?.adapter ?? null,
    /**
     * Open an action's address: `'opened'`, `'refused'` for one that must not open, or
     * `'nobody'` when the document has no UI and the viewer no `openUri`.
     */
    openUri(
      uri: string,
      options: { isMap: boolean; origin: ActionOrigin },
    ): 'opened' | 'refused' | 'nobody' {
      const platform = ctx.get(PlatformToken);
      const adapter = own.find((installed) => installed.adapter.openUri)?.adapter;
      if (adapter) {
        const address = platform.addressOf(uri);
        if (address === null) return 'refused';
        adapter.openUri?.(address, options);
        return 'opened';
      }
      if (defaults.length === 0 && !platform.isReplaced('openUri')) return 'nobody';
      return platform.openUri(uri) ? 'opened' : 'refused';
    },
  };
}
export type ActionUi = ReturnType<typeof createActionUi>;
