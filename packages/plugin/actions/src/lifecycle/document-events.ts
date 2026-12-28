/**
 * The verb-shaped document events (/WC, /WS, /DS, /WP, /DP) and the print
 * door: one catalog lifecycle tree per event, run inside the current queue
 * operation and never throwing (a broken script must not cancel the user's
 * save or print), and a print request sent to the kernel's print, or, without
 * a printer, to the adapter, wrapped /WP → print → /DP under the print latch.
 */
import { PluginError, type OperationOptions } from '@embedpdf/core';

import type {
  ActionContext,
  ActionDiagnostic,
  ActionNodeStatus,
  ActionOrigin,
  ActionsCapability,
  ActionStepResult,
  ActionTriggerResult,
  DocumentTriggerEvent,
} from '../contract';
import type { DispatchCore } from '../dispatch/core';
import { foldSteps } from '../dispatch/fold';
import type { ActionsServices } from '../services';
import type { ActionsOpenSequence } from './open-sequence';
import { originOfRequest } from './opening';

export function createDocumentEvents(
  services: Pick<
    ActionsServices,
    | 'events'
    | 'policy'
    | 'catalog'
    | 'queue'
    | 'ui'
    | 'authority'
    | 'documentPrint'
    | 'printLatch'
    | 'settings'
  >,
  {
    ensureOpenSequenceBeforeDocEvent,
  }: Pick<ActionsOpenSequence, 'ensureOpenSequenceBeforeDocEvent'>,
  { runAndEmit }: DispatchCore,
) {
  const { reportDiagnostic } = services.events;
  const { permits } = services.policy;
  const { readDocumentActions, DOC_EVENT_TREES } = services.catalog;
  const { enqueue, budget } = services.queue;
  const { ui } = services;
  const { allowsPrint } = services.authority;
  const { documentPrint } = services;
  const printLatch = services.printLatch;

  /**
   * Run one catalog lifecycle tree inside the current queue operation, shared
   * by the dispatch path, `runDocumentVerb` and the print wrapper. Never
   * throws: a read or resolution failure degrades to a diagnostic, because a
   * broken script must not cancel the user's save or print.
   */
  const runDocEventTreeSafe = async (
    event: Exclude<DocumentTriggerEvent, 'open'>,
    diagnose: (diagnostic: ActionDiagnostic) => void,
  ): Promise<ActionStepResult | null> => {
    if (!services.settings.get().triggers.document) return null;
    try {
      await ensureOpenSequenceBeforeDocEvent();
      const snapshot = await readDocumentActions();
      const tree = snapshot?.[DOC_EVENT_TREES[event]];
      if (!tree?.root && !tree?.incomplete) return null;
      const actionContext: ActionContext = {
        origin: 'lifecycle',
        source: { kind: 'document' },
        event: { type: 'document', event: event },
      };
      return { source: { kind: 'document' }, tree, result: await runAndEmit(tree, actionContext) };
    } catch (error) {
      diagnose({
        code: 'trigger-failed',
        message: `${event}: ${error instanceof Error ? error.message : String(error)}`,
      });
      return null;
    }
  };

  /** The dispatch-path body for a verb-shaped document event. */
  const runDocumentEventOp = async (
    event: Exclude<DocumentTriggerEvent, 'open'>,
    diagnostics: ActionDiagnostic[],
    diagnose: (diagnostic: ActionDiagnostic) => void,
  ): Promise<ActionTriggerResult> => {
    const step = await runDocEventTreeSafe(event, diagnose);
    return foldSteps(step ? [step] : [], diagnostics);
  };

  /**
   * Both print paths (the Named Print verb, and script `doc.print()` effects
   * from the actions plane) go through here. While the latch is held
   * (including `runDocumentVerb('print')`'s body) a nested request is
   * suppressed with `reentrant-print`.
   *
   * With the kernel's print, a request starts `documents.print()` and
   * returns: the kernel runs /WP and /DP around the dialog through this
   * plugin's `aroundPrint` wrap, a `runDocumentVerb('print')` that waits for
   * the current queue operation, so it is never awaited here. The runner
   * applied the `print` rule to the verb; a script's request (`uiContext`)
   * meets it here.
   *
   * Without a printer: /WP → the UI adapter's `print` exactly once → /DP,
   * with the latch reset in `finally`. The adapter gets every script's
   * request and decides for itself. An adapter throw skips /DP (the latch
   * still resets). /DP fires when the adapter call returns, since a browser
   * cannot observe dialog completion.
   */
  const firePrintThroughAdapter = async (
    uiContext: { origin: ActionOrigin; phase: 'boot' | 'user' } | undefined,
    diagnose: (diagnostic: ActionDiagnostic) => void,
  ): Promise<{ status: ActionNodeStatus; detail?: string }> => {
    if (printLatch.active) {
      diagnose({
        code: 'reentrant-print',
        message:
          'print request during a document print event — suppressed (one dialog per request)',
      });
      return { status: 'blocked', detail: 'reentrant print suppressed' };
    }
    if (!allowsPrint()) {
      diagnose({ code: 'blocked', message: 'print: doc.print is not allowed' });
      return { status: 'blocked', detail: 'doc.print is not allowed' };
    }
    if (documentPrint.available()) {
      if (uiContext && !permits('print', originOfRequest(uiContext), diagnose)) {
        return { status: 'blocked' };
      }
      documentPrint.start().catch((error: unknown) =>
        diagnose({
          code: 'trigger-failed',
          message: `print: ${error instanceof Error ? error.message : String(error)}`,
        }),
      );
      return { status: 'executed' };
    }
    if (!ui.adapterWith('print')) {
      diagnose({ code: 'no-adapter', message: 'print: no UI adapter installed' });
      return { status: 'no-executor', detail: 'no UI adapter installed' };
    }
    printLatch.active = true;
    try {
      await runDocEventTreeSafe('will-print', diagnose);
      const adapter = ui.adapterWith('print');
      if (!adapter) return { status: 'no-executor', detail: 'UI adapter uninstalled mid-print' };
      if (uiContext) adapter.print?.(uiContext);
      else adapter.print?.();
      await runDocEventTreeSafe('did-print', diagnose);
      return { status: 'executed' };
    } finally {
      printLatch.active = false;
    }
  };

  /** One queue operation of a save, with one script budget for all it runs. */
  const inSaveTurn = <T>(
    body: (diagnose: (diagnostic: ActionDiagnostic) => void) => Promise<T>,
  ): Promise<T> =>
    enqueue(() => {
      budget.scriptNodes = 0;
      return body((diagnostic) => reportDiagnostic(diagnostic, { source: { kind: 'document' } }));
    });

  /**
   * The two halves of a save (`documents.save()`), each a queue operation of its own: /WS with
   * the read, so what it changes is in the bytes, and /DS once the file is saved. What saves the
   * file runs between them, outside the queue: the document's links and buttons work while a
   * large file uploads, and the app may read the document again.
   */
  const readForSave = <T>(read: () => Promise<T>): Promise<T> =>
    inSaveTurn(async (diagnose) => {
      await runDocEventTreeSafe('will-save', diagnose);
      return read();
    });
  const didSave = (): Promise<void> =>
    inSaveTurn(async (diagnose) => {
      await runDocEventTreeSafe('did-save', diagnose);
    });

  return {
    runDocumentEventOp,
    firePrintThroughAdapter,
    readForSave,
    didSave,
    api: {
      runDocumentVerb: <T>(
        verb: 'save' | 'print',
        operation: () => Promise<T> | T,
        options?: OperationOptions,
      ): Promise<T> =>
        enqueue(async () => {
          budget.scriptNodes = 0; // one script budget for the whole verb operation
          const diagnose = (diagnostic: ActionDiagnostic): void =>
            reportDiagnostic(diagnostic, { source: { kind: 'document' } });
          const before = verb === 'save' ? ('will-save' as const) : ('will-print' as const);
          const after = verb === 'save' ? ('did-save' as const) : ('did-print' as const);
          const body = async (): Promise<T> => {
            // A before-event failure never cancels the user's verb;
            // runDocEventTreeSafe already degrades to diagnostics.
            await runDocEventTreeSafe(before, diagnose);
            // The caller can still cancel here; once the operation started,
            // it finishes, and so does its after-event.
            if (options?.signal?.aborted) {
              throw new PluginError('operation-cancelled', 'actions', `${verb} was cancelled`, {
                cause: options.signal.reason,
              });
            }
            // `operation()` throwing skips the after-event and rethrows: no
            // /DS for a failed save.
            const value = await operation();
            await runDocEventTreeSafe(after, diagnose);
            return value;
          };
          if (verb !== 'print') return body();
          // The print verb holds the print latch for its whole body, so a /WP
          // or /DP script calling doc.print() is suppressed instead of
          // opening a second dialog.
          printLatch.active = true;
          try {
            return await body();
          } finally {
            printLatch.active = false;
          }
        }, options),
    } satisfies Partial<ActionsCapability>,
  };
}
export type ActionsDocumentEvents = ReturnType<typeof createDocumentEvents>;
