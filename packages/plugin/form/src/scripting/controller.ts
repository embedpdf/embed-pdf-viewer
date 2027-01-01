/**
 * The K/V/C/F passes: keystroke, validate, calculate and format scripts over
 * one working copy of the form (`overlay.ts`), inside one realm transaction.
 * The controller reads the form it is given and returns what the scripts
 * changed. Writing it is the caller's, inside the same transaction
 * (`transaction`), so the next transaction reads the form with it.
 *
 * A check (`FormScripts.check`) runs a field's keystroke and validate scripts
 * on the value the field holds, and says whether one refuses it. It changes
 * nothing: no working copy, no effects, no calculation, no format. What a
 * rule leaves in the realm's own variables stays there, so a check that must
 * leave the form's scripts as they are runs in a realm of its own
 * (services/scripting.ts).
 */
import type { DocumentMeta } from '@embedpdf/core';
import {
  DEFAULT_SCRIPT_BUDGET,
  javaScriptProgramFromActionTree,
  scriptFieldsFromSnapshot,
  type ScriptBudget,
  type ScriptDiagnostic,
  type ScriptExecutionError,
  type ScriptFieldInput,
  type ScriptOutput,
  type ScriptTransaction,
  type ScriptValue,
  type ScriptWorldInput,
} from '@embedpdf/core-acrojs';
import type {
  FieldScriptEvent,
  FormEffect,
  FormField,
  FormFieldRef,
  FormFieldValue,
  FormSnapshot,
  PdfActionTree,
} from '@embedpdf/engine-core/runtime';

import type { FormUiEffect } from '../contract';
import { shownTextOf } from '../model';
import {
  applyEffects,
  canonicalEffects,
  cloneValue,
  fieldFinder,
  formValueFromScriptValue,
  overlayOf,
  refKey,
  sameValue,
  scriptValueFromFormValue,
  type FieldEffect,
} from './overlay';
import { messageOf, pageNumberFor, scriptError, utf8Length } from './results';

/**
 * The controller never owns a realm. It rides a realm port — this document's
 * own (the actions plugin's per-document host) or a detached one minted by
 * the actions plugin for a document that is not displayed (stamp's
 * asset documents). Either way the owner destroys the realm; `destroy()`
 * here only fences further transactions.
 */
export interface FormScriptingControllerOptions {
  /** What the scripts read of the document: its name, page count and pages. */
  document(): Pick<DocumentMeta, 'name' | 'pageCount' | 'pages'> | null;
  /** The realm's transaction port ({@link ScriptTransaction}): the realm runs one at a time. */
  transaction<T>(body: (txn: ScriptTransaction) => Promise<T>): Promise<T>;
  /** The transaction aggregate (output bytes, wall-clock across passes);
   *  the realm owner hands over the same budget its runs enforce. */
  budget?: ScriptBudget;
  /**
   * Why `field` of `form` can't take what a script writes to it, or `null` when it can. Such a
   * write is left out and reported, and the rest of what the scripts did goes on without it: a
   * change is written whole or not at all, and a script's author can't know who may fill in
   * which field. Every write is taken when left out.
   */
  refusal?(form: FormSnapshot, field: FormField, effect: FieldEffect): WriteRefusal | null;
}

/** Why a field can't take a script's write, as the diagnostic that reports it says it. */
export type WriteRefusal = Pick<ScriptDiagnostic, 'code' | 'message'>;

/** What the form's scripts made of one write, before anything is written. */
export interface FormScriptResult {
  /**
   * `accepted`: write `effects`. `rejected`: a keystroke or validate script refused the value,
   * so only `bootEffects` are written. `failed`: there is nothing to write (the field is gone or
   * doesn't take such a value, or a widget's own action broke). A field's script that breaks
   * fails nothing: the value is accepted without what that script would have made of it.
   */
  readonly status: 'accepted' | 'rejected' | 'failed';
  /** What the scripts changed in the form, in the order to write it (`formEffectOps`). */
  readonly effects: FormEffect[];
  /** What the document's open scripts changed: written even when the value is refused. */
  readonly bootEffects: FormEffect[];
  readonly uiEffects: FormUiEffect[];
  readonly diagnostics: ScriptDiagnostic[];
  /** Why it failed; of an accepted value, the first field script that ran into a limit. */
  readonly error?: ScriptExecutionError;
}

