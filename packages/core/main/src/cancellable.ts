import { PluginError, toPluginError } from './errors';

/**
 * Race a call against the caller's signal, the plugin instance's lifetime, or
 * both. `ctx.cancellable` gives the caller's signal, `ctx.whileOpen` the
 * lifetime. When the caller's signal fires, the call is aborted, so the worker
 * or the server stops working on it (an `AbortablePromise`, and a call made
 * through the guarded `ctx.doc`, carry `abort()`), and the returned promise
 * rejects `operation-cancelled` at once instead of waiting for the engine to
 * notice. When the lifetime ends, the same happens with `instance-closed`, as
 * the guarded handle does for engine calls (guarded-handle.ts). A signal that
 * fires after the call settled changes nothing.
 *
 * The returned promise carries `abort()` too, which stops it the way a cancel
 * does. So one race nested in another, `ctx.cancellable(signal,
 * ctx.whileOpen(task))`, passes a cancel through: the inner race lets go of
 * the lifetime then, instead of listening to it until the task settles, and
 * the task is aborted if it can be.
 */
export function cancellable<T>(
  capability: string,
  signal: AbortSignal | undefined,
  task: Promise<T>,
  lifetime?: AbortSignal,
): Promise<T> {
  if (!signal && !lifetime) return task;
  const abortable = task as Promise<T> & { abort?: (reason?: unknown) => void };
  let abort!: (reason?: unknown) => void;
  const raced = new Promise<T>((resolve, reject) => {
    // Once it stopped or its task settled, the race is over: a second stop, such as the
    // caller's cancel right after the close in one turn, would abort the task twice.
    let over = false;
    const detach = () => {
      over = true;
      signal?.removeEventListener('abort', onCancel);
      lifetime?.removeEventListener('abort', onClose);
    };
    const stop = (reason: unknown, error: PluginError) => {
      if (over) return;
      detach();
      abortable.abort?.(reason);
      reject(error);
    };
    const onCancel = () =>
      stop(
        signal?.reason,
        new PluginError('operation-cancelled', capability, 'operation cancelled', {
          cause: signal?.reason,
        }),
      );
    const onClose = () =>
      stop(
        lifetime?.reason,
        new PluginError('instance-closed', capability, 'the instance closed during the call', {
          cause: lifetime?.reason,
        }),
      );
    abort = (reason) =>
      stop(
        reason,
        new PluginError('operation-cancelled', capability, 'operation cancelled', {
          cause: reason,
        }),
      );
    // Listened to even after a stop: settling a settled promise changes
    // nothing, and the call's late rejection is then never left unhandled.
    task.then(
      (value) => {
        detach();
        resolve(value);
      },
      (error) => {
        detach();
        reject(toPluginError(capability, error));
      },
    );
    if (lifetime?.aborted) onClose();
    else if (signal?.aborted) onCancel();
    else {
      signal?.addEventListener('abort', onCancel, { once: true });
      lifetime?.addEventListener('abort', onClose, { once: true });
    }
  });
  return Object.assign(raced, { abort });
}
