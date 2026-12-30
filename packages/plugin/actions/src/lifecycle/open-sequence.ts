/**
 * The document-open sequence and its latch. The sequence goes to the page the
 * document opens on, runs its start-up scripts (the catalog's name tree),
 * then the catalog /OpenAction, and only then releases the page-lifecycle
 * barrier, so the first page /O fires after all of them. The page comes first
 * because the scripts' engine may still have to load. It fires once: at the
 * first sign that someone is looking (`'auto'`), at bringup (`'headless'`), or
 * never (`'off'`, which still releases the barrier). That sign is the Stage
 * showing a page, a first user-origin dispatch, or a UI adapter installing.
 * Unless it is off, it runs before the first verb-shaped document event (/WS,
 * /WP, /WC, …).
 */
import type { Unsubscribe } from '@embedpdf/core';
import type { DocumentActionsSnapshot, PdfActionTree } from '@embedpdf/engine-core/runtime';

import type { ActionDiagnostic, ActionStepResult, ActionTriggerResult } from '../contract';
import type { DispatchCore } from '../dispatch/core';
import { foldSteps } from '../dispatch/fold';
import type { ActionsHostCapability } from '../host-contract';
import type { ActionsRealm } from '../scripting/realm';
import type { ActionsServices } from '../services';
import { OPENING } from './opening';
import type { ActionsPageLifecycle } from './page-lifecycle';

