/**
 * The text someone is typing in a field, before it's written. A text field commits on blur or
 * Enter, when its scripts run (as in Acrobat), so what is typed waits here, one draft per field.
 * A download writes the drafts first (`ctx.onSettle`), the way Acrobat commits the field being
 * edited before it saves, and so does a signing before the engine prepares it
 * (`commitDraftTexts`): what is checked and signed is what the person sees.
 *
 * Two ways to write a draft, which differ in whether the edit is over:
 *   - `commitDraftText(field)`: the cursor left the box, or Enter. The draft is taken, whatever
 *     the form says to it;
 *   - `commitDraftTexts()`: someone needs the form as it shows, and the cursor may still be in a
 *     box. A draft the form's own rules refuse stays a draft: it is still what the box shows, so
 *     the next call writes it again, and is told the same until the person types something
 *     else, leaves the box or gives the edit up (`discardDraftText`).
 *
 * A write on its way is part of what `commitDraftTexts()` answers, also one a box that was left
 * a moment ago started: a press on a button takes the cursor out of the box first, and the text
 * the form then refuses is text the person typed, and meant.
 */
import type { FormFieldRef } from '@embedpdf/engine-core/runtime';

import type { FormSetValueResult } from '../contract';
import type { FormContext, FormServices } from '../services';

/** The text typed in one field and not written yet. */
interface Draft {
  readonly field: FormFieldRef;
  readonly text: string;
}

/** A draft's write on its way. */
interface Writing {
  readonly draft: Draft;
  readonly result: Promise<FormSetValueResult>;
}

export function createTyping(
  ctx: Pick<FormContext, 'onSettle'>,
  { keyOf }: Pick<FormServices, 'keyOf'>,
  setText: (field: FormFieldRef, text: string) => Promise<FormSetValueResult>,
) {
  /** The text typed in each field and not written yet, by field key. */
  const drafts = new Map<string, Draft>();
  /** The last write of each field's typed text that hasn't ended yet, by field key. */
  const writing = new Map<string, Writing>();

  /** Write a draft once: whoever asks while its write is on its way gets that write. */
  const write = (key: string, draft: Draft): Promise<FormSetValueResult> => {
    const onItsWay = writing.get(key);
    if (onItsWay?.draft === draft) return onItsWay.result;
    const started: Writing = { draft, result: setText(draft.field, draft.text) };
    writing.set(key, started);
    const ended = () => {
      if (writing.get(key) === started) writing.delete(key);
    };
    started.result.then(ended, ended);
    return started.result;
  };

  /** Write the field's draft, if it has one; `null` when there is nothing to write. */
  const commitDraftText = async (field: FormFieldRef): Promise<FormSetValueResult | null> => {
    const key = keyOf(field);
    const draft = drafts.get(key);
    if (!draft) return null;
    // The edit is over: the text is no longer being typed, whatever the form says to it.
    drafts.delete(key);
    return write(key, draft);
  };

  /**
   * Write a draft whose box may still hold the cursor. It stays a draft while its write is on
   * its way, and after it when the form's own rules refuse it.
   */
  const writeTyped = async (key: string, draft: Draft): Promise<FormSetValueResult> => {
    let refused = false;
    try {
      const result = await write(key, draft);
      refused = result.status === 'rejected';
      return result;
    } finally {
      // Text typed since is another draft, and one given up meanwhile is gone already.
      if (!refused && drafts.get(key) === draft) drafts.delete(key);
    }
  };

  /** Write every field's draft, with the writes a box that was just left started. */
  const commitDraftTexts = async (): Promise<FormSetValueResult[]> => {
    const typed = [...drafts].map(([key, draft]) => writeTyped(key, draft));
    const left = [...writing]
      .filter(([key, { draft }]) => drafts.get(key) !== draft)
      .map(([, { result }]) => result);
    return Promise.all([...typed, ...left]);
  };

  ctx.onSettle(async () => {
    await commitDraftTexts();
  });

  return {
    api: {
      draftText: (field: FormFieldRef, text: string): void => {
        drafts.set(keyOf(field), { field, text });
      },
      commitDraftText,
      commitDraftTexts,
      discardDraftText: (field: FormFieldRef): void => {
        drafts.delete(keyOf(field));
      },
    },
  };
}
