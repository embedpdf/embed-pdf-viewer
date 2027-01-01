/**
 * The document's scripts. The `javascript` executor runs one node in one host
 * transaction: prefetch → start-up scripts (once) → run → commit → surface,
 * all inside the boundary. `startOwnScripts` runs the start-up scripts by
 * themselves, as the document opens. Print and submit effects are external:
 * replayed after the transaction releases, still inside the queue operation
 * that ran the scripts.
 */
import type { ScriptOutput, ScriptTransaction, ScriptUiEffect } from '@embedpdf/core-acrojs';
import type { PageObjectNumber } from '@embedpdf/engine-core/runtime';

import type {
  ActionDiagnostic,
  ActionNodeStatus,
  ActionOrigin,
  ActionsScriptEnvironment,
} from '../contract';
import type { DispatchCore } from '../dispatch/core';
import type { AnnotationCommitEntry, HostActionContext, StartedBy } from '../host-contract';
import { OPENING, ownScriptsStartedBy } from '../lifecycle/opening';
import type { ActionsContext, ActionsServices } from '../services';
import { intentOfSubmitEffect } from '../submit/intent';
import type { ActionsSubmit } from '../submit/perform';
import type { ActionsRealm } from './realm';
import type { ActionsScriptSurface } from './surface';
import { createScriptWorld } from './world';

/** Takes a diagnostic of a run: it's reported, and is in the result of the run. */
type Diagnose = (diagnostic: ActionDiagnostic) => void;

type FirePrint = (
  uiContext: { origin: ActionOrigin; phase: 'boot' | 'user' } | undefined,
  diagnose: Diagnose,
) => Promise<{ status: ActionNodeStatus; detail?: string }>;

/** The default cap on JavaScript nodes one dispatch may run. */
const DEFAULT_SCRIPT_NODES_PER_DISPATCH = 16;

/** What one transaction's scripts ask of the outside, kept until the transaction is over. */
interface External {
  readonly effect: Extract<ScriptUiEffect, { type: 'print' | 'submitForm' }>;
  readonly phase: 'boot' | 'user';
}

