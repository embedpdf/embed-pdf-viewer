/**
 * Judging the signatures. The viewer judges the working copy by default
 * (unsaved edits count), so the verdict is the one the file a save produces
 * will get. Verdicts are session state: a judgement publishes its own, and
 * `onValidated` fires where it does. Re-judging after an edit waits for a
 * pause: a pen stroke is many events, one analysis.
 *
 * Every judgement runs on a lane of the kernel's, so one that ends after the
 * document closed publishes nothing. The plugin's own judgements (after a load
 * or an edit) are newest-wins: starting one cancels the one before, whose
 * verdicts would be out of date. The ones a caller asks for run one at a time,
 * in call order, and nothing but their caller cancels them.
 */
import { isPluginError } from '@embedpdf/core';
import type { SignatureVerdict } from '@embedpdf/core-signature';

import type { SignatureValidateOptions } from '../contract';
import { setVerdicts } from '../model';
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
  /**
   * The judgements callers ask for. The queue runs one at a time, so their
   * lane never holds two and none cancels another.
   */
  const asked = ctx.serialQueue('validate');
  const askedLane = ctx.latest('validate');

  /** The verdicts, or `null` when the engine can't judge signatures. Publishes nothing. */
  const judge = async (
    options: SignatureValidateOptions,
  ): Promise<readonly SignatureVerdict[] | null> => {
    if (!ctx.doc.signatures) return null;
    // The cryptography loads the first time a signature is checked.
    const { validateSignatures } = await ctx.cancellable(
      options.signal,
      import('@embedpdf/core-signature'),
    );
    return ctx.cancellable(
      options.signal,
      validateSignatures(ctx.doc, {
        trust: settings.get().trust,
        validationTime: options.validationTime,
        until: options.until ?? 'working-copy',
      }),
    );
  };

  const publish = (verdicts: readonly SignatureVerdict[]): void => {
    ctx.state.update(setVerdicts, verdicts);
    validated.emit({ verdicts });
  };

  const validate = (options: SignatureValidateOptions = {}): Promise<readonly SignatureVerdict[]> =>
    asked(
      () =>
        askedLane.run(async (run) => {
          const verdicts = await judge({ ...options, signal: run.signal });
          if (!verdicts) return [];
          // After the close the commit runs nothing, and the lane rejects `instance-closed`.
          run.commit(() => publish(verdicts));
          return verdicts;
        }, options),
      options,
    );

  let cancelRevalidate: (() => void) | null = null;
  const cancelScheduled = (): void => {
    cancelRevalidate?.();
    cancelRevalidate = null;
  };
  const validateInBackground = (): void => {
    void background
      .run(async (run) => {
        const verdicts = await judge({ signal: run.signal });
        if (verdicts) run.commit(() => publish(verdicts));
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

  return {
    validate,
    /** Judge now; a scheduled re-judgement is superseded. */
    validateNow: (): void => {
      cancelScheduled();
      validateInBackground();
    },
    /** Judge once the edits pause. */
    revalidateSoon: (): void => {
      cancelScheduled();
      cancelRevalidate = ctx.clock.after(REVALIDATE_DELAY_MS, () => {
        cancelRevalidate = null;
        validateInBackground();
      });
    },
  };
}
export type SignatureValidation = ReturnType<typeof createValidation>;
