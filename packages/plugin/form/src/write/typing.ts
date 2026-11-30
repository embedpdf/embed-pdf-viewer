/**
 * The text someone is typing in a field, before it's written. A text field commits on blur or
 * Enter, when its scripts run (as in Acrobat), so what is typed waits here, one draft per field.
 * A download writes the drafts first (`ctx.onSettle`), the way Acrobat commits the field being
 * edited before it saves, and so does a signing before the engine prepares it
 * (`commitDraftTexts`): what is checked and signed is what the person sees.
 *
 * A draft is the text a box holds that its field doesn't. It leaves in one of these ways, and
 * in no other: the form takes it; the person types something else (`draftText`) or gives the
 * edit up (`discardDraftText`); or, for a box that was left, its field takes another value. So
 * what happened to an edit is kept by this rule, never by when someone asks: a write is over a
 * millisecond after the box is left, long before a press on a button arrives as a click.
 *
 * What the form says to a draft decides the rest:
 *   - taken: the draft is gone, the field holds the text;
 *   - refused by the form's own rules: the draft stays. A download asks the form about a
 *     draft once and leaves a refused one in its box. A signing is told of it each time, so
 *     nothing is signed over an edit its person never saw refused;
 *   - the write fails (the engine refuses it, the connection drops): with the cursor still
 *     in the box the draft stays, to be written again; a box that was left puts its field's
 *     value back, so its draft is gone.
 *
 * Refused text is written again only where the box still shows it. `commitDraftTexts()` asks
 * the form again about text whose box may still hold the cursor: a rule may take it by then.
 * It never writes the text of a box that was left again: by then the page shows what the field
 * kept, and writing the text would put a value into the document that nobody is looking at.
 * That text only stops a signing, until its person goes back to the box. Leaving a box
 * (`commitDraftText`) always asks the form: it is the person's own act.
 */
import type { FormField, FormFieldRef } from '@embedpdf/engine-core/runtime';

import type { FormSetValueResult } from '../contract';
import { fieldByRef } from '../model';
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

/** What a field shows as its text, to tell whether it took another value. */
const textOf = (field: FormField): unknown => ('value' in field ? field.value : null);

export function createTyping(
  ctx: Pick<FormContext, 'onSettle'>,
  { keyOf, fields }: Pick<FormServices, 'keyOf' | 'fields'>,
  setText: (field: FormFieldRef, text: string) => Promise<FormSetValueResult>,
) {
  /** The text typed in each field and not written yet, by field key. */
  const drafts = new Map<string, Draft>();
  /** The last write of each field's typed text that hasn't ended yet, by field key. */
  const writing = new Map<string, Writing>();
  /**
   * The drafts whose box was left, each with the text its field showed right before the box's
   * write: nothing writes them again but the box being left once more. A refused write's own
   * result can't say what the field held: a change sent ahead of its check reaches the engine
   * and is taken back, and the result may be read in between.
   */
  const left = new WeakMap<Draft, unknown>();
  /** How the form's own rules last refused a draft. */
  const refusals = new WeakMap<Draft, FormSetValueResult>();

  const onItsWay = (key: string, draft: Draft): boolean => writing.get(key)?.draft === draft;

  /** Take a draft out, unless text typed since replaced it or the edit was given up meanwhile. */
  const forget = (key: string, draft: Draft): void => {
    if (drafts.get(key) === draft) drafts.delete(key);
  };

  /**
   * Whether the refused text of a box that was left is still its field's business: the field
   * holds what it held when the form refused the text. Once it holds something else (a date
   * picked, a value imported, an undo), the box shows that, and the text is nobody's any more.
   */
  const outdated = (draft: Draft): boolean => {
    if (!refusals.has(draft) || !left.has(draft)) return false;
    const now = fieldByRef(fields.view(), draft.field);
    return !now || textOf(now) !== left.get(draft);
  };

  /** The drafts there are, without the ones whose field took another value. */
  const live = (): [string, Draft][] => {
    for (const [key, draft] of drafts) if (outdated(draft)) drafts.delete(key);
    return [...drafts];
  };

  /** Write a draft once: whoever asks while its write is on its way gets that write. */
  const write = (key: string, draft: Draft): Promise<FormSetValueResult> => {
    const running = writing.get(key);
    if (running?.draft === draft) return running.result;
    const started: Writing = { draft, result: setText(draft.field, draft.text) };
    writing.set(key, started);
    const ended = () => {
      if (writing.get(key) === started) writing.delete(key);
    };
    started.result.then(ended, ended);
    return started.result;
  };

  /** Write a draft, and keep or take it by how the write ends. */
  const ask = async (key: string, draft: Draft): Promise<FormSetValueResult> => {
    try {
      const result = await write(key, draft);
      if (result.status === 'rejected') refusals.set(draft, result);
      else forget(key, draft);
      return result;
    } catch (error) {
      // A box that was left puts its field's value back when the write fails: the edit is
      // over. One the cursor may still be in shows the text, which is written again.
      if (left.has(draft)) forget(key, draft);
      throw error;
    }
  };

  /** Write the field's draft, if it has one; `null` when there is nothing to write. */
  const commitDraftText = async (field: FormFieldRef): Promise<FormSetValueResult | null> => {
    const key = keyOf(field);
    const draft = drafts.get(key);
    if (!draft) return null;
    if (outdated(draft)) {
      drafts.delete(key);
      return null;
    }
    // Read before the write, which shows the typed text at once.
    const shown = fieldByRef(fields.view(), field);
    left.set(draft, shown ? textOf(shown) : null);
    return ask(key, draft);
  };

  /**
   * What a signing asks before the engine prepares it: every draft written, and every refusal
   * told. The refused text of a box that was left is told as it was, and not written.
   */
  const commitDraftTexts = async (): Promise<FormSetValueResult[]> =>
    Promise.all(
      live().map(([key, draft]) => {
        const refusal = refusals.get(draft);
        if (refusal && left.has(draft) && !onItsWay(key, draft)) {
          const field = fieldByRef(fields.view(), draft.field) ?? refusal.field;
          return Promise.resolve<FormSetValueResult>({ field, status: 'rejected' });
        }
        return ask(key, draft);
      }),
    );

  // A download asks the form about typed text once: text it refused stays in its box, and the
  // file holds what the field kept. It waits for a write that is on its way.
  ctx.onSettle(async () => {
    await Promise.all(
      live()
        .filter(([key, draft]) => !refusals.has(draft) || onItsWay(key, draft))
        .map(([key, draft]) => ask(key, draft)),
    );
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