/** What a field's own rules make of the value it holds, with nothing written. */
export interface FormValueCheck {
  /**
   * `accepted`: no rule refuses the value. `rejected`: the field's keystroke or validate script
   * does. `failed`: a script couldn't run to its end (a budget, a script that isn't one).
   */
  readonly status: 'accepted' | 'rejected' | 'failed';
  /** What the refusing rule said, the message of its alert; `null` when it raised none. */
  readonly message: string | null;
  readonly error?: ScriptExecutionError;
}

/** The scripts one transaction can run, each against the form it is given. */
export interface FormScripts {
  /**
   * A field's new value through its keystroke and validate scripts, then the calculations and
   * the formats. `form` is the form without the value.
   */
  commit(form: FormSnapshot, ref: FormFieldRef, value: FormFieldValue): Promise<FormScriptResult>;
  /** One widget's activation action (`/A`, with `/Next`). Only its scripts run here. */
  activate(
    form: FormSnapshot,
    ref: FormFieldRef,
    action: PdfActionTree<unknown>,
  ): Promise<FormScriptResult>;
  /** The document's open scripts (once per realm) and the calculations, without a field change. */
  recalculate(form: FormSnapshot): Promise<FormScriptResult>;
  /**
   * A field's keystroke and validate scripts on the value it holds in `form`, as entering that
   * value would run them. Nothing is changed, and what the scripts ask of the UI is dropped but
   * for the refusing rule's message.
   */
  check(form: FormSnapshot, ref: FormFieldRef): Promise<FormValueCheck>;
}

/** What one script run gave, or why it gave nothing. */
type Pass = { output?: ScriptOutput; error?: ScriptExecutionError };

/** How many times one script's longest run a transaction's scripts may take together. */
const LONGEST_RUNS = 2;

/** What a broken script of a field is called, and what its field goes on with. */
const BROKEN_SCRIPT: Readonly<Record<FieldScriptEvent, { name: string; kept: string }>> = {
  keystroke: { name: 'Keystroke', kept: 'kept the typed value' },
  validate: { name: 'Validate', kept: 'accepted the value' },
  calculate: { name: 'Calculate', kept: 'field left unchanged' },
  format: { name: 'Format', kept: 'kept the raw value' },
};

/**
 * The script runs of one field's transaction. Each has its own longest time, and all of them
 * twice that, so a script that hangs leaves time for the others. What they asked of the UI and
 * reported is gathered; a run that goes over one of the transaction's limits gives nothing.
 */
function passesOf(txn: ScriptTransaction, budget: ScriptBudget) {
  const uiEffects: FormUiEffect[] = [];
  const diagnostics: ScriptDiagnostic[] = [];
  let executionMs = 0;
  let aggregateOutputSize = 0;

  const consume = (
    output: ScriptOutput,
    phase: FormUiEffect['phase'],
  ): ScriptExecutionError | null => {
    diagnostics.push(...output.diagnostics);
    const outputSize = utf8Length(JSON.stringify(output));
    if (aggregateOutputSize + outputSize > budget.maxOutputBytes) {
      return {
        kind: 'budget',
        message: `the scripts of one change gave more than ${budget.maxOutputBytes} bytes`,
      };
    }
    if (uiEffects.length + output.uiEffects.length > budget.maxEffects) {
      return {
        kind: 'budget',
        message: `the scripts of one change asked for more than ${budget.maxEffects} effects`,
      };
    }
    aggregateOutputSize += outputSize;
    // Tag every UI request with who asked — embedders suppress boot-phase
    // nags (Adobe's version-check alert) but show user-phase validation.
    uiEffects.push(...output.uiEffects.map((effect) => ({ ...effect, phase })));
    return output.error ?? null;
  };
  const run = async (source: string, input: ScriptWorldInput): Promise<Pass> => {
    const left = budget.maxExecutionMs * LONGEST_RUNS - executionMs;
    if (left <= 0) {
      return { error: { kind: 'budget', message: 'the scripts before it took all the time' } };
    }
    const startedAt = Date.now();
    let output: ScriptOutput;
    try {
      output = await txn.run(source, input, {
        ...budget,
        maxExecutionMs: Math.min(budget.maxExecutionMs, left),
      });
    } catch (error) {
      return { error: scriptError(messageOf(error)) };
    } finally {
      executionMs += Date.now() - startedAt;
    }
    const error = consume(output, 'user');
    return error ? { error } : { output };
  };
  return { uiEffects, diagnostics, consume, run };
}

