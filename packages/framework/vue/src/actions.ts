/**
 * @embedpdf/vue/actions: the Vue view of `@embedpdf/plugin-actions`, the
 * action engine's UI port.
 *
 * The plugin has no DOM: showing an alert and moving the view are this layer's
 * job. `useActionsUiAdapter()` installs the browser's defaults, and your own
 * handlers before them. Without it, an action that needs the UI reports a
 * `no-adapter` diagnostic instead of running; a website still opens when the
 * app gave the viewer an `openUri`.
 */

// One line per feature: registration travels with the UI.
export * from '@embedpdf/plugin-actions';
import { toValue, watch } from 'vue';
import type { MaybeRefOrGetter } from 'vue';
import { ActionsToken } from '@embedpdf/plugin-actions';
import type { ActionsCapability, ActionUiAdapter } from '@embedpdf/plugin-actions';
// The browser's defaults are a host's to install, behind the app's handlers.
import { ActionsToken as ActionsHostToken } from '@embedpdf/plugin-actions/contract/host';
import { StageToken } from '@embedpdf/plugin-stage/contract';
import type { EventHook } from '@embedpdf/core';
import { createDefaultActionsUiAdapter, latestActionsUiHandlers } from '@embedpdf/web';
import { useCapability, useCapabilityEvent, useOptionalCapability } from './runtime/capabilities';
import { settingsComposable } from './state';

/**
 * The actions API (`execute`, `executeNamed`, `dispatch`, the settings) of the
 * nearest `<DocumentScope>`'s document, else the active one. The object never
 * changes; outside a document the settings calls work and every other method
 * throws `not-ready`.
 */
export function useActions(): ActionsCapability {
  return useCapability(ActionsToken);
}

/** The actions settings (`policy`, `triggers`, `openSequence`, `javascript`), with or without a document, as refs. Takes a selector. */
export const useActionsSettings = settingsComposable(ActionsToken);

/** Subscribe to one actions event while the component lives: `useActionsEvent((actions) => actions.onExecuted, handler)`. */
export function useActionsEvent<Event>(
  select: (actions: ActionsCapability) => EventHook<Event>,
  handler: (event: Event) => void,
): void {
  useCapabilityEvent(ActionsToken, select, handler);
}

/** Your own handlers for any of the adapter's effects: `alert`, `goToPage`. */
export type ActionsUiHandlers = Partial<ActionUiAdapter>;

/**
 * Install the UI for the action dispatcher of the document in scope, for as
 * long as the component lives: `handlers`, and the browser's defaults behind
 * them. The defaults (which effects may show themselves for which start, the
 * browser's alert) are `@embedpdf/web`'s `createDefaultActionsUiAdapter`,
 * written once for every framework; this is the Vue glue. `handlers` can be a
 * ref or a getter: they are read each time an action needs them, so changing
 * them never installs anything again. That happens only when the document or
 * its Stage changes. The `doc.print` permission is checked by the plugin,
 * before any handler runs.
 */
export function useActionsUiAdapter(
  handlers?: MaybeRefOrGetter<ActionsUiHandlers | undefined>,
): void {
  const actions = useOptionalCapability(ActionsHostToken);
  const stage = useOptionalCapability(StageToken);
  // `sync`: installed in the same change that made the capability resolvable,
  // so no action between that change and the next render misses it.
  watch(
    [actions, stage],
    ([current, view], _previous, onCleanup) => {
      if (!current) return;
      // The app's first: installing a UI can start the document's opening actions.
      const removeOwn = current.setUiAdapter(latestActionsUiHandlers(() => toValue(handlers)));
      const removeDefaults = current.setDefaultUiAdapter(
        createDefaultActionsUiAdapter({ goToPage: (pageIndex) => view?.goToPage(pageIndex) }),
      );
      // One cleanup for both: Vue 3.4 keeps only the last one registered.
      onCleanup(() => {
        removeOwn();
        removeDefaults();
      });
    },
    { immediate: true, flush: 'sync' },
  );
}
