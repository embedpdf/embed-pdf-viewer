/**
 * The React view of @embedpdf/plugin-actions — the action engine's UI port.
 *
 * The plugin is DOM-free; showing an alert and moving the view are this
 * layer's job. `useActionsUiAdapter()` installs the browser's defaults, and the
 * app's own handlers before them. Without it, an action that needs the UI
 * reports a `no-adapter` diagnostic instead of executing; a website still opens
 * when the app gave the viewer an `openUri`.
 */

// One-line-per-feature: registration travels with the UI.
export * from '@embedpdf/plugin-actions';
import { useEffect, useRef } from 'react';
import {
  ActionsToken,
  type ActionsCapability,
  type ActionUiAdapter,
} from '@embedpdf/plugin-actions';
// The browser's defaults are a host's to install, behind the app's handlers.
import { ActionsToken as ActionsHostToken } from '@embedpdf/plugin-actions/contract/host';
import { StageToken } from '@embedpdf/plugin-stage/contract';
import type { EventHook } from '@embedpdf/core';
import { createDefaultActionsUiAdapter, latestActionsUiHandlers } from '@embedpdf/web';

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

/** Your own handlers for any of the adapter's effects: `alert`, `goToPage`. */
export type ActionsUiHandlers = Partial<ActionUiAdapter>;

/**
 * Install the UI for the active document's action dispatcher: `handlers`, and
 * the browser's defaults behind them. The default policy (the origin×phase
 * visibility matrix, the browser's alert) is `@embedpdf/web`'s
 * `createDefaultActionsUiAdapter`, written once for every binding; this hook is
 * React glue only (late-bound handlers, stage navigation, identity-safe
 * install/uninstall). The doc.print authority gate is upstream (the actions
 * plugin) and not overridable.
 */
export function useActionsUiAdapter(handlers?: ActionsUiHandlers): void {
  const actions = useOptionalCapability(ActionsHostToken);
  const stage = useOptionalCapability(StageToken);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!actions) return;
    // The app's first: installing a UI can start the document's opening actions.
    const removeOwn = actions.setUiAdapter(latestActionsUiHandlers(() => handlersRef.current));
    const removeDefaults = actions.setDefaultUiAdapter(
      createDefaultActionsUiAdapter({ goToPage: (page) => stage?.goToPage(page) }),
    );
    return () => {
      removeOwn();
      removeDefaults();
    };
  }, [actions, stage]);
}