/** The message of the first alert a script run raised, or `null` when it raised none. */
function alertOf(output: ScriptOutput): string | null {
  for (const effect of output.uiEffects) {
    if (effect.type === 'alert') return effect.message;
  }
  return null;
}

export class FormScriptingController {
  private disposed = false;
  private readonly transactionBudget: ScriptBudget | undefined;

  constructor(private readonly options: FormScriptingControllerOptions) {
    this.transactionBudget = options.budget;
  }

  /** The realm belongs to its owner (the actions plugin, or the caller that
   *  minted a detached one) — this only fences further transactions. */
  destroy(): void {
    this.disposed = true;
  }

  /**
   * One realm transaction: `body` runs its scripts and writes what they changed before the
   * next transaction starts, so that one reads the form with it.
   */
  transaction<T>(body: (scripts: FormScripts) => Promise<T>): Promise<T> {
    if (this.disposed) return Promise.reject(new Error('Form scripting controller is disposed'));
    return this.options.transaction((txn) =>
      body({
        commit: (form, ref, value) => this.run(txn, form, ref, value),
        activate: (form, ref, action) => this.run(txn, form, ref, undefined, action),
        recalculate: (form) => this.run(txn, form, undefined),
        check: (form, ref) => this.check(txn, form, ref),
      }),
    );
  }

  /**
   * Load the realm before the first write needs it: the scripts' engine starts, and the
   * document's open scripts run, their effects kept for the first write as without warming.
   * Nothing is written.
   */
  async warm(form: FormSnapshot): Promise<void> {
    if (this.disposed) return;
    const budget = this.transactionBudget ?? DEFAULT_SCRIPT_BUDGET;
    await this.options.transaction((txn) =>
      txn.run(
        '',
        {
          fields: scriptFieldsFromSnapshot(form, this.options.document()?.pages),
          event: { kind: 'name-tree-boot' },
        },
        budget,
      ),
    );
  }

  /** {@link FormScripts.commit} in a transaction of its own. */
  commit(form: FormSnapshot, ref: FormFieldRef, value: FormFieldValue): Promise<FormScriptResult> {
    return this.transaction((scripts) => scripts.commit(form, ref, value));
  }

  /** {@link FormScripts.activate} in a transaction of its own. */
  activate(
    form: FormSnapshot,
    ref: FormFieldRef,
    action: PdfActionTree<unknown>,
  ): Promise<FormScriptResult> {
    return this.transaction((scripts) => scripts.activate(form, ref, action));
  }

  /** {@link FormScripts.recalculate} in a transaction of its own. */
  recalculate(form: FormSnapshot): Promise<FormScriptResult> {
    return this.transaction((scripts) => scripts.recalculate(form));
  }

