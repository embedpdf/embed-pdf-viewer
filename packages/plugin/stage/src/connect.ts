/**
 * The stage's wiring to its surroundings, run once every dependency exists:
 * the refit on page-registry changes and the working set told to the engine
 * (every lens) and, for the default lens only, the page-state feed and the
 * navigation of the actions plugin. A thumbnail lens must never report page
 * state or win the last-wins executor registry and start navigating the sidebar.
 */
import type { PluginContext } from '@embedpdf/core';
import {
  ActionsToken,
  type ActionContext,
  type ActionExecutorResult,
  type ActionsHostCapability,
} from '@embedpdf/plugin-actions/contract/host';

import type { GoToOptions } from './contract';
import type { StageHostCapability } from './host-contract';
import type { StageModel } from './model';
import { navigateForDocument, type PlacementLatch } from './services/placement-latch';
import { connectWorkingSet } from './working-set';

/** The id of the main lens; additional lenses register under their own id. */
export const DEFAULT_LENS_ID = 'stage';

export function connectStage(
  ctx: PluginContext<StageModel>,
  stage: StageHostCapability,
  placement: PlacementLatch,
): void {
  // Rotate, move and delete change the registry revision, so the page geometry
  // under this lens changed: re-resolve the zoom intent and re-place. It
  // reacts to changes only, never to the initial value, so it cannot race the
  // level-triggered initial placement.
  ctx.watch(
    () => ctx.document()?.pagesSequence ?? 0,
    () => stage.refit(),
  );
  connectWorkingSet(ctx, stage);

  if (ctx.id !== DEFAULT_LENS_ID) return;
  const actions = ctx.tryGet(ActionsToken);
  if (!actions) return;
  feedPageState(ctx, stage, actions);
  registerNavigation(ctx, stage, actions, placement);
}

/**
 * The page-state feed. The stage is authoritative for what page the viewer is
 * on; the actions plugin's lifecycle coordinator owns when page-lifecycle
 * triggers fire. The feed reports `{ currentPage, visiblePages, placed, cause }`
 * (page refs, not indexes, so reordering is safe) on placement and on every
 * change; the coordinator buffers reports until the document has opened and
 * diffs them against what it last emitted, so this side only reports.
 */
function feedPageState(
  ctx: PluginContext<StageModel>,
  stage: StageHostCapability,
  actions: ActionsHostCapability,
): void {
  const snapshot = () => {
    const state = ctx.state.get();
    if (!state.placed) return null;
    return {
      currentPage: stage.getCurrentPage(),
      visiblePages: stage.listVisiblePages().map((page) => page.ref),
      cause: state.motionCause,
    };
  };
  ctx.watch(
    // The signature covers what is reported: the current page and the visible
    // page set. `cause` is left out on purpose: a cause flip alone is not a
    // page-state change and must not produce a report.
    () => {
      const current = snapshot();
      return current === null
        ? 'unplaced'
        : `${current.currentPage?.objectNumber ?? -1}|${current.visiblePages
            .map((page) => page.objectNumber)
            .sort((left, right) => left - right)
            .join(',')}`;
    },
    () => {
      const current = snapshot();
      if (current === null) return;
      actions.reportPageState({
        currentPage: current.currentPage,
        visiblePages: current.visiblePages,
        placed: true,
        cause: current.cause,
      });
    },
  );
}

/** Whether an action runs because the document opens. */
const isOpening = ({ event }: ActionContext): boolean =>
  event.type === 'document' && event.event === 'open';

/**
 * The GoTo and Named page verbs and a script's `this.pageNum = n`, for the
 * action engine. The dispatcher runs the verbs as deferred navigation effects,
 * after every document node of a tree succeeded, never in the middle of a
 * walk. They move the view by its own `scrollBehavior` setting, as a link
 * does. /N Print is not handled here: the dispatcher owns it.
 *
 * What the document asks for as it opens is different: it says where the view
 * starts. So it lands at once, and only while neither the app nor the user
 * chose a place.
 */
function registerNavigation(
  ctx: PluginContext<StageModel>,
  stage: StageHostCapability,
  actions: ActionsHostCapability,
  placement: PlacementLatch,
): void {
  /** Navigate for a document that opens, or as any action does. Answers whether it did. */
  const navigate = (opening: boolean, go: (options?: GoToOptions) => void): boolean => {
    if (opening) return navigateForDocument(placement, () => go({ behavior: 'instant' }));
    go();
    return true;
  };
  const settle = (navigated: boolean): ActionExecutorResult =>
    navigated
      ? { status: 'executed' }
      : { status: 'inert', reason: 'the app or the user already chose a page' };

  ctx.cleanup(
    actions.registerExecutor('goto', (node, actionContext) => {
      if (node.type !== 'goto') return { status: 'inert', reason: 'not a goto node' };
      const { destination } = node;
      if (!ctx.getPage(destination.page))
        return { status: 'failed', error: 'the destination page is not in this document' };
      return settle(
        navigate(isOpening(actionContext), (options) =>
          stage.goToDestination(destination, options),
        ),
      );
    }),
  );
  ctx.cleanup(
    actions.registerExecutor('named', (node, actionContext) => {
      if (node.type !== 'named') return { status: 'inert', reason: 'not a named node' };
      const opening = isOpening(actionContext);
      switch (node.name) {
        case 'NextPage':
          return settle(navigate(opening, (options) => stage.nextPage(options)));
        case 'PrevPage':
          return settle(navigate(opening, (options) => stage.previousPage(options)));
        case 'FirstPage':
          return settle(navigate(opening, (options) => stage.goToFirstPage(options)));
        case 'LastPage':
          return settle(navigate(opening, (options) => stage.goToLastPage(options)));
        default:
          return { status: 'inert', reason: `unknown named action '${node.name}'` };
      }
    }),
  );
  ctx.cleanup(
    actions.registerPageNavigator((pageIndex, { opening }) =>
      navigate(opening, (options) => stage.goToPage(pageIndex, options)),
    ),
  );
}
