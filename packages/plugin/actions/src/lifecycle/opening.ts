/**
 * What a document does by itself as it opens: its opening actions, and its own scripts (the
 * catalog's name tree). Those start with its opening actions, or with the first script that runs
 * before them. That can be a script the user started, so what the document's own scripts ask for
 * never counts as the user's.
 */
import type { ActionOrigin, ActionUiContext } from '../contract';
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

/** The origin the rules read for what a script asks: the document's own scripts never count as the user's. */
export const originOfRequest = ({ origin, phase }: ActionUiContext): ActionOrigin =>
  phase === 'boot' ? 'lifecycle' : origin;
