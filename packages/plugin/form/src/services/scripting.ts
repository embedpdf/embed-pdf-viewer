/**
 * The keystroke, validate, calculate and format script pipeline. Scripts run
 * in the actions plugin's per-document realm: when that realm offers a
 * transaction port, JavaScript is on (the switch is
 * `actionsPlugin({ javascript })`). The `validation` setting decides, at each
 * write, whether the pipeline runs; a check of the values the form holds
 * (`validateValues()`) runs it whatever the setting says. This plugin owns
 * only the pipeline.
 */
import type { ActionOrigin } from '@embedpdf/plugin-actions/contract';
import type { ScriptCommitSurface } from '@embedpdf/plugin-actions/contract/host';

import { formHasScripts, type FieldIndex } from '../model';
import {
  createFormScriptingController,
  type FormScriptingController,
} from '../scripting/controller';
import type { FormContext } from './context';
import type { FormSiblings } from './siblings';

export function createScriptingSeam(ctx: FormContext, siblings: FormSiblings) {
  // The pipeline over the actions plugin's realm, made the first time one is there.
  let pipeline: FormScriptingController | null = null;
  const pipelineOf = (): FormScriptingController | null => {
    if (pipeline) return pipeline;
    const realm = siblings.actions()?.scriptRealm ?? null;
    if (!realm) return null;
    const made = createFormScriptingController({
      document: () => ctx.document(),
      transaction: realm.transaction.bind(realm),
      budget: realm.budget,
    });
    ctx.cleanup(() => made.destroy());
    pipeline = made;
    return made;
  };
  const settings = ctx.settings();
  const controller = (): FormScriptingController | null =>
    settings.get().validation === 'scripts' ? pipelineOf() : null;

  // A one-shot developer hint: a form with scripts and no realm fills without them.
  let warnedNoRealm = false;
  const scriptsFor = (form: FieldIndex): FormScriptingController | null => {
    if (!formHasScripts(form)) return null;
    if (!pipelineOf() && !warnedNoRealm && settings.get().validation === 'scripts') {
      warnedNoRealm = true;
      console.warn(
        "[form] this form has scripts, but they don't run: add the actions plugin with " +
          'JavaScript on (`actionsPlugin({ javascript: { enabled: true, sandboxFactory } })`), ' +
          "or set the form's `validation` to 'none' to fill it in without them.",
      );
    }
    return controller();
  };

  let warmed = false;
  return {
    /** The script pipeline when the document's scripts run, else `null`. */
    controller,
    /** The script pipeline for a write to this form: `null` too when no field has a script. */
    scriptsFor,
    /**
     * The script pipeline for a check of this form's values (`validateValues()`): there whenever
     * JavaScript is on and a field has a script. The `validation` setting says what a write
     * runs; a check is asked for by name, so the setting doesn't switch it off.
     */
    checker: (form: FieldIndex): FormScriptingController | null =>
      formHasScripts(form) ? pipelineOf() : null,
    /** Start the realm before the first write needs it, once, when the form has scripts. */
    warm(form: FieldIndex): void {
      if (warmed || !form.snapshot) return;
      const scripts = scriptsFor(form);
      if (!scripts) return;
      warmed = true;
      void scripts.warm(form.snapshot).catch(() => {
        /* the first write starts the realm, and reports why it can't */
      });
    },
    /** Script results (UI effects, diagnostics, errors) are surfaced through the
     *  actions plugin, with the origin that caused them. */
    surface: (result: ScriptCommitSurface, origin: ActionOrigin): void => {
      siblings.actions()?.surfaceScriptCommit(result, { origin, realm: 'document' });
    },
  };
}
export type FormScripting = ReturnType<typeof createScriptingSeam>;
