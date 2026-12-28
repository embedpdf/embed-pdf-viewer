/**
 * Aggregate step statuses. A step failure never skips its siblings; this only
 * folds what each step reported. Pure.
 */
import type { ActionDiagnostic, ActionStepResult, ActionTriggerResult } from '../contract';

/** `startUp`: what became of the document's start-up scripts, which have no step of their own. */
export const foldSteps = (
  steps: ActionStepResult[],
  diagnostics: ActionDiagnostic[],
  startUp: ActionTriggerResult['status'] | null = null,
): ActionTriggerResult => {
  const statuses = steps.map((step) => step.result.status);
  if (startUp) statuses.push(startUp);
  const status: ActionTriggerResult['status'] =
    statuses.length === 0
      ? 'inert'
      : statuses.every((stepStatus) => stepStatus === 'refused')
        ? 'refused'
        : statuses.every((stepStatus) => stepStatus === 'inert')
          ? 'inert'
          : statuses.every((stepStatus) => stepStatus === 'executed')
            ? 'executed'
            : 'partial';
  return { status, steps, diagnostics };
};
