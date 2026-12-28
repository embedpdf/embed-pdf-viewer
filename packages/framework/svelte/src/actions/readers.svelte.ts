/**
 * The actions' readers: the API, the settings, the events, and the handlers of its own a
 * component gives one document's actions.
 */
import { untrack } from 'svelte';
import type { EventHook } from '@embedpdf/core';
import { ActionsToken } from '@embedpdf/plugin-actions';
import type { ActionsCapability, ActionUiAdapter } from '@embedpdf/plugin-actions';
import { latestActionsUiHandlers } from '@embedpdf/web';
import {
  useCapability,
  useCapabilityEvent,
  useOptionalCapability,
} from '../runtime/readers.svelte';
import { settingsReader } from '../runtime/state.svelte';
import { valueOf, type MaybeGetter } from '../runtime/values.svelte';

/**
 * The actions API (`execute`, `executeNamed`, `dispatch`, the settings) of the nearest
 * `<DocumentScope>`'s document, else the active one. Outside a ready document the settings calls
 * work and every other method throws `not-ready`.
 */
export function useActions(): ActionsCapability {
  return useCapability(ActionsToken);
}

/** The actions settings (`policy`, `triggers`, `openSequence`, `javascript`), with or without a document. Takes a selector. */
export const useActionsSettings = settingsReader(ActionsToken);

/** Subscribe to one actions event while the component lives: `useActionsEvent((actions) => actions.onExecuted, handler)`. */
export function useActionsEvent<T>(
  select: (actions: ActionsCapability) => EventHook<T>,
  handler: (event: T) => void,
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
 * lives. They are read each time an action needs them, so a handler that reads `$state` sees its
 * current value, and handlers passed as a function (`() => handlers`) can be swapped. Without a
 * handler it does nothing: links open, messages show and scripts go to a page by themselves.
 * @deprecated Give `<Viewer>` an `openUri` and an `alert`: they serve every document, and get its
 * id. Goes in 4.0.
 */
export function useActionsUiAdapter(handlers?: MaybeGetter<ActionsUiHandlers | undefined>): void {
  const actions = useOptionalCapability(ActionsToken);
  $effect(() => {
    const current = actions.current;
    if (!current) return;
    return untrack(() => current.setUiAdapter(latestActionsUiHandlers(() => valueOf(handlers))));
  });
}
