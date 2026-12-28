/**
 * @embedpdf/vue/actions: the Vue view of `@embedpdf/plugin-actions`: the actions
 * API, its settings and its events. A PDF's links, messages and page moves need
 * nothing from here: `<Viewer>` opens and shows them, with its `openUri` and
 * `alert` when the app gave them.
 */

// One line per feature: registration travels with the UI.
export * from '@embedpdf/plugin-actions';
import { toValue, watch } from 'vue';
import type { MaybeRefOrGetter } from 'vue';
import { ActionsToken } from '@embedpdf/plugin-actions';
import type { ActionsCapability, ActionUiAdapter } from '@embedpdf/plugin-actions';
import type { EventHook } from '@embedpdf/core';
import { latestActionsUiHandlers } from '@embedpdf/web';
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

/**
 * Your own handlers for the actions of one document: `openUri`, `alert`, `goToPage`.
 * @deprecated Give `<Viewer>` an `openUri` and an `alert`. Goes in 4.0.
 */
export type ActionsUiHandlers = Partial<ActionUiAdapter>;

/**
 * Give the actions of the document in scope handlers of your own, for as long as the component
 * lives. `handlers` can be a ref or a getter: they are read each time an action needs them.
 * Without a handler it does nothing: links open, messages show and scripts go to a page by
 * themselves.
 * @deprecated Give `<Viewer>` an `openUri` and an `alert`: they serve every document, and get its
 * id. Goes in 4.0.
 */
export function useActionsUiAdapter(
  handlers?: MaybeRefOrGetter<ActionsUiHandlers | undefined>,
): void {
  const actions = useOptionalCapability(ActionsToken);
  // `sync`: installed in the same change that made the capability resolvable,
  // so no action between that change and the next render misses it.
  watch(
    actions,
    (current, _previous, onCleanup) => {
      if (!current) return;
      onCleanup(current.setUiAdapter(latestActionsUiHandlers(() => toValue(handlers))));
    },
    { immediate: true, flush: 'sync' },
  );
}