export function createScripts(
  ctx: ActionsContext,
  services: Pick<ActionsServices, 'ports' | 'queue' | 'form' | 'annotations' | 'shownPage'>,
  environment: ActionsScriptEnvironment,
  { scriptHost }: Pick<ActionsRealm, 'scriptHost'>,
  { performSubmit }: ActionsSubmit,
  { surfaceScriptResult }: Pick<ActionsScriptSurface, 'surfaceScriptResult'>,
  documentEvents: { firePrintThroughAdapter: FirePrint },
) {
  const ports = services.ports.slots;
  const { budget } = services.queue;
  const { firePrintThroughAdapter } = documentEvents;
  const { scriptWorldFor, scriptEventFor } = createScriptWorld(ctx, services);

  /** Commit one run's document effects through the owner sinks in the
   *  declared order (form first, then annotations); the first failure skips
   *  the rest across both streams. The calculations its form effects cause
   *  count for what started the run. Returns the failure summary, if any. */
  const commitScriptOutput = async (
    output: ScriptOutput,
    startedBy: StartedBy,
    diagnose: Diagnose,
  ): Promise<string | null> => {
    let failure: string | null = null;
    if (output.formEffects.length > 0) {
      if (!ports.formCommitSink) {
        diagnose({
          code: 'no-commit-sink',
          message: `script form effects dropped: no form commit sink registered (${output.formEffects.length})`,
        });
      } else {
        const result = await ports.formCommitSink(output.formEffects, startedBy);
        if (result.status === 'failed') failure = `form effects: ${result.error ?? 'failed'}`;
      }
    }
    if (output.annotEffects.length > 0) {
      if (failure) {
        diagnose({
          code: 'executor-failed',
          message: `script annot effects skipped after form failure (${output.annotEffects.length})`,
        });
      } else if (!ports.annotCommitSink) {
        diagnose({
          code: 'no-commit-sink',
          message: `script annot effects dropped: no annotation commit sink registered (${output.annotEffects.length})`,
        });
      } else {
        const entries: AnnotationCommitEntry[] = output.annotEffects.map((effect) => ({
          annotObjectNumber: effect.ref.kind === 'objectNumber' ? effect.ref.objectNumber : -1,
          ...(effect.ref.kind === 'objectNumber' ? { page: effect.ref.page } : {}),
          patch: effect.patch,
        }));
        const result = await ports.annotCommitSink(entries);
        const firstFailure = result.results.find((entry) => entry.status === 'failed');
        if (firstFailure)
          failure = `annotation ${firstFailure.annotObjectNumber}: ${firstFailure.error ?? 'failed'}`;
      }
    }
    if (failure) diagnose({ code: 'executor-failed', message: `script commit: ${failure}` });
    return failure;
  };

  // Print and submit effects are external: the /WP and /DP wrap runs
  // action trees (which may need their own host transactions) and the
  // submit dataset must be resolved from post-commit truth, so both run
  // after the transaction releases, still inside the queued operation.
  const splitExternal = (
    { uiEffects }: ScriptOutput,
    phase: External['phase'],
    external: External[],
  ): ScriptUiEffect[] =>
    uiEffects.filter((effect) => {
      if (effect.type !== 'print' && effect.type !== 'submitForm') return true;
      external.push({ effect, phase });
      return false;
    });

  const replayExternal = async (
    external: readonly External[],
    actionContext: HostActionContext,
    diagnose: Diagnose,
  ): Promise<void> => {
    for (const { effect, phase } of external) {
      if (effect.type === 'print') {
        await firePrintThroughAdapter({ origin: actionContext.origin, phase }, diagnose);
      } else {
        await performSubmit(
          intentOfSubmitEffect(effect),
          phase === 'boot' ? ownScriptsStartedBy(actionContext) : actionContext,
          diagnose,
        );
      }
    }
  };

  /**
   * Run the document's start-up scripts in this transaction, unless they ran. Their effects
   * belong to it, and what went wrong in them only degrades, never blocks. Answers the world a
   * script that follows runs in, read again when they changed something, and what became of them,
   * `null` when they ran before.
   */
  const startIn = async (
    transaction: ScriptTransaction,
    pageObjectNumber: PageObjectNumber,
    actionContext: HostActionContext,
    external: External[],
    diagnose: Diagnose,
  ) => {
    const built = await scriptWorldFor(pageObjectNumber);
    const boot = await transaction.boot({
      ...built.world,
      event: { kind: 'name-tree-boot', type: 'Doc', name: 'Open' },
    });
    if (!boot) return { built, startUp: null };
    const failure = await commitScriptOutput(boot, ownScriptsStartedBy(actionContext), diagnose);
    surfaceScriptResult(
      {
        uiEffects: splitExternal(boot, 'boot', external),
        diagnostics: boot.diagnostics,
        ...(boot.error ? { error: boot.error } : {}),
        ...actionContext,
        phase: 'boot',
        realm: 'document',
      },
      diagnose,
    );
    const changed = boot.formEffects.length > 0 || boot.annotEffects.length > 0;
    return {
      built: changed ? await scriptWorldFor(pageObjectNumber) : built,
      startUp: { error: boot.error?.message, failed: Boolean(boot.error ?? failure) },
    };
  };

  const firstPage = () => ctx.document()?.pages[0]?.ref.objectNumber;

  /** The document's start-up scripts as it opens (see {@link DispatchCore}). */
  const startOwnScripts: DispatchCore['startOwnScripts'] = async (diagnose) => {
    const page = firstPage();
    if (!scriptHost || page === undefined) return null;
    const external: External[] = [];
    const { startUp } = await scriptHost.transaction((transaction) =>
      startIn(transaction, page, OPENING, external, diagnose),
    );
    await replayExternal(external, OPENING, diagnose);
    if (!startUp) return null;
    if (startUp.error !== undefined) {
      diagnose({ code: 'executor-failed', message: `start-up scripts: ${startUp.error}` });
    }
    return startUp.failed ? 'partial' : 'executed';
  };

  if (!scriptHost) return { startOwnScripts };
  const nodeLimit = environment.maxScriptNodesPerDispatch ?? DEFAULT_SCRIPT_NODES_PER_DISPATCH;
  ports.executors.set('javascript', async (node, actionContext, diagnose) => {
    if (node.type !== 'javascript') return { status: 'inert', reason: 'not a JS node' };
    if (budget.scriptNodes >= nodeLimit) {
      return {
        status: 'inert',
        reason: `dispatch script budget exhausted (${nodeLimit} JS nodes)`,
      };
    }
    budget.scriptNodes += 1;
    const { source } = actionContext;
    const pageObjectNumber =
      source.kind === 'widget' || source.kind === 'page'
        ? source.page.objectNumber
        : source.kind === 'link' || source.kind === 'annotation'
          ? (source.page?.objectNumber ?? firstPage())
          : firstPage();
    if (pageObjectNumber === undefined) {
      return { status: 'inert', reason: 'no page to anchor the world on' };
    }
    const external: External[] = [];
    const outcome = await scriptHost.transaction<
      { status: 'executed' } | { status: 'failed'; error: string }
    >(async (transaction) => {
      const { built } = await startIn(
        transaction,
        pageObjectNumber,
        actionContext,
        external,
        diagnose,
      );
      const output = await transaction.run(node.script, {
        ...built.world,
        event: scriptEventFor(actionContext, built.snapshot),
      });
      surfaceScriptResult(
        {
          uiEffects: splitExternal(output, 'user', external),
          diagnostics: output.diagnostics,
          ...(output.error ? { error: output.error } : {}),
          ...actionContext,
          phase: 'user',
          realm: 'document',
        },
        diagnose,
      );
      if (output.error) return { status: 'failed', error: output.error.message };
      const failure = await commitScriptOutput(output, actionContext, diagnose);
      return failure ? { status: 'failed', error: failure } : { status: 'executed' };
    });
    await replayExternal(external, actionContext, diagnose);
    return outcome;
  });
  return { startOwnScripts };
}

export type ActionsScripts = ReturnType<typeof createScripts>;
