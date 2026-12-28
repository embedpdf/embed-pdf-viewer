/**
 * The surface door: the one place a script's result reaches the user and the
 * diagnostics. Each request follows the rule of its kind (`policy`), as an
 * action of the document that asks the same does. The app's deprecated UI
 * adapter gets every request and decides for itself. Print and submitForm
 * effects from the actions plane never reach this door (the JavaScript
 * executor extracts them and routes them through `firePrintThroughAdapter`
 * and `performSubmit` after the transaction, since the /WP and /DP wrap and
 * the post-commit dataset must run outside the host transaction). Such effects
 * here come from the form pipeline's K/V/C/F path; a print goes to the
 * kernel's print when the host gave a printer.
 */
import type { ActionDiagnostic } from '../contract';
import type {
  ActionsHostCapability,
  ScriptCommitSurface,
  ScriptRealmKind,
  ScriptSurfaceResult,
  StartedBy,
} from '../host-contract';
import { ownScriptsStartedBy } from '../lifecycle/opening';
import type { ActionsServices } from '../services';
import { intentOfSubmitEffect } from '../submit/intent';
import type { ActionsSubmit } from '../submit/perform';

export function createScriptSurface(
  services: Pick<
    ActionsServices,
    'events' | 'policy' | 'ports' | 'ui' | 'authority' | 'documentPrint' | 'printLatch'
  >,
  { performSubmit }: ActionsSubmit,
) {
  const { reportDiagnostic, scriptDiagnosticReported, scriptFailed } = services.events;
  const ports = services.ports.slots;
  const { policy, ui } = services;
  const { allowsPrint } = services.authority;
  const { documentPrint } = services;
  const printLatch = services.printLatch;

  /** `report` takes the diagnostics, for a script whose run has a result that lists them. */
  const surfaceScriptResult = (
    result: ScriptSurfaceResult,
    report?: (diagnostic: ActionDiagnostic) => void,
  ): void => {
    const { origin, event, view } = result;
    const uiContext = { origin, phase: result.phase };
    const source = result.source ?? null;
    /** What the requests count for: the document's own scripts never count for the first one. */
    const startedBy: StartedBy =
      result.phase === 'boot'
        ? ownScriptsStartedBy(result)
        : { origin, source: result.source, event, view };
    const diagnose =
      report ??
      ((diagnostic: ActionDiagnostic): void =>
        reportDiagnostic(diagnostic, { action: 'javascript', source }));
    const nobody = (effect: 'alert' | 'goToPage' | 'print'): void =>
      diagnose({ code: 'no-adapter', message: `script ${effect}: nobody takes it` });
    for (const effect of result.uiEffects) {
      // A detached realm has no document surface: the document it scripted
      // is not displayed, and this door's print, goto and submit act on this
      // document. Only alerts have a valid target (the user); everything
      // else is suppressed observably, never routed to the wrong document.
      if (result.realm === 'detached' && effect.type !== 'alert') {
        scriptDiagnosticReported.emit({
          code: 'ui-effect-suppressed',
          message: `script ${effect.type} request from a detached realm suppressed: no document surface`,
        });
        continue;
      }
      if (effect.type === 'submitForm') {
        // A form-pipeline scripted submit: the same door, not awaited (the
        // form queue must not wait on submit sinks). Policy, sinks and
        // diagnostics all live inside performSubmit.
        void performSubmit(
          intentOfSubmitEffect(effect),
          {
            origin: startedBy.origin,
            source: startedBy.source ?? { kind: 'api' },
            event: startedBy.event ?? { type: 'activate' },
          },
          diagnose,
        );
        continue;
      }
      // Permission, not preference: a print request without doc.print
      // authority reaches no adapter; not overridable, and observable.
      if (effect.type === 'print' && !allowsPrint()) {
        scriptDiagnosticReported.emit({
          code: 'ui-effect-suppressed',
          message: 'script print request withheld: doc.print is not allowed',
        });
        continue;
      }
      // The print latch: a /WP or /DP script (or anything running while a
      // print wrapper is active) printing again is suppressed, so there is
      // one dialog per outer request.
      if (effect.type === 'print' && printLatch.active) {
        scriptDiagnosticReported.emit({
          code: 'ui-effect-suppressed',
          message: 'script print request during a document print event — suppressed (reentrant)',
        });
        continue;
      }
      // The kernel's print runs /WP and /DP around it.
      if (effect.type === 'print' && documentPrint.available()) {
        if (!policy.permits('print', startedBy.origin, diagnose)) continue;
        documentPrint.start().catch((error: unknown) =>
          diagnose({
            code: 'trigger-failed',
            message: `print: ${error instanceof Error ? error.message : String(error)}`,
          }),
        );
        continue;
      }
      // The cursor into a field is the form plugin's, not the app's UI. A field that isn't in
      // view takes the view with it, which is going to a page.
      if (effect.type === 'focusField') {
        let stoppedByRule = false;
        const mayMoveView = (): boolean => {
          const may = policy.permits('goto', startedBy.origin, diagnose);
          stoppedByRule = !may;
          return may;
        };
        const moved = ports.formFocus?.(effect.field, startedBy, { mayMoveView }) ?? false;
        if (!moved && !stoppedByRule) {
          scriptDiagnosticReported.emit({
            code: 'ui-effect-suppressed',
            message: `script setFocus on "${effect.field}" withheld: no such field to fill in on screen, or the view must stay where it is`,
          });
        }
        continue;
      }
      if (effect.type === 'print') {
        const adapter = ui.adapterWith('print');
        if (adapter) adapter.print?.(uiContext);
        else nobody('print');
        continue;
      }
      const [rule, handler] =
        effect.type === 'alert' ? (['alert', 'alert'] as const) : (['goto', 'goToPage'] as const);
      if (!ui.adapterWith(handler) && !policy.permits(rule, startedBy.origin, diagnose)) continue;
      const outcome =
        effect.type === 'alert'
          ? ui.alert(effect, uiContext)
          : ui.goToPage(effect.pageIndex, uiContext, startedBy);
      if (outcome.status === 'nobody') nobody(effect.type);
      else if (outcome.status === 'withheld') {
        scriptDiagnosticReported.emit({
          code: 'ui-effect-suppressed',
          message: `script ${effect.type} withheld: ${outcome.reason}`,
        });
      }
    }
    for (const diagnostic of result.diagnostics) scriptDiagnosticReported.emit(diagnostic);
    if (result.error) scriptFailed.emit({ error: result.error, source });
  };

  /** A K/V/C/F commit surfaces as up to two results: the boot phase (only
   *  when it produced effects) and the user phase (always — it carries the
   *  diagnostics and the error). */
  const surfaceScriptCommit = (
    commit: ScriptCommitSurface,
    startedBy: StartedBy & { readonly realm: ScriptRealmKind },
  ): void => {
    const phases: Array<'boot' | 'user'> = ['boot', 'user'];
    for (const phase of phases) {
      const uiEffects = commit.uiEffects.filter((effect) => effect.phase === phase);
      if (uiEffects.length === 0 && phase === 'boot') continue;
      surfaceScriptResult({
        uiEffects,
        diagnostics: phase === 'user' ? commit.diagnostics : [],
        ...(phase === 'user' && commit.error ? { error: commit.error } : {}),
        ...startedBy,
        phase,
      });
    }
  };

  return {
    surfaceScriptResult,
    api: { surfaceScriptResult, surfaceScriptCommit } satisfies Partial<ActionsHostCapability>,
  };
}
export type ActionsScriptSurface = ReturnType<typeof createScriptSurface>;
