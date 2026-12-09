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
 * signs waits for it (`whenVersionRead()`), so what it resolves to is what the reads show.
 */
import type { Mirror } from '@embedpdf/core';
import type { DocumentEvent, DocumentProtection } from '@embedpdf/engine-core/runtime';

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
  { events, siblings }: Pick<SignatureServices, 'events' | 'siblings'>,
  { validateNow, revalidateSoon }: Pick<SignatureValidation, 'validateNow' | 'revalidateSoon'>,
) {
  const { signed, protectionChanged } = events;
  const { form } = siblings;

  /** Parked signings the engine answered it does not know: no event will clear them. */
  const disowned = new Set<string>();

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
      if (!hasSignedField(next.snapshot)) return;
      if (cause === 'load') validateNow();
      else if (previous.snapshot !== next.snapshot) revalidateSoon();
    },
  });

  return {
    mirror,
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
     * document's close end the wait, and nothing else does.
     */
    whenVersionRead(signal: AbortSignal | undefined): Promise<void> {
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
