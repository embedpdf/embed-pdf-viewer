/**
 * What repeating a form field creates and leaves out, decided before its
 * first write: as {@link planFormRepeats} works it out, each new field
 * checked against the create schema as a copy's are. Built with zod, so it
 * runs where the engine does, from `@embedpdf/engine-core/validation`.
 */
import { planFormRepeats, type FormRepeatPlan } from './formRepeat';
import { checkedFieldDraft } from './planFormImport';

/**
 * What repeating a field of `form` (in page space) makes, and what it leaves
 * out. Nothing here touches a document, so a repeat refuses before its first
 * write: as {@link planFormRepeats} refuses, and with `InvalidArg` when the
 * field's data isn't valid for its kind.
 */
export function planFormRepeat(input: Parameters<typeof planFormRepeats>[0]): FormRepeatPlan {
  const plan = planFormRepeats(input);
  for (const create of plan.creates) checkedFieldDraft(create.draft, 'repeat: the field', {});
  return plan;
}
