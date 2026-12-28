/**
 * What a document does by itself as it opens: its opening actions, and its own scripts (the
 * catalog's name tree), which start with the first script that runs. That can be a script the user
 * started, so what the document's own scripts ask for never counts as the user's.
 */
import type { ActionUiContext } from '../contract';
import type { HostActionContext, StartedBy } from '../host-contract';

/** The context of everything a document does by itself as it opens. */
export const OPENING: HostActionContext = {
  origin: 'lifecycle',
  source: { kind: 'document' },
  event: { type: 'document', event: 'open' },
  view: 'opening',
};

/** The document's own scripts, when they start later: the reader is somewhere by then. */
const OPENING_LATE: HostActionContext = { ...OPENING, view: 'stays' };

/**
 * What the document's own scripts count for, by the script they start with. A page comes up as
 * the document opens; a click, a value, a pointer and a save come later.
 */
export const ownScriptsStartedBy = (first: StartedBy): HostActionContext =>
  first.view === 'opening' || first.event?.type === 'page' ? OPENING : OPENING_LATE;

/** Whether the user started the script that asks: not the document's own, not a page or a hover. */
export const askedByUser = ({ origin, phase }: ActionUiContext): boolean =>
  origin === 'user' && phase !== 'boot';
