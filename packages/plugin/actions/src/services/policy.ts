/**
 * The policy matrix (kind × origin → decision): the fixed `never` and
 * unsupported sets, the decision for an action node, and the one for
 * something a script or the document's opening asks for. The setting itself
 * (its defaults and its merge) is the plugin's settings.
 */
import type { PdfActionNode, PdfActionType } from '@embedpdf/engine-core/runtime';

import type {
  ActionDiagnostic,
  ActionOrigin,
  ActionPolicy,
  ActionPolicyDecision,
  ActionPolicyRow,
} from '../contract';
import type { ActionsContext } from './context';

/** Never executable, not configurable — diagnostics only. */
const NEVER_TYPES: ReadonlySet<PdfActionType> = new Set([
  'launch',
  'goto-remote',
  'goto-embedded',
  'sound',
  'movie',
  'import-data',
]);

/** Recognized types with no interpreter: reported, never executed. */
const UNSUPPORTED_TYPES: ReadonlySet<PdfActionType> = new Set([
  'rendition',
  'thread',
  'set-ocg-state',
  'transition',
  'goto-3d-view',
  'unknown',
]);

/** Document-lifetime node types: engine mutations, committed in walk order. */
export const DOCUMENT_TYPES: ReadonlySet<PdfActionType> = new Set(['reset-form', 'javascript']);

export const isPrintVerb = (node: PdfActionNode): boolean =>
  node.type === 'named' && node.name === 'Print';

export function createPolicy(ctx: ActionsContext) {
  const settings = ctx.settings();
  /** The live policy: read at decision time, never captured. */
  const current = (): ActionPolicy => settings.get().policy;

  /** Whether a decision lets it happen. */
  const lets = (decision: ActionPolicyDecision): boolean =>
    decision === 'allow' || decision === 'adapter';

  /** The decision for one node and origin; `'never'` and `'unsupported'` are fixed, not configurable. */
  const decisionFor = (
    node: PdfActionNode,
    origin: ActionOrigin,
  ): ActionPolicyDecision | 'never' | 'unsupported' => {
    if (NEVER_TYPES.has(node.type)) return 'never';
    if (UNSUPPORTED_TYPES.has(node.type)) return 'unsupported';
    const policy = current();
    if (isPrintVerb(node)) return policy.print[origin];
    const row = policy[node.type as keyof ActionPolicy] as ActionPolicyRow | undefined;
    return row ? row[origin] : 'unsupported';
  };

  /** Whether the rules let this kind of thing happen for this origin. */
  const allows = (kind: keyof ActionPolicy, origin: ActionOrigin): boolean =>
    lets(current()[kind][origin]);

  /**
   * {@link allows} for something that is about to happen: a `'report'` rule says that it doesn't,
   * a `'block'` rule stops it quietly.
   */
  const permits = (
    kind: keyof ActionPolicy,
    origin: ActionOrigin,
    diagnose: (diagnostic: ActionDiagnostic) => void,
  ): boolean => {
    const decision = current()[kind][origin];
    if (decision === 'report') {
      diagnose({ code: 'blocked', message: `${kind}: policy 'report' for origin '${origin}'` });
    }
    return lets(decision);
  };

  /**
   * Whether the document's start-up scripts may do anything: its opening actions run, and the
   * rules let a script of the document run by itself.
   */
  const startsScripts = (): boolean => {
    const { triggers, openSequence } = settings.get();
    return triggers.document && openSequence !== 'off' && allows('javascript', 'lifecycle');
  };

  return { decisionFor, lets, allows, permits, startsScripts };
}
export type ActionsPolicy = ReturnType<typeof createPolicy>;