  private async run(
    txn: ScriptTransaction,
    snapshot: FormSnapshot,
    refInput: FormFieldRef | undefined,
    proposed?: FormFieldValue,
    activation?: PdfActionTree<unknown>,
  ): Promise<FormScriptResult> {
    const find = fieldFinder(snapshot);
    // Recalculate's anchor resolves here (first live /CO field, else the
    // first field); a zero-field document is an honest no-op.
    const asked =
      refInput ??
      snapshot.calculationOrder.find((candidate) => find(candidate) !== undefined) ??
      snapshot.fields[0]?.ref;
    if (!asked) {
      return { status: 'accepted', effects: [], bootEffects: [], uiEffects: [], diagnostics: [] };
    }
    const target = find(asked);
    if (!target) {
      return this.failed([], [], scriptError(`Form field '${refKey(asked)}' no longer exists`));
    }
    // The scripts know the field by its own ref, whichever ref asked for it.
    const ref = target.ref;

    const overlay = overlayOf(scriptFieldsFromSnapshot(snapshot, this.options.document()?.pages));
    const targetInput = overlay.byKey.get(refKey(ref));
    if (!targetInput) {
      return this.failed([], [], scriptError(`Form field '${refKey(ref)}' has no script view`));
    }

    const hasProposedValue = proposed !== undefined;
    let proposedValue: ScriptValue = cloneValue(targetInput.value);
    if (proposed) {
      try {
        proposedValue = scriptValueFromFormValue(targetInput, proposed);
      } catch (error) {
        return this.failed([], [], scriptError(messageOf(error)));
      }
    }

    const meta = this.options.document();
    // The document, the identity and the environment are the realm's. Without a Stage that shows
    // a page, `this.pageNum` is the field's.
    const pageNumber = pageNumberFor(meta, target);
    const budget = this.transactionBudget ?? DEFAULT_SCRIPT_BUDGET;
    const { uiEffects, diagnostics, consume, run } = passesOf(txn, budget);
    const world = (
      fields: ScriptFieldInput[],
      event: ScriptWorldInput['event'],
    ): ScriptWorldInput => ({
      fields,
      pageNumber,
      event,
    });

    const refusals = new Set<string>();
    /** Whether the form can't take a script's write to a field: reported, once for each reason. */
    const refused = (fieldRef: FormFieldRef, effect: FieldEffect): boolean => {
      const field = find(fieldRef);
      const refusal = field && this.options.refusal?.(snapshot, field, effect);
      if (!refusal) return false;
      const key = `${refKey(field.ref)} ${refusal.message}`;
      if (!refusals.has(key)) diagnostics.push({ ...refusal, field: field.ref });
      refusals.add(key);
      return true;
    };
    const take = (effects: FormEffect[]): void => applyEffects(overlay, effects, refused);

    {
      // Boot runs once per realm (host-owned latch) and can only ever
      // degrade, never brick — a failure surfaces a diagnostic and this
      // transaction continues from pristine state.
      let boot: ScriptOutput | null = null;
      try {
        boot = await txn.boot(world(overlay.fields, { kind: 'name-tree-boot' }), budget);
      } catch (error) {
        diagnostics.push({
          code: 'script-error',
          message: `Document boot script failed (continuing without it): ${messageOf(error)}`,
        });
      }
      if (boot) {
        const bootError = consume(boot, 'boot');
        if (!bootError) take(boot.formEffects);
        else {
          diagnostics.push({
            code: 'script-error',
            message: `Document boot script failed (continuing without it): ${bootError.message}`,
          });
        }
      }
    }

    const bootEffects = canonicalEffects(overlay);

    if (activation) {
      let program: string;
      try {
        program = javaScriptProgramFromActionTree(activation);
      } catch (error) {
        return this.failed(uiEffects, diagnostics, scriptError(messageOf(error)));
      }
      if (program) {
        const activated = await run(
          program,
          world(overlay.fields, {
            kind: 'widget-activate',
            target: ref,
            source: ref,
            value: targetInput.value,
          }),
        );
        if (activated.error) return this.failed(uiEffects, diagnostics, activated.error);
        take(activated.output!.formEffects);
      }
      return {
        status: 'accepted',
        effects: canonicalEffects(overlay),
        bootEffects,
        uiEffects,
        diagnostics,
      };
    }

    let limitHit: ScriptExecutionError | undefined;
    const overLimit = new Set<PdfActionTree<unknown>>();
    /**
     * Run one of a field's scripts. `null` when the field has none, and when it broke, which is
     * reported: only `event.rc = false` refuses a value, so a broken script costs neither the
     * value nor the scripts after it. One that ran into a limit isn't run again in this change.
     */
    const runFieldScript = async (
      field: FormField,
      script: FieldScriptEvent,
      event: ScriptWorldInput['event'],
    ): Promise<ScriptOutput | null> => {
      const tree = field.actions?.[script];
      if (!tree || overLimit.has(tree)) return null;
      let broken: ScriptExecutionError;
      try {
        const program = javaScriptProgramFromActionTree(tree);
        if (!program) return null;
        const pass = await run(program, world(overlay.fields, event));
        if (pass.output) return pass.output;
        broken = pass.error!;
      } catch (error) {
        broken = scriptError(messageOf(error));
      }
      const about = { field: field.ref, script };
      if (broken.kind !== 'exception') {
        overLimit.add(tree);
        limitHit ??= { ...broken, ...about };
      }
      const { name, kept } = BROKEN_SCRIPT[script];
      diagnostics.push({
        code: 'script-error',
        message: `${name} script of '${field.name}' failed (${kept}): ${broken.message}`,
        ...about,
      });
      return null;
    };
    const changed = hasProposedValue ? { source: ref } : {};

    if (hasProposedValue && target.kind === 'text') {
      // Acrobat fires per-typing keystroke events plus one final commit
      // event. This pipeline compresses typing into one paste-shaped
      // replacement (Acrobat's own paste contract: the whole string rides
      // `event.change`, willCommit=false) so transform/filter scripts run,
      // then fires the Acrobat-faithful willCommit pass (the full value on
      // `event.value`, empty `change`) so AF* and commit validators see
      // what Adobe's library expects.
      const oldValue = String(targetInput.value ?? '');
      const typing = await runFieldScript(target, 'keystroke', {
        kind: 'field-keystroke',
        target: ref,
        source: ref,
        value: oldValue,
        change: String(proposedValue ?? ''),
        selStart: 0,
        selEnd: oldValue.length,
        willCommit: false,
      });
      if (typing) {
        const { event, formEffects } = typing;
        if (!event.rc) return this.rejected(bootEffects, uiEffects, diagnostics);
        take(formEffects);
        const base = String(event.value ?? '');
        proposedValue =
          base.slice(0, event.selStart) +
          event.change +
          base.slice(Math.max(event.selStart, event.selEnd));
      }
      const commit = await runFieldScript(target, 'keystroke', {
        kind: 'field-keystroke',
        target: ref,
        source: ref,
        value: proposedValue,
        change: '',
        selStart: 0,
        selEnd: 0,
        willCommit: true,
      });
      if (commit) {
        if (!commit.event.rc) return this.rejected(bootEffects, uiEffects, diagnostics);
        take(commit.formEffects);
        proposedValue = cloneValue(commit.event.value);
      }
    }

    if (hasProposedValue) {
      const hold = (value: ScriptValue): void => {
        targetInput.value = cloneValue(value);
        overlay.resetKeys.delete(refKey(ref));
      };
      hold(proposedValue);
      const validation = await runFieldScript(target, 'validate', {
        kind: 'field-validate',
        target: ref,
        source: ref,
        value: proposedValue,
        willCommit: true,
      });
      if (validation) {
        if (!validation.event.rc) return this.rejected(bootEffects, uiEffects, diagnostics);
        take(validation.formEffects);
        // Matches Acrobat: the value lands after its validate script ran, whatever that did to
        // the field itself, such as resetting the whole form.
        const checked = validation.event.value;
        const write = formValueFromScriptValue({ ...targetInput, value: checked });
        const taken =
          sameValue(checked, proposedValue) ||
          (write !== null && !refused(ref, { kind: 'setValue', ref, value: write }));
        hold(taken ? checked : proposedValue);
      }
    }

    /** The fields whose text is written anew, each once. */
    const shown = new Map<string, FormField>(hasProposedValue ? [[refKey(ref), target]] : []);
    for (const calculationRef of snapshot.calculationOrder) {
      const calculated = find(calculationRef);
      const calculatedInput = calculated && overlay.byKey.get(refKey(calculated.ref));
      if (!calculated?.actions?.calculate || !calculatedInput) continue;
      const calculation = await runFieldScript(calculated, 'calculate', {
        kind: 'field-calculate',
        target: calculated.ref,
        ...changed,
        value: calculatedInput.value,
      });
      if (calculation) take(calculation.formEffects);
      shown.set(refKey(calculated.ref), calculated);
    }

    for (const [key, field] of shown) {
      const overlayField = overlay.byKey.get(key);
      if (!overlayField) continue;
      const format = await runFieldScript(field, 'format', {
        kind: 'field-format',
        target: field.ref,
        ...changed,
        // A dropdown's format script is given what the dropdown shows, the chosen option's
        // label, and its field keeps the value the option exports.
        value:
          field.kind === 'combobox' && typeof overlayField.value === 'string'
            ? shownTextOf(overlayField.options ?? [], overlayField.value)
            : overlayField.value,
      });
      if (format) take(format.formEffects);
    }

    return {
      status: 'accepted',
      effects: canonicalEffects(overlay),
      bootEffects,
      uiEffects,
      diagnostics,
      ...(limitHit ? { error: limitHit } : {}),
    };
  }

