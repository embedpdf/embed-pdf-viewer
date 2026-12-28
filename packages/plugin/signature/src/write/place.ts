/**
 * The destination rule and the sign-here flow: a mark over a field is
 * signed, drawn (in `visual` and in `finish` mode), or handed to the chrome
 * by mode; a free placement is a stamp (one placement law, the stamp plugin's).
 */
import { PluginError, type OperationOptions } from '@embedpdf/core';
import type { FormFieldRef } from '@embedpdf/engine-core/runtime';
import type { StampPlacement } from '@embedpdf/plugin-annotation/contract';

import type {
  Mark,
  PlaceMarkResult,
  SignatureCapability,
  SignFieldInput,
  SignFieldResult,
} from '../contract';
import { hasSignedField, sameFieldRef, setTarget } from '../model';
import type { SignatureReads } from '../read/signatures';
import type { SignatureContext, SignatureServices } from '../services';
import { verb } from '../services/errors';

export function createTarget(
  ctx: SignatureContext,
  { events, siblings }: Pick<SignatureServices, 'events' | 'siblings'>,
  { findSignature }: Pick<SignatureReads, 'findSignature'>,
) {
  const { inspectionRequested } = events;
  const { form, stage } = siblings;
  /** One field, whether a ref names it by object number or by name. */
  const sameField = (left: FormFieldRef, right: FormFieldRef): boolean => {
    if (sameFieldRef(left, right)) return true;
    const signature = findSignature(left);
    return signature !== null && signature.index === findSignature(right)?.index;
  };
  /** A field that was just signed or filled is no longer the target. */
  const clearIfTarget = (field: FormFieldRef): void => {
    const current = ctx.state.get().target;
    if (current && sameField(current, field)) ctx.state.update(setTarget, null);
  };
  const reveal: SignatureCapability['reveal'] = (field) => {
    const widget = findSignature(field)?.widget;
    const row = widget && form.getWidget(widget);
    // A box of no size shows nowhere.
    if (!row || row.rect.width <= 0 || row.rect.height <= 0) return;
    // A third down the view, as a comment lands, which leaves room for what opens under it.
    stage()?.reveal(row.page, {
      rect: row.rect,
      align: { x: 'center', y: 0.35 },
      behavior: 'smooth',
    });
  };
  return {
    clearIfTarget,
    api: {
      setTarget: (field) => ctx.state.update(setTarget, field),
      requestInspection: (field) => inspectionRequested.emit({ field }),
      reveal,
    } satisfies Partial<SignatureCapability>,
  };
}
export type SignatureTarget = ReturnType<typeof createTarget>;

export function createPlacement(
  ctx: SignatureContext,
  {
    events,
    store,
    authority,
    siblings,
  }: Pick<SignatureServices, 'events' | 'store' | 'authority' | 'siblings'>,
  { snapshot }: Pick<SignatureReads, 'snapshot'>,
  { sign }: { sign(input: SignFieldInput, options?: OperationOptions): Promise<SignFieldResult> },
  {
    fillField,
    fillImageField,
  }: {
    fillField(field: FormFieldRef, mark: Mark, options?: OperationOptions): Promise<void>;
    fillImageField(field: FormFieldRef, mark: Mark, options?: OperationOptions): Promise<void>;
  },
) {
  const { signRequested } = events;
  const { documentId } = store;
  const { mode } = authority;
  const { stamp, annotation, form } = siblings;
  const settings = ctx.settings();

  const placeMark = async (
    mark: Mark,
    target: { field: FormFieldRef } | StampPlacement,
    options?: OperationOptions,
  ): Promise<PlaceMarkResult> => {
    if (!('field' in target)) {
      // Free placement: a stamp, as in Preview; one placement law, the stamp plugin's.
      if ('assetId' in mark) {
        const library = stamp();
        if (!library) {
          throw new PluginError('unsupported', 'signature', 'no stamp plugin to place an asset');
        }
        const placed = await library.placeAsset(mark.assetId, target, {
          documentId: documentId(),
          signal: options?.signal,
        });
        return { status: 'placed', annotation: placed.annotation.ref };
      }
      const annotations = annotation();
      if (!annotations) {
        throw new PluginError('unsupported', 'signature', 'no annotation plugin to place a mark');
      }
      const placed = await annotations.stamps.place({ source: mark.source }, target, options);
      return { status: 'placed', annotation: placed.annotation.ref };
    }
    // An image field (a push button that takes an image, `takesImage`) is no signature: whatever
    // the mode, the mark goes in as its picture. It never signs or asks. No other push button
    // takes a mark: one that only shows a picture is a button.
    const field = form.get(target.field);
    if (field?.kind === 'pushbutton') {
      if (!field.takesImage) {
        throw new PluginError(
          'invalid-input',
          'signature',
          `'${field.name}' is a push button that takes no image, so no mark goes into it`,
        );
      }
      await fillImageField(target.field, mark, options);
      return { status: 'filled', field: target.field };
    }
    switch (mode()) {
      case 'sign':
        // The first signature is the one that can certify: when the settings
        // allow a certification, let the chrome offer the choice (its sign
        // dialog) instead of sealing a plain approval on the spot.
        if (settings.get().allowCertify && !hasSignedField(snapshot())) {
          signRequested.emit({ field: target.field, mark });
          return { status: 'requested', field: target.field };
        }
        return {
          status: 'signed',
          field: target.field,
          result: await sign({ field: target.field, mark }, options),
        };
      case 'visual':
      // Drawn in and not sealed, as in `visual`: `finish()` seals later, with the mark in it.
      case 'finish':
        await fillField(target.field, mark, options);
        return { status: 'filled', field: target.field };
      case 'ask':
        signRequested.emit({ field: target.field, mark });
        return { status: 'requested', field: target.field };
    }
  };

  return { api: { placeMark: verb(placeMark) } satisfies Partial<SignatureCapability> };
}
