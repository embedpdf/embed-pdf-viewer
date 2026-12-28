/**
 * The dispatch core as the lifecycle areas see it. The open sequence and the
 * document events run trees and scripts, and page-lifecycle emission
 * dispatches page triggers — while dispatch and the scripts themselves
 * resolve through those areas. The cycle is inherent (a document-open trigger
 * runs the open sequence, which runs trees), so it is bound late and
 * explicitly: the controller hands each area this port, backed by the
 * dispatcher and the scripts it assembles last.
 */
import type { PdfActionTree } from '@embedpdf/engine-core/runtime';

import type {
  ActionDiagnostic,
  ActionDispatchResult,
  ActionTrigger,
  ActionTriggerResult,
} from '../contract';
import type { HostActionContext } from '../host-contract';

export interface DispatchCore {
  dispatch(trigger: ActionTrigger): Promise<ActionTriggerResult>;
  runAndEmit(tree: PdfActionTree, actionContext: HostActionContext): Promise<ActionDispatchResult>;
  /**
   * Run the document's start-up scripts: `'executed'`, `'partial'` when one of them failed, or
   * `null` when there was nothing to run, because a script that ran already started them or
   * JavaScript is off.
   */
  startOwnScripts(
    diagnose: (diagnostic: ActionDiagnostic) => void,
  ): Promise<'executed' | 'partial' | null>;
}