  /**
   * {@link FormScripts.check}: the field's keystroke script on its value as it stands (the
   * pass that commits a value, which Acrobat's own format checks answer in), then as typing the
   * whole value would be (a rule may look only at what is typed), then its validate script, on
   * what the first pass made of the value: a number format leaves `1,234` as `1234`. The first
   * pass that refuses the value ends the check. A script that throws refuses nothing, as in a
   * write. The document's open scripts are not the check's to claim: where they have not
   * run, the realm runs them before the first pass and keeps what they gave.
   */
  private async check(
    txn: ScriptTransaction,
    snapshot: FormSnapshot,
    asked: FormFieldRef,
  ): Promise<FormValueCheck> {
    const failed = (error: ScriptExecutionError): FormValueCheck => ({
      status: 'failed',
      message: null,
      error,
    });
    const target = fieldFinder(snapshot)(asked);
    if (!target) return failed(scriptError(`Form field '${refKey(asked)}' no longer exists`));
    const ref = target.ref;
    const fields = scriptFieldsFromSnapshot(snapshot, this.options.document()?.pages);
    const held = fields.find((field) => refKey(field.ref) === refKey(ref));
    if (!held) return failed(scriptError(`Form field '${refKey(ref)}' has no script view`));

    const passes: { tree: PdfActionTree<unknown>; event: () => ScriptWorldInput['event'] }[] = [];
    const keystroke = target.kind === 'text' ? target.actions?.keystroke : undefined;
    if (keystroke) {
      const text = String(held.value ?? '');
      const typed = { kind: 'field-keystroke', target: ref, source: ref } as const;
      passes.push(
        {
          tree: keystroke,
          event: () => ({
            ...typed,
            value: text,
            change: '',
            selStart: 0,
            selEnd: 0,
            willCommit: true,
          }),
        },
        {
          tree: keystroke,
          event: () => ({
            ...typed,
            value: '',
            change: text,
            selStart: 0,
            selEnd: 0,
            willCommit: false,
          }),
        },
      );
    }
    // What the field would hold once the value is committed: what its validate script checks.
    let committed = held.value;
    if (target.actions?.validate) {
      passes.push({
        tree: target.actions.validate,
        event: () => {
          held.value = cloneValue(committed);
          return {
            kind: 'field-validate',
            target: ref,
            source: ref,
            value: cloneValue(committed),
            willCommit: true,
          };
        },
      });
    }

    const pageNumber = pageNumberFor(this.options.document(), target);
    // Each field's check has the time one write has.
    const { run } = passesOf(txn, this.transactionBudget ?? DEFAULT_SCRIPT_BUDGET);
    for (const pass of passes) {
      let program: string;
      try {
        program = javaScriptProgramFromActionTree(pass.tree);
      } catch (error) {
        return failed(scriptError(messageOf(error)));
      }
      if (!program) continue;
      const event = pass.event();
      const { output, error } = await run(program, { fields, pageNumber, event });
      if (error && error.kind !== 'exception') return failed(error);
      // Fault ladder: a broken rule refuses nothing.
      if (!output) continue;
      if (!output.event.rc) return { status: 'rejected', message: alertOf(output) };
      if (event.kind === 'field-keystroke' && event.willCommit) committed = output.event.value;
    }
    return { status: 'accepted', message: null };
  }

  private failed(
    uiEffects: FormUiEffect[],
    diagnostics: ScriptDiagnostic[],
    error: ScriptExecutionError,
  ): FormScriptResult {
    return { status: 'failed', effects: [], bootEffects: [], uiEffects, diagnostics, error };
  }

  /** The value is refused; the open scripts' effects are still written. */
  private rejected(
    bootEffects: FormEffect[],
    uiEffects: FormUiEffect[],
    diagnostics: ScriptDiagnostic[],
  ): FormScriptResult {
    return { status: 'rejected', effects: [], bootEffects, uiEffects, diagnostics };
  }
}

export function createFormScriptingController(
  options: FormScriptingControllerOptions,
): FormScriptingController {
  return new FormScriptingController(options);
}
