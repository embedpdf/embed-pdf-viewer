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
  FormEffect,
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
  cloneFields,
  cloneValue,
  fieldByRef,
  refKey,
  sameRef,
  scriptValueFromFormValue,
  snapshotField,
  type Overlay,
} from './overlay';
import { pageNumberFor, scriptError, utf8Length } from './results';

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
}

/** What the form's scripts made of one write, before anything is written. */
export interface FormScriptResult {
  /**
   * `accepted`: write `effects`. `rejected`: a keystroke or validate script refused the value,
   * so only `bootEffects` are written. `failed`: the transaction broke (a budget, a script that
   * couldn't run), so nothing is.
   */
  readonly status: 'accepted' | 'rejected' | 'failed';
  /** What the scripts changed in the form, in the order to write it (`formEffectOps`). */
  readonly effects: FormEffect[];
  /** What the document's open scripts changed: written even when the value is refused. */
  readonly bootEffects: FormEffect[];
  readonly uiEffects: FormUiEffect[];
  readonly diagnostics: ScriptDiagnostic[];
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

/**
 * The script runs of one field's transaction: each takes what is left of the transaction's time,
 * and what they asked of the UI and reported is gathered, against the transaction's output limit.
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
    aggregateOutputSize += utf8Length(JSON.stringify(output));
    // Tag every UI request with who asked — embedders suppress boot-phase
    // nags (Adobe's version-check alert) but show user-phase validation.
    uiEffects.push(...output.uiEffects.map((effect) => ({ ...effect, phase })));
    diagnostics.push(...output.diagnostics);
    if (aggregateOutputSize > budget.maxOutputBytes) {
      return {
        kind: 'budget',
        message: `Form script transaction output exceeded ${budget.maxOutputBytes} bytes`,
      };
    }
    return output.error ?? null;
  };
  const remainingBudget = (): ScriptBudget | null => {
    const remaining = budget.maxExecutionMs - executionMs;
    return remaining <= 0 ? null : { ...budget, maxExecutionMs: remaining };
  };
  const run = async (source: string, input: ScriptWorldInput): Promise<Pass> => {
    const remaining = remainingBudget();
    if (!remaining) {
      return { error: { kind: 'budget', message: 'Form script transaction timed out' } };
    }
    let output: ScriptOutput;
    try {
      const startedAt = Date.now();
      output = await txn.run(source, input, remaining);
      executionMs += Date.now() - startedAt;
    } catch (error) {
      return {
        error: scriptError(error instanceof Error ? error.message : String(error)),
      };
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
    // Recalculate's anchor resolves here (first live /CO field, else the
    // first field); a zero-field document is an honest no-op.
    const asked =
      refInput ??
      snapshot.calculationOrder.find(
        (candidate): candidate is FormFieldRef =>
          candidate !== null && snapshotField(snapshot, candidate) !== undefined,
      ) ??
      snapshot.fields[0]?.ref;
    if (!asked) {
      return { status: 'accepted', effects: [], bootEffects: [], uiEffects: [], diagnostics: [] };
    }
    const target = snapshotField(snapshot, asked);
    if (!target) {
      return this.failed([], [], scriptError(`Form field '${refKey(asked)}' no longer exists`));
    }
    // The scripts know the field by its own ref, whichever ref asked for it.
    const ref = target.ref;

    const original = scriptFieldsFromSnapshot(snapshot, this.options.document()?.pages);
    const overlay: Overlay = {
      original,
      fields: cloneFields(original),
      resetKeys: new Set(),
      appearances: new Map(),
    };
    const targetInput = fieldByRef(overlay.fields, ref);
    if (!targetInput) {
      return this.failed([], [], scriptError(`Form field '${refKey(ref)}' has no script view`));
    }

    const hasProposedValue = proposed !== undefined;
    let proposedValue: ScriptValue = cloneValue(targetInput.value);
    if (proposed) {
      try {
        proposedValue = scriptValueFromFormValue(targetInput, proposed);
      } catch (error) {
        return this.failed(
          [],
          [],
          scriptError(error instanceof Error ? error.message : String(error)),
        );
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
          message: `Document boot script failed (continuing without it): ${error instanceof Error ? error.message : String(error)}`,
        });
      }
      if (boot) {
        const bootError = consume(boot, 'boot');
        if (!bootError) applyEffects(overlay, boot.formEffects);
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
        return this.failed(
          uiEffects,
          diagnostics,
          scriptError(error instanceof Error ? error.message : String(error)),
        );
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
        applyEffects(overlay, activated.output!.formEffects);
      }
    }

    if (!activation && hasProposedValue && target.actions?.keystroke && target.kind === 'text') {
      let program: string;
      try {
        program = javaScriptProgramFromActionTree(target.actions.keystroke);
      } catch (error) {
        return this.failed(
          uiEffects,
          diagnostics,
          scriptError(error instanceof Error ? error.message : String(error)),
        );
      }
      if (program) {
        // Acrobat fires per-typing keystroke events plus one final commit
        // event. This pipeline compresses typing into one paste-shaped
        // replacement (Acrobat's own paste contract: the whole string rides
        // `event.change`, willCommit=false) so transform/filter scripts run,
        // then fires the Acrobat-faithful willCommit pass (the full value on
        // `event.value`, empty `change`) so AF* and commit validators see
        // what Adobe's library expects.
        const oldValue = String(targetInput.value ?? '');
        const typing = await run(
          program,
          world(overlay.fields, {
            kind: 'field-keystroke',
            target: ref,
            source: ref,
            value: oldValue,
            change: String(proposedValue ?? ''),
            selStart: 0,
            selEnd: oldValue.length,
            willCommit: false,
          }),
        );
        if (typing.error && typing.error.kind !== 'exception') {
          return this.failed(uiEffects, diagnostics, typing.error);
        }
        if (typing.error) {
          // Fault ladder: an exception is not a rejection. Keep the typed
          // value, surface a diagnostic, and let the transaction continue.
          diagnostics.push({
            code: 'script-error',
            message: `Keystroke script failed (kept the typed value): ${typing.error.message}`,
          });
        } else {
          if (!typing.output!.event.rc) {
            return this.rejected(bootEffects, uiEffects, diagnostics);
          }
          applyEffects(overlay, typing.output!.formEffects);
          const event = typing.output!.event;
          const base = String(event.value ?? '');
          proposedValue =
            base.slice(0, event.selStart) +
            event.change +
            base.slice(Math.max(event.selStart, event.selEnd));
        }
        const commit = await run(
          program,
          world(overlay.fields, {
            kind: 'field-keystroke',
            target: ref,
            source: ref,
            value: proposedValue,
            change: '',
            selStart: 0,
            selEnd: 0,
            willCommit: true,
          }),
        );
        if (commit.error && commit.error.kind !== 'exception') {
          return this.failed(uiEffects, diagnostics, commit.error);
        }
        if (commit.error) {
          diagnostics.push({
            code: 'script-error',
            message: `Keystroke commit script failed (kept the typed value): ${commit.error.message}`,
          });
        } else {
          if (!commit.output!.event.rc) {
            return this.rejected(bootEffects, uiEffects, diagnostics);
          }
          applyEffects(overlay, commit.output!.formEffects);
          proposedValue = cloneValue(commit.output!.event.value);
        }
      }
    }

    if (!activation && hasProposedValue) {
      targetInput.value = cloneValue(proposedValue);
      overlay.resetKeys.delete(refKey(ref));
    }

    if (!activation && hasProposedValue && target.actions?.validate) {
      let program: string;
      try {
        program = javaScriptProgramFromActionTree(target.actions.validate);
      } catch (error) {
        return this.failed(
          uiEffects,
          diagnostics,
          scriptError(error instanceof Error ? error.message : String(error)),
        );
      }
      if (program) {
        const validation = await run(
          program,
          world(overlay.fields, {
            kind: 'field-validate',
            target: ref,
            source: ref,
            value: proposedValue,
            willCommit: true,
          }),
        );
        if (validation.error && validation.error.kind !== 'exception') {
          return this.failed(uiEffects, diagnostics, validation.error);
        }
        if (validation.error) {
          // Fault ladder: a broken validator must not reject the value.
          diagnostics.push({
            code: 'script-error',
            message: `Validate script failed (accepted the value): ${validation.error.message}`,
          });
        } else {
          if (!validation.output!.event.rc) {
            return this.rejected(bootEffects, uiEffects, diagnostics);
          }
          targetInput.value = cloneValue(validation.output!.event.value);
          applyEffects(overlay, validation.output!.formEffects);
        }
      }
    }

    const formatRefs: FormFieldRef[] = !activation && hasProposedValue ? [ref] : [];
    for (const calculationRef of activation ? [] : snapshot.calculationOrder) {
      if (!calculationRef) continue;
      const calculated = snapshotField(snapshot, calculationRef);
      const tree = calculated?.actions?.calculate;
      if (!calculated || !tree) continue;
      let program: string;
      try {
        program = javaScriptProgramFromActionTree(tree);
      } catch (error) {
        return this.failed(
          uiEffects,
          diagnostics,
          scriptError(error instanceof Error ? error.message : String(error)),
        );
      }
      const calculatedInput = fieldByRef(overlay.fields, calculationRef);
      if (program && calculatedInput) {
        const calculation = await run(
          program,
          world(overlay.fields, {
            kind: 'field-calculate',
            target: calculationRef,
            ...(hasProposedValue ? { source: ref } : {}),
            value: calculatedInput.value,
          }),
        );
        if (calculation.error && calculation.error.kind !== 'exception') {
          return this.failed(uiEffects, diagnostics, calculation.error);
        }
        if (calculation.error) {
          // Fault ladder: this field's calculation is skipped; the /CO chain continues.
          diagnostics.push({
            code: 'script-error',
            message: `Calculate script failed (field left unchanged): ${calculation.error.message}`,
          });
        } else {
          applyEffects(overlay, calculation.output!.formEffects);
        }
      }
      if (!formatRefs.some((candidate) => sameRef(candidate, calculationRef))) {
        formatRefs.push(calculationRef);
      }
    }

    for (const formatRef of formatRefs) {
      const field = snapshotField(snapshot, formatRef);
      const tree = field?.actions?.format;
      const overlayField = fieldByRef(overlay.fields, formatRef);
      if (!field || !tree || !overlayField) continue;
      let program: string;
      try {
        program = javaScriptProgramFromActionTree(tree);
      } catch (error) {
        return this.failed(
          uiEffects,
          diagnostics,
          scriptError(error instanceof Error ? error.message : String(error)),
        );
      }
      if (!program) continue;
      // A dropdown's format script is given what the dropdown shows, the chosen option's label,
      // and its field keeps the value the option exports.
      const shown =
        field.kind === 'combobox' && typeof overlayField.value === 'string'
          ? shownTextOf(overlayField.options ?? [], overlayField.value)
          : overlayField.value;
      const format = await run(
        program,
        world(overlay.fields, {
          kind: 'field-format',
          target: formatRef,
          ...(hasProposedValue ? { source: ref } : {}),
          value: shown,
        }),
      );
      if (format.error && format.error.kind !== 'exception') {
        return this.failed(uiEffects, diagnostics, format.error);
      }
      if (format.error) {
        // Fault ladder: formatting is cosmetic — skip it, keep the raw value.
        diagnostics.push({
          code: 'script-error',
          message: `Format script failed (kept the raw value): ${format.error.message}`,
        });
        continue;
      }
      applyEffects(overlay, format.output!.formEffects);
    }

    const effects = canonicalEffects(overlay);
    if (effects.length + uiEffects.length > budget.maxEffects) {
      return this.failed(uiEffects, diagnostics, {
        kind: 'budget',
        message: `Form script transaction exceeded ${budget.maxEffects} effects`,
      });
    }
    return { status: 'accepted', effects, bootEffects, uiEffects, diagnostics };
  }

  /**
   * {@link FormScripts.check}: the field's keystroke script on its value as it stands (the
   * pass that commits a value, which Acrobat's own format checks answer in), then as typing the
   * whole value would be (a rule may look only at what is typed), then its validate script. The
   * first pass that refuses the value ends the check. A script that throws refuses nothing, as
   * in a write. The document's open scripts are not the check's to claim: where they have not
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
    const target = snapshotField(snapshot, asked);
    if (!target) return failed(scriptError(`Form field '${refKey(asked)}' no longer exists`));
    const ref = target.ref;
    const fields = scriptFieldsFromSnapshot(snapshot, this.options.document()?.pages);
    const held = fieldByRef(fields, ref);
    if (!held) return failed(scriptError(`Form field '${refKey(ref)}' has no script view`));

    const passes: { tree: PdfActionTree<unknown>; event: ScriptWorldInput['event'] }[] = [];
    const keystroke = target.kind === 'text' ? target.actions?.keystroke : undefined;
    if (keystroke) {
      const text = String(held.value ?? '');
      const typed = { kind: 'field-keystroke', target: ref, source: ref } as const;
      passes.push(
        {
          tree: keystroke,
          event: { ...typed, value: text, change: '', selStart: 0, selEnd: 0, willCommit: true },
        },
        {
          tree: keystroke,
          event: { ...typed, value: '', change: text, selStart: 0, selEnd: 0, willCommit: false },
        },
      );
    }
    if (target.actions?.validate) {
      passes.push({
        tree: target.actions.validate,
        event: {
          kind: 'field-validate',
          target: ref,
          source: ref,
          value: cloneValue(held.value),
          willCommit: true,
        },
      });
    }

    const pageNumber = pageNumberFor(this.options.document(), target);
    // Each field's check has the time one write has.
    const { run } = passesOf(txn, this.transactionBudget ?? DEFAULT_SCRIPT_BUDGET);
    for (const { tree, event } of passes) {
      let program: string;
      try {
        program = javaScriptProgramFromActionTree(tree);
      } catch (error) {
        return failed(scriptError(error instanceof Error ? error.message : String(error)));
      }
      if (!program) continue;
      const pass = await run(program, { fields, pageNumber, event });
      if (pass.error && pass.error.kind !== 'exception') return failed(pass.error);
      // Fault ladder: a broken rule refuses nothing.
      if (pass.error) continue;
      if (!pass.output!.event.rc) {
        return { status: 'rejected', message: alertOf(pass.output!) };
      }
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
