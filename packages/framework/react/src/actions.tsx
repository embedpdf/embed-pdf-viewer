/**
 * The React view of @embedpdf/plugin-actions: the actions API, its settings and
 * its events. A PDF's links, messages and page moves need nothing from here:
 * `<Viewer>` opens and shows them, with its `openUri` and `alert` when the app
 * gave them.
 */

// One-line-per-feature: registration travels with the UI.
export * from '@embedpdf/plugin-actions';
import { useEffect, useRef } from 'react';
import {
  ActionsToken,
  type ActionsCapability,
  type ActionUiAdapter,
} from '@embedpdf/plugin-actions';
import type { EventHook } from '@embedpdf/core';
import { latestActionsUiHandlers } from '@embedpdf/web';

import { useCapability, useCapabilityEvent, useOptionalCapability } from './runtime';
import { settingsHook } from './state';

/**
 * The actions capability (executeNamed, execute, dispatch, the settings) of
 * the surrounding `<DocumentScope>`'s document, else the active one. Outside
 * a document, the settings calls work and every other method throws
 * `not-ready`.
 */
export function useActions(): ActionsCapability {
  return useCapability(ActionsToken);
}

/** The actions settings (`policy`, `triggers`, `openSequence`, `javascript`), with or without a document. Takes a selector. */
export const useActionsSettings = settingsHook(ActionsToken);

/** Subscribe to one actions event for the mounted lifetime: `useActionsEvent((actions) => actions.onExecuted, handler)`. */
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
 * is mounted. Without a handler it does nothing: links open, messages show and scripts go to a
 * page by themselves.
 * @deprecated Give `<Viewer>` an `openUri` and an `alert`: they serve every document, and get its
 * id. Goes in 4.0.
 */
export function useActionsUiAdapter(handlers?: ActionsUiHandlers): void {
  const actions = useOptionalCapability(ActionsToken);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(
    () => actions?.setUiAdapter(latestActionsUiHandlers(() => handlersRef.current)),
    [actions],
  );
}
