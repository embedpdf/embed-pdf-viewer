/**
 * The actions plugin's service and features. A PDF's links, messages and page moves need nothing
 * from here: the viewer opens and shows them, with the config's `openUri` and `alert` when it has
 * them.
 */
import { DestroyRef, inject, Injectable, untracked } from '@angular/core';
import {
  CapabilityBinding,
  devWarn,
  injectKernelHost,
  pluginService,
  type EmbedPdfFeature,
} from '@embedpdf/angular/runtime';
import {
  actionsPlugin,
  ActionsToken,
  type ActionsCapability,
  type ActionsConfig,
  type ActionUiAdapter,
} from '@embedpdf/plugin-actions';
import { latestActionsUiHandlers } from '@embedpdf/web';

/**
 * The actions of the document in scope (`[epdfDocumentScope]`), else the active one:
 * `executeNamed()`, `execute()`, `dispatch()`, `readActionTree()`, the checks (`canExecuteNamed()`,
 * `isScriptingEnabled()`, …), the settings (`settings()`, `updateSettings()`, …, which work with
 * no document) and the streams (`executed$`, `diagnosticReported$`, `scriptFailed$`, …). With
 * no document every other call refuses with `not-ready`.
 */
@Injectable({ providedIn: 'root' })
export class EpdfActions extends pluginService({
  name: 'EpdfActions',
  feature: 'withActions()',
  token: ActionsToken,
  methods: [
    'executeNamed',
    'execute',
    'dispatch',
    'readActionTree',
    'isScriptingEnabled',
    'setUiAdapter',
    'setSubmitHandler',
    'registerExecutor',
    'runDocumentVerb',
    'prepareClose',
    'canExecute',
    'canExecuteNamed',
    'canDispatch',
  ],
  events: [
    'onExecuted',
    'onDiagnosticReported',
    'onScriptFailed',
    'onScriptDiagnosticReported',
    'onOpenSequenceCompleted',
  ],
}) {}

/** The actions plugin, for `provideEmbedPdf()`: `withActions({ javascript: { enabled: true } })`. */
export function withActions(config?: ActionsConfig): EmbedPdfFeature {
  return { plugins: [actionsPlugin(config)], services: [EpdfActions] };
}

/**
 * Your own handlers for the active document's actions: `openUri`, `alert`, `goToPage`.
 * @deprecated Give `provideEmbedPdf()` an `openUri` and an `alert`. Goes in 4.0.
 */
export type ActionsUiHandlers = Partial<ActionUiAdapter>;

/**
 * Give the active document's actions handlers of your own. `handlers` may be a function, which
 * runs once in an injection context, so your handlers can use your services. They follow the
 * active document, and are installed in the same change that makes a document ready, before
 * anything inside it can run an action. Without a handler it does nothing: links open, messages
 * show and scripts go to a page by themselves.
 * @deprecated Give `provideEmbedPdf()` an `openUri` and an `alert`: they serve every document, get
 * its id, and may use `inject()`. Goes in 4.0.
 */
export function withActionsUi(
  handlers?: ActionsUiHandlers | (() => ActionsUiHandlers),
): EmbedPdfFeature {
  return { plugins: [], setup: () => installActionsUi(handlers) };
}

/** Keep the adapter installed on the active document's actions while the viewer lives. */
function installActionsUi(handlers?: ActionsUiHandlers | (() => ActionsUiHandlers)): void {
  const host = injectKernelHost('withActionsUi()');
  if (!host.provides(ActionsToken)) {
    devWarn(
      'actions-ui-without-actions',
      'withActionsUi() has no actions plugin to give its handlers to. Add withActions() to provideEmbedPdf().',
    );
    return;
  }
  const given = typeof handlers === 'function' ? handlers() : handlers;
  const own = latestActionsUiHandlers(() => given);
  const actions = new CapabilityBinding(
    host,
    () => ActionsToken,
    () => null,
  ).capability;

  let installed: { actions: ActionsCapability; remove: () => void } | null = null;
  // On every change of the kernel, not in an effect: the adapter is there in the same change
  // that makes a document ready, so an action run as the document's UI appears finds it.
  const follow = () =>
    untracked(() => {
      const current = actions();
      if (installed?.actions === current) return;
      installed?.remove();
      installed = current && { actions: current, remove: current.setUiAdapter(own) };
    });
  const stop = host.subscribe(follow);
  follow();
  inject(DestroyRef).onDestroy(() => {
    stop();
    installed?.remove();
  });
}
