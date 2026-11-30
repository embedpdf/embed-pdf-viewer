/**
 * A write that stops when its caller cancelled it: checked before the write stages anything, so
 * a call cancelled by then leaves the document as it was.
 */
import { PluginError, type OperationOptions } from '@embedpdf/core';

/** Reject `operation-cancelled` when the call's signal has fired. */
export function throwIfCancelled(options?: OperationOptions): void {
  if (options?.signal?.aborted) {
    throw new PluginError('operation-cancelled', 'form', 'operation cancelled', {
      cause: options.signal.reason,
    });
  }
}
