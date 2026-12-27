/**
 * @embedpdf/svelte/actions — the action engine's UI port.
 *
 * The plugin has no DOM: showing an alert and moving the view are this layer's job.
 * `useActionsUiAdapter()` installs the browser's defaults, and your own handlers before them.
 * Without it, an action that needs the UI reports a `no-adapter` diagnostic instead of running; a
 * website still opens when the app gave the viewer an `openUri`. The other readers are the
 * plugin's: `useActions()` (the API), `useActionsSettings()` and `useActionsEvent()`.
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
