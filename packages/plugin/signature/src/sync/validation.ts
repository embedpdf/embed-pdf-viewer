/**
 * Judging the signatures. The viewer judges the working copy by default
 * (unsaved edits count), so the verdict is the one the file a save produces
 * will get; its `persistedSummary` says what the loaded file says, and its
 * `invalidationPredicted` tells a signature the edits would invalidate from
 * one that was invalid before them. Verdicts are session state: a judgement
 * publishes its own, and `onValidated` fires where it does. Re-judging after
 * an edit waits for a pause: a pen stroke is many events, one analysis.
 *
 * The document's close ends a judgement at once, whatever it waits for, and
 * it publishes nothing; one that published as the document closed fires no
 * `onValidated`. The plugin's own judgements (after a load or an edit) run on
 * a newest-wins lane: starting one cancels the one before, whose verdicts would
 * be out of date. The ones a caller asks for are the caller's: they run side by
 * side, only the caller's signal or the close ends them, and each publishes its
 * own verdicts.
 *
 * A change of `trust` judges again at once, and marks the verdicts at hand as
 * pending until that judgement is in. A judgement that started under an older
 * `trust` publishes nothing, one a caller asked for included: it still
 * resolves with what it found.
 */
import { isPluginError, PluginError } from '@embedpdf/core';
import type { SignatureVerdict } from '@embedpdf/core-signature';

import type { SignatureValidateOptions } from '../contract';
import { markVerdictsPending, setVerdicts } from '../model';
import type { SignatureContext, SignatureServices } from '../services';

const REVALIDATE_DELAY_MS = 300;

export function createValidation(
  ctx: SignatureContext,
  { events }: Pick<SignatureServices, 'events'>,
) {
  const { validated } = events;
  const settings = ctx.settings();
  /** The plugin's own judgements. */
  const background = ctx.latest('validation');
  /** Which `trust` is in force: it counts the changes of the setting. */
  let trustNumber = 0;
  /** The plugin's own judgements that are running. */
  let running = 0;

  /**
   * Wait for `task` until the caller cancels or the document closes, whatever it waits for: the
   * app's trust anchors and the revocation checks are no engine calls the close would end.
   */
  const whileWanted = <T>(signal: AbortSignal | undefined, task: Promise<T>): Promise<T> =>
    ctx.cancellable(signal, ctx.whileOpen(task));

  /** The verdicts, or `null` when the engine can't judge signatures. Publishes nothing. */
  const judge = async (
    options: SignatureValidateOptions,
  ): Promise<readonly SignatureVerdict[] | null> => {
    if (!ctx.doc.signatures) return null;
    // The cryptography loads the first time a signature is checked.
    const { validateSignatures } = await whileWanted(
      options.signal,
      import('@embedpdf/core-signature'),
    );
    return whileWanted(
      options.signal,
      validateSignatures(ctx.doc, {
        trust: settings.get().trust,
        validationTime: options.validationTime,
        until: options.until ?? 'working-copy',
      }),
    );
  };

  /** Publish verdicts judged under `judgedUnder`: nothing, when `trust` has changed since. */
  const publish = (verdicts: readonly SignatureVerdict[], judgedUnder: number): void => {
    if (judgedUnder !== trustNumber) return;
    ctx.state.update(setVerdicts, verdicts);
    // A store subscriber can close the document as the verdicts land.
    if (ctx.isOpen()) validated.emit({ verdicts });
  };

  const validate = async (
    options: SignatureValidateOptions = {},
  ): Promise<readonly SignatureVerdict[]> => {
    const judgedUnder = trustNumber;
    const verdicts = await judge(options);
    if (!verdicts) return [];
    if (!ctx.isOpen()) {
      throw new PluginError(
        'instance-closed',
        'signature',
        'the document closed during validate()',
      );
    }
    publish(verdicts, judgedUnder);
    return verdicts;
  };

  let cancelRevalidate: (() => void) | null = null;
  const cancelScheduled = (): void => {
    cancelRevalidate?.();
    cancelRevalidate = null;
  };
  const validateInBackground = (): void => {
    running++;
    void background
      .run(async (run) => {
        const judgedUnder = trustNumber;
        const verdicts = await judge({ signal: run.signal });
        if (verdicts) run.commit(() => publish(verdicts, judgedUnder));
      })
      .finally(() => {
        running--;
      })
      .catch((error: unknown) => {
        // A newer judgement took over, or the document closed: neither is a failure.
        if (
          isPluginError(error, 'operation-cancelled') ||
          isPluginError(error, 'instance-closed')
        ) {
          return;
        }
        globalThis.console?.error('[signature] validation failed:', error);
      });
  };

  const validateNow = (): void => {
    cancelScheduled();
    validateInBackground();
  };

  return {
    validate,
    /** Judge now; a scheduled re-judgement is superseded. */
    validateNow,
    /** Judge once the edits pause. */
    revalidateSoon: (): void => {
      cancelScheduled();
      cancelRevalidate = ctx.clock.after(REVALIDATE_DELAY_MS, () => {
        cancelRevalidate = null;
        validateInBackground();
      });
    },
    /**
     * Judge again when `trust` changes: when there are verdicts, which are pending until then,
     * and when a judgement is running, which will publish nothing.
     */
    connect(): void {
      ctx.listen(settings.api.onSettingsChanged, ({ changedKeys }) => {
        if (!changedKeys.includes('trust')) return;
        trustNumber++;
        if (ctx.state.get().verdicts === null && running === 0) return;
        ctx.state.update(markVerdictsPending);
        validateNow();
      });
    },
  };
}
export type SignatureValidation = ReturnType<typeof createValidation>;
