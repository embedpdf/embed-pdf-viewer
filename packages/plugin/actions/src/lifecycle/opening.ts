/**
 * What a document does by itself as it opens: its opening actions, and its own scripts (the
 * catalog's name tree), which start with the first script that runs. That can be a script the user
 * started, so what the document's own scripts ask for never counts as the user's.
 */
import type { ActionContext, ActionUiContext } from '../contract';

/** The context of everything a document does by itself as it opens. */
export const OPENING: ActionContext = {
  origin: 'lifecycle',
  source: { kind: 'document' },
  event: { type: 'document', event: 'open' },
};

/** Whether the user started the script that asks: not the document's own, not a page or a hover. */
export const askedByUser = ({ origin, phase }: ActionUiContext): boolean =>
  origin === 'user' && phase !== 'boot';
