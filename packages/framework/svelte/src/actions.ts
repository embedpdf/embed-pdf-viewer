/**
 * @embedpdf/svelte/actions — the actions plugin's readers: `useActions()` (the API),
 * `useActionsSettings()` and `useActionsEvent()`. A PDF's links, messages and page moves need
 * nothing from here: `<Viewer>` opens and shows them, with its `openUri` and `alert` when the app
 * gave them.
 */

// Registration travels with the UI.
export * from '@embedpdf/plugin-actions';

export {
  useActions,
  useActionsEvent,
  useActionsSettings,
  useActionsUiAdapter,
} from './actions/readers.svelte';
export type { ActionsUiHandlers } from './actions/readers.svelte';