export function createOpenSequence(
  services: Pick<
    ActionsServices,
    'events' | 'policy' | 'catalog' | 'queue' | 'ui' | 'settings' | 'shownPage'
  >,
  {
    releaseBarrier,
    resetCascade,
    reportPageState,
  }: Pick<ActionsPageLifecycle, 'releaseBarrier' | 'resetCascade' | 'reportPageState'>,
  { endStartUp }: Pick<ActionsRealm, 'endStartUp'>,
  { runAndEmit, startOwnScripts }: DispatchCore,
) {
  const { reportDiagnostic, openSequenceCompleted } = services.events;
  /** The `openSequence` setting, read when it decides: it applies until the sequence has run. */
  const mode = () => services.settings.get().openSequence;
  const { readDocumentActions } = services.catalog;
  const { enqueue } = services.queue;
  const { ui } = services;
  let openFired = false;
  /** Whether anything said that someone is looking at the document. */
  let sawSomeone = false;

  /**
   * Run the document's start-up scripts, when it has any: without one, the script engine isn't
   * loaded. They follow the rule for scripts that run by themselves. What goes wrong here never
   * keeps the opening action from running. Answers what became of them, `null` when they had no
   * turn here.
   */
  const startScripts = async (
    { nameTreeScripts }: DocumentActionsSnapshot,
    diagnose: (diagnostic: ActionDiagnostic) => void,
  ): Promise<ActionTriggerResult['status'] | null> => {
    if (nameTreeScripts.length === 0) return null;
    if (!services.policy.permits('javascript', OPENING.origin, diagnose)) return 'inert';
    try {
      return await startOwnScripts(diagnose);
    } catch (error) {
      diagnose({
        code: 'trigger-failed',
        message: `start-up scripts: ${error instanceof Error ? error.message : String(error)}`,
      });
      return 'partial';
    }
  };

  /**
   * The page the document opens on, as a tree to run, or null when it names none. A destination
   * and a lone GoTo action say the same thing (ISO 32000-2 Table 29, /OpenAction).
   */
  const openingView = ({
    openDestination,
    openAction,
  }: DocumentActionsSnapshot): PdfActionTree | null => {
    if (openDestination) {
      return {
        root: { type: 'goto', subtype: 'GoTo', destination: openDestination, next: [] },
        incomplete: false,
        warnings: [],
      };
    }
    const root = openAction?.root;
    return root?.type === 'goto' && root.next.length === 0 && !openAction?.incomplete
      ? openAction
      : null;
  };

  /** The sequence body. Runs inside the queue (through dispatch or the
   *  latch's own enqueue); callers guarantee `openFired` was set. */
  const runOpenSequenceOp = async (): Promise<ActionTriggerResult> => {
    const diagnostics: ActionDiagnostic[] = [];
    const steps: ActionStepResult[] = [];
    let startUp: ActionTriggerResult['status'] | null = null;
    try {
      // With the document's triggers off its own actions stay out; the page actions still follow.
      const snapshot = services.settings.get().triggers.document
        ? await readDocumentActions()
        : null;
      if (snapshot) {
        const { openAction } = snapshot;
        const runOpening = async (tree: PdfActionTree): Promise<void> => {
          const result = await runAndEmit(tree, OPENING);
          steps.push({ source: OPENING.source, tree, result });
        };
        const view = openingView(snapshot);
        if (view) await runOpening(view);
        startUp = await startScripts(snapshot, (diagnostic) => {
          diagnostics.push(diagnostic);
          reportDiagnostic(diagnostic, { action: 'javascript', source: OPENING.source });
        });
        if (openAction && openAction !== view && (openAction.root || openAction.incomplete)) {
          await runOpening(openAction);
        }
      }
    } catch (error) {
      const diagnostic: ActionDiagnostic = {
        code: 'trigger-failed',
        message: `open sequence failed: ${error instanceof Error ? error.message : String(error)}`,
      };
      diagnostics.push(diagnostic);
      reportDiagnostic(diagnostic, { source: { kind: 'document' } });
    } finally {
      endStartUp();
      // Release after the document steps, on every path; page-open emission
      // enqueues behind this operation (never awaited here: awaiting our own
      // queue would deadlock).
      releaseBarrier(true);
    }
    const result = foldSteps(steps, diagnostics, startUp);
    openSequenceCompleted.emit({ result });
    return result;
  };

  /**
   * The catalog /OpenAction never runs after a /WS, /WP or /WC script: before
   * the first verb-shaped document event, an armed but unfired open sequence
   * runs inline (the caller is already inside the queue; `runOpenSequenceOp`
   * never enqueues). It does not wait for the initial page /O: the guarantee
   * is catalog-level.
   */
  const ensureOpenSequenceBeforeDocEvent = async (): Promise<void> => {
    if (openFired || mode() === 'off') return;
    openFired = true;
    await runOpenSequenceOp();
  };

  const maybeFireOpenSequence = (): void => {
    if (openFired) return;
    if (mode() === 'off') {
      // The sequence never runs, but feeds must not buffer forever.
      openFired = true;
      endStartUp();
      releaseBarrier(false);
      return;
    }
    if (mode() !== 'headless' && !sawSomeone) return;
    openFired = true;
    void enqueue(() => runOpenSequenceOp());
  };

  const noteSomeone = (): void => {
    if (sawSomeone) return;
    sawSomeone = true;
    maybeFireOpenSequence();
  };

  const noteUserActivity = (): void => {
    resetCascade();
    noteSomeone();
  };

  /** Claim the one-shot open for a dispatched document-open trigger: false
   *  when it already fired (the caller reports a replay). */
  const claim = (): boolean => {
    if (openFired) return false;
    openFired = true;
    return true;
  };

  return {
    run: runOpenSequenceOp,
    ensureOpenSequenceBeforeDocEvent,
    noteUserActivity,
    claim,
    /** Arm the latch at bringup: fires immediately for 'headless', releases
     *  the barrier for 'off', waits for a sign of someone for 'auto'. */
    arm: maybeFireOpenSequence,
    api: {
      setUiAdapter: (adapter): Unsubscribe => {
        if (!adapter) return ui.turnOff();
        const remove = ui.install(adapter);
        noteSomeone();
        return remove;
      },
      reportPageState: (report): void => {
        services.shownPage.note(report);
        reportPageState(report);
        // The report is in first: the first page /O fires for the page that shows.
        if (report.placed) noteSomeone();
      },
    } satisfies Partial<ActionsHostCapability>,
  };
}
export type ActionsOpenSequence = ReturnType<typeof createOpenSequence>;
