/**
 * Judging the signatures. The viewer judges the working copy by default
 * (unsaved edits count), so the verdict is the one the file a save produces
 * will get; its `persistedSummary` says what the loaded file says, and its
 * `invalidationPredicted` tells a signature the edits would invalidate from
 * one that was invalid before them. The whole document's verdict is made from
 * the same verdicts and published with them.
 *
 * Closing the document cancels all checks and prevents further publication, including
 * `onValidated` events. A new background check cancels its predecessor. Manual checks
 * can run side by side and publish independently while their inputs are current.
 *
 * A change to the document or validation settings invalidates the verdicts immediately. Only the new check waits
 * for edits to pause. A manual check still resolves for its caller if its inputs change,
 * but its results cannot update the session or fire `onValidated`.
 */
import { isPluginError, PluginError } from '@embedpdf/core';
import type { DocumentVerdict, SignatureVerdict } from '@embedpdf/core-signature';

import type { SignatureValidateOptions } from '../contract';
import { markValidationFailed, markVerdictsPending, setVerdicts } from '../model';
import type { SignatureContext, SignatureServices } from '../services';

const REVALIDATE_DELAY_MS = 300;

/** One check's verdicts, and the whole document's verdict made from them. */
interface Judgement {
  readonly verdicts: readonly SignatureVerdict[];
  readonly documentVerdict: DocumentVerdict | null;
}

export function createValidation(
  ctx: SignatureContext,
  { events }: Pick<SignatureServices, 'events'>,
) {
  const { validated } = events;
  const settings = ctx.settings();
  /** The plugin's own judgements. */
  const background = ctx.latest('validation');
  /** Counts changes to the document and validation settings, including edits during the debounce interval. */
  let inputVersion = 0;
  /** Every judgement in progress, including those requested by a caller. */
  let running = 0;

  /**
   * Wait for `task` until the caller cancels or the document closes, whatever it waits for: the
   * app's trust anchors and the revocation checks are no engine calls the close would end.
   */
  const whileWanted = <T>(signal: AbortSignal | undefined, task: Promise<T>): Promise<T> =>
    ctx.cancellable(signal, ctx.whileOpen(task));

  /** The judgement, or `null` when the engine can't judge signatures. Publishes nothing. */
  const judge = async (options: SignatureValidateOptions): Promise<Judgement | null> => {
    if (!ctx.doc.signatures) return null;
    const { trust, validationRevocation } = settings.get();
    // Request the validator only when a signature needs checking.
    const { documentVerdict, validateSignatures } = await whileWanted(
      options.signal,
      import('@embedpdf/core-signature'),
    );
    const verdicts = await whileWanted(
      options.signal,
      validateSignatures(ctx.doc, {
        trust,
        revocation:
          validationRevocation && trust
            ? {
                async fetch(request) {
                  // A check may still be waiting for a reply when the app disables lookups.
                  // Do not let it start another request through the previous source.
                  if (
                    options.signal?.aborted ||
                    !ctx.isOpen() ||
                    settings.get().validationRevocation !== validationRevocation ||
                    settings.get().trust !== trust
                  ) {
                    throw new Error('signature validation settings changed or the check ended');
                  }
                  return validationRevocation.fetch(request);
                },
              }
            : null,
        validationTime: options.validationTime,
        until: options.until ?? 'working-copy',
      }),
    );
    return { verdicts, documentVerdict: documentVerdict(verdicts) };
  };

  // A check of the opened file can answer its caller while edits are pending, but only
  // the working copy can settle them. A download clears the dirty flag without replacing
  // the opened file, so also check which bytes the current verdicts describe.
  const canPublish = (until: SignatureValidateOptions['until'], judgedUnder: number): boolean => {
    if (judgedUnder !== inputVersion) return false;
    if (until !== 'persisted') return true;
    const { verdicts, verdictsPending, validationFailed } = ctx.state.get();
    return (
      !verdictsPending &&
      !validationFailed &&
      !ctx.document()?.hasUnsavedChanges &&
      !verdicts?.some((verdict) => verdict.modifications.basis === 'working-copy')
    );
  };

  const publish = (judgement: Judgement, judgedUnder: number): void => {
    ctx.state.update(setVerdicts, judgement.verdicts, judgement.documentVerdict);
    // A subscriber can change the inputs or close the document as the verdicts land.
    if (ctx.isOpen() && judgedUnder === inputVersion) validated.emit(judgement);
  };

  const cancelled = (error: unknown) =>
    isPluginError(error, 'operation-cancelled') || isPluginError(error, 'instance-closed');

  const check = async (
    options: SignatureValidateOptions,
    commit: (effect: () => void) => void,
  ): Promise<readonly SignatureVerdict[]> => {
    const judgedUnder = inputVersion;
    running++;
    try {
      const judgement = await judge(options);
      if (!judgement) return [];
      if (!ctx.isOpen()) {
        throw new PluginError(
          'instance-closed',
          'signature',
          'the document closed during validate()',
        );
      }
      if (canPublish(options.until, judgedUnder)) commit(() => publish(judgement, judgedUnder));
      return judgement.verdicts;
    } catch (error) {
      if (!cancelled(error) && ctx.isOpen() && canPublish(options.until, judgedUnder)) {
        commit(() => ctx.state.update(markValidationFailed));
      }
      throw error;
    } finally {
      running--;
    }
  };

  const validate = (options: SignatureValidateOptions = {}) => check(options, (effect) => effect());

  let cancelRevalidate: (() => void) | null = null;
  const cancelScheduled = (): void => {
    cancelRevalidate?.();
    cancelRevalidate = null;
  };
  const validateInBackground = (): void => {
    void background
      .run((run) => check({ signal: run.signal }, run.commit))
      .catch((error: unknown) => {
        if (cancelled(error)) return;
        globalThis.console?.error('[signature] validation failed:', error);
      });
  };

  /** A listener can close the document or start a replacement while the state changes. */
  const invalidate = (): boolean => {
    if (!ctx.isOpen()) return false;
    const version = ++inputVersion;
    cancelScheduled();
    background.cancel();
    ctx.state.update(markVerdictsPending);
    return ctx.isOpen() && version === inputVersion;
  };

  const validateNow = (): void => {
    cancelScheduled();
    validateInBackground();
  };

  return {
    validate,
    /** Judge now; a scheduled re-judgement is superseded. */
    validateNow,
    /** Invalidate at the edit itself, before waiting for a pause to check again. */
    revalidateSoon: (): void => {
      if (!invalidate()) return;
      cancelRevalidate = ctx.clock.after(REVALIDATE_DELAY_MS, () => {
        cancelRevalidate = null;
        validateInBackground();
      });
    },
    /** A change of trust or validation source replaces a running check, a previous verdict or a failed first check. */
    connect(): void {
      ctx.listen(settings.api.onSettingsChanged, ({ changedKeys }) => {
        if (!changedKeys.includes('trust') && !changedKeys.includes('validationRevocation')) return;
        const state = ctx.state.get();
        if (
          state.verdicts === null &&
          !state.validationFailed &&
          !state.verdictsPending &&
          running === 0
        )
          return;
        if (invalidate()) validateInBackground();
      });
    },
  };
}
export type SignatureValidation = ReturnType<typeof createValidation>;
