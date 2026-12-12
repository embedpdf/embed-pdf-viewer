/**
 * The signature facts, mirrored from the engine: every signature field with
 * its signed state, the protection in force, and the parked two-phase
 * signing. They change only by loads and by confirmed document events,
 * whoever caused them, and this is the one place the fact events fire
 * (`onSigned`, `onProtectionChanged`). The judgement reacts here too: a
 * load re-judges at once when anything is signed; a changed snapshot, every
 * edit of the working copy and validation data added by anyone re-judge once
 * the edits pause.
 *
 * A signing moves the document to new bytes, and `document.versioned` has every mirror read
 * again. The fold here applies the sealed field's facts at once; the revisions, a document
 * timestamp's new field and the locks on the form's fields come with that read. A call that
 * signs waits for it (`whenVersionRead()`), including a read that ends in error.
 */
import { isPluginError, PluginError, type Mirror } from '@embedpdf/core';
import type {
  DocumentEvent,
  DocumentHandle,
  DocumentProtection,
  SignatureCompleteInput,
  SignatureCompleteResult,
} from '@embedpdf/engine-core/runtime';

import {
  completeResultOf,
  emptySignatureRecord,
  foldSignatureEvent,
  hasSignedField,
  type SignatureRecord,
} from '../model';
import type { SignatureContext, SignatureServices } from '../services';
import type { SignatureValidation } from './validation';

/** Edits of the working copy: what a save would write changed, so a verdict may have too. */
const WORKING_COPY_EDITS: ReadonlySet<DocumentEvent['type']> = new Set([
  'annotations.created',
  'annotations.updated',
  'annotations.deleted',
  'annotations.reordered',
  'forms.valueSet',
  'forms.updated',
]);

/** Changes to what the file holds about its signatures: a verdict's `longTerm` may have changed. */
const VALIDATION_DATA_ADDED: DocumentEvent['type'] = 'signatures.validationInfoAdded';

const sameProtection = (
  left: DocumentProtection | null,
  right: DocumentProtection | null,
): boolean => JSON.stringify(left) === JSON.stringify(right);

export function createSignaturesMirror(
  ctx: SignatureContext,
  { events, siblings, store }: Pick<SignatureServices, 'events' | 'siblings' | 'store'>,
  { validateNow, revalidateSoon }: Pick<SignatureValidation, 'validateNow' | 'revalidateSoon'>,
) {
  const { signed, protectionChanged } = events;
  const { form } = siblings;

  /** Parked signings the engine answered it does not know: no event will clear them. */
  const disowned = new Set<string>();

  // A listener can close the instance before the engine's answer gets through the
  // handle's lifetime guard. Only an in-flight local seal can use its event as proof.
  const completing = new Map<string, SignatureCompleteResult | null>();

  const forSigning = (signal?: AbortSignal): DocumentHandle => {
    const signatures = store.requireSignatures();
    return {
      signatures: {
        prepare: signatures.prepare.bind(signatures),
        cancel: signatures.cancel.bind(signatures),
        async complete(input: SignatureCompleteInput) {
          if (signal?.aborted) {
            throw new PluginError('operation-cancelled', 'signature', 'signing cancelled', {
              cause: signal.reason,
            });
          }
          const { signingId } = input;
          if (completing.has(signingId)) {
            throw new PluginError('conflict', 'signature', 'this signing is being completed');
          }
          completing.set(signingId, null);
          try {
            return await signatures.complete(input);
          } catch (error) {
            const confirmed = completing.get(signingId);
            if (confirmed && isPluginError(error, 'instance-closed')) return confirmed;
            throw error;
          } finally {
            completing.delete(signingId);
          }
        },
      },
    } as unknown as DocumentHandle;
  };

  const mirror: Mirror<SignatureRecord> = ctx.mirror<SignatureRecord>({
    name: 'signatures',
    initial: emptySignatureRecord,
    // The engine's snapshot says nothing about a parked signing: a load
    // keeps the one the events announced, unless the engine disowned it.
    load: async (doc) => {
      const snapshot = doc.signatures ? await doc.signatures.list() : null;
      const pending = mirror.get().pending;
      return {
        value: {
          snapshot,
          pending: pending && !disowned.has(pending.signingId) ? pending : null,
        },
      };
    },
    fold: foldSignatureEvent,
    onChanged: ({ cause, event, previous, next }) => {
      if (
        event?.type === 'signatures.completed' &&
        event.origin.kind === 'local' &&
        completing.has(event.signingId)
      ) {
        completing.set(event.signingId, completeResultOf(event));
      }
      const protection = next.snapshot?.protection ?? null;
      if (protection && !sameProtection(previous.snapshot?.protection ?? null, protection)) {
        protectionChanged.emit({ protection });
      }
      if (event?.type === 'signatures.completed') {
        signed.emit({
          field: event.signature.field,
          result: completeResultOf(event),
          origin: event.origin,
        });
      }
      if (!ctx.isOpen() || !hasSignedField(next.snapshot)) return;
      if (cause === 'load') validateNow();
      else if (previous.snapshot !== next.snapshot) revalidateSoon();
    },
  });

  return {
    mirror,
    forSigning,
    /**
     * The engine does not know this parked signing (its cancel answered
     * `unknown`), so no event will ever clear it: reload without it.
     */
    disown(signingId: string): Promise<void> {
      disowned.add(signingId);
      return mirror.refresh();
    },
    /**
     * Resolves once the signatures and the form's fields have read the version a signing made.
     * It starts no read: the engine published `document.versioned` before it answered the
     * signing, and both mirrors are reading by then. With nothing being read it resolves at
     * once. The signing is in the document, so this never rejects: the caller's cancel and the
     * document's close end the wait, as does a failed read.
     */
    whenVersionRead(signal: AbortSignal | undefined): Promise<void> {
      if (!ctx.isOpen()) return Promise.resolve();
      const read = Promise.all([mirror.settled(), form.whenSynced()]);
      return ctx.cancellable(signal, ctx.whileOpen(read)).then(
        () => undefined,
        () => undefined,
      );
    },
    connect(): void {
      ctx.listen(ctx.doc.events, (event) => {
        const judgedAgain =
          WORKING_COPY_EDITS.has(event.type) || event.type === VALIDATION_DATA_ADDED;
        if (judgedAgain && hasSignedField(mirror.get().snapshot)) revalidateSoon();
      });
    },
  };
}
export type SignaturesMirror = ReturnType<typeof createSignaturesMirror>;
