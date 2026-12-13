/**
 * Visual fills: the mark becomes the widget's appearance, nothing is sealed; a clear takes it
 * out. Each is one change on the document's change queue (the op
 * `forms.setSignatureAppearance`), so it is one step of the history: an undo takes a placed
 * mark out again, or brings back the one a clear or another mark replaced.
 *
 * An image field (a push button that takes an image) takes the mark as its picture, through
 * the form plugin's `setButtonImage()`: filling in, with the right to fill it in, and one step
 * to undo. That write refuses any other push button.
 */
import {
  PluginError,
  snapshotInput,
  type ChangeLabel,
  type OperationOptions,
} from '@embedpdf/core';
import type { ChangeOp, FormFieldRef } from '@embedpdf/engine-core/runtime';

import type { Mark, SignatureCapability } from '../contract';
import type { SignatureReads } from '../read/signatures';
import type { SignatureContext, SignatureServices } from '../services';
import { verb } from '../services/errors';

export function createFills(
  ctx: SignatureContext,
  {
    events,
    store,
    marks,
    authority,
    siblings,
  }: Pick<SignatureServices, 'events' | 'store' | 'marks' | 'authority' | 'siblings'>,
  { findSignature }: Pick<SignatureReads, 'findSignature'>,
  target: { clearIfTarget(field: FormFieldRef): void },
) {
  const { filled, cleared } = events;
  const { withBusy } = store;
  const { markBytes } = marks;

  /** Draw `mark` into the field, or take the field's mark out (`null`). */
  const setAppearance = async (
    field: FormFieldRef,
    mark: Uint8Array | null,
    options?: OperationOptions,
  ): Promise<void> => {
    const forms = ctx.doc.forms;
    if (!forms.setSignatureAppearance) {
      throw new PluginError(
        'unsupported',
        'signature',
        'this engine cannot draw into a signature field',
      );
    }
    const signature = findSignature(field);
    if (signature?.signed) {
      throw new PluginError('conflict', 'signature', `'${signature.fieldName}' is signed`);
    }
    // A call cancelled while its mark was read stages nothing.
    if (options?.signal?.aborted) {
      throw new PluginError('operation-cancelled', 'signature', 'cancelled', {
        cause: options.signal.reason,
      });
    }
    const op: ChangeOp = { type: 'forms.setSignatureAppearance', field, appearance: mark };
    const label: ChangeLabel = { key: mark ? 'signature.fillField' : 'signature.clearField' };
    await ctx.cancellable(options?.signal, ctx.changes.stage({ label, ops: [op] }).result);
  };

  const fillField = async (
    field: FormFieldRef,
    mark: Mark,
    options?: OperationOptions,
  ): Promise<void> => {
    field = snapshotInput(field, 'signature', 'signature.fillField');
    authority.assertAllowedField('sign', field, 'signature.fillField');
    return withBusy(async () => {
      await setAppearance(field, await markBytes(mark), options);
      target.clearIfTarget(field);
      filled.emit({ field });
    });
  };

  /**
   * Put a mark into an image field as its picture: the form plugin's write, so the form's right
   * (`canFill`) gates it and the app's undo takes it back.
   */
  const fillImageField = async (
    field: FormFieldRef,
    mark: Mark,
    options?: OperationOptions,
  ): Promise<void> =>
    withBusy(async () => {
      await siblings.form.setButtonImage(field, { source: await markBytes(mark) }, options);
      target.clearIfTarget(field);
      filled.emit({ field });
    });

  const clearField = async (field: FormFieldRef, options?: OperationOptions): Promise<void> => {
    field = snapshotInput(field, 'signature', 'signature.clearField');
    authority.assertAllowedField('sign', field, 'signature.clearField');
    return withBusy(async () => {
      await setAppearance(field, null, options);
      cleared.emit({ field });
    });
  };

  return {
    fillField,
    fillImageField,
    api: {
      fillField: verb(fillField),
      clearField: verb(clearField),
    } satisfies Partial<SignatureCapability>,
  };
}
export type SignatureFills = ReturnType<typeof createFills>;
