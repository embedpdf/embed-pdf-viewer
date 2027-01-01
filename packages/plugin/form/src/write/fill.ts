/**
 * Filling the form in. Every fill is one change, whatever started it: a value, a batch of
 * values, a reset, a widget's activation, a script's or an action's effects.
 *
 *   1. What the user did shows at once: the change is held with the user's own ops.
 *   2. When its turn comes, the form's scripts run against the view, in one realm transaction.
 *   3. Inside that transaction the change gets every op the scripts asked for, and is sent.
 *
 * A change is written whole or not at all. What the scripts ask for that the form can't take is
 * left out as they ask for it (scripting/refusal.ts). When the engine still refuses a change that
 * carries the scripts' ops beside the user's (another signer's signature locked a total a moment
 * ago), the user's are sent again on their own.
 *
 * Fills take turns up to their send, not their answer: the next fill's scripts read this one in
 * the view while the engine answers it. A validation refusal cancels the change. A change the
 * engine refuses leaves the view, and the calculations run again against what is left, outside
 * the history: the fills after it were calculated with its values.
 *
 * Where the document's scripts don't run (no JavaScript), a date or a time field's value still
 * goes through the field's own check (write/own-format.ts): refused like a script refuses it,
 * or written with the text its format shows.
 */
import {
  PluginError,
  toPluginError,
  type ChangeLabel,
  type HeldChange,
  type OperationOptions,
  type PendingChange,
} from '@embedpdf/core';
import {
  EngineError,
  fieldValueOf,
  formEffectOps,
  type ChangeOp,
  type FormField,
  type FormFieldRef,
  type FormFieldValue,
  type PdfActionTree,
} from '@embedpdf/engine-core/runtime';

import type { StartedBy } from '@embedpdf/plugin-actions/contract/host';

import { ownFormatOf, standsInForKeystroke, type OwnFormatOutcome } from './own-format';
import type { FormCommitResult } from '../contract';
import { fieldByKey, fieldByRef, fieldKeyOf, type FieldIndex } from '../model';
import type { FormScriptResult, FormScripts } from '../scripting/controller';
import { scriptError } from '../scripting/results';
import type { FormContext, FormServices } from '../services';
import { fieldsNamedBy, predictFormOp, undoLookOf, withFieldsFrom } from '../sync/predict';

/** The scripts a fill runs before it is sent, when the document's scripts run. */
export type FillScripts =
  /** A field's new value through its own scripts, then the calculations: they make the change. */
  | { readonly kind: 'commit'; readonly field: FormFieldRef; readonly value: FormFieldValue }
  /** A widget's activation action: what it changes is the change. */
  | {
      readonly kind: 'activate';
      readonly field: FormFieldRef;
      readonly action: PdfActionTree<unknown>;
    }
  /** The calculations the user's ops cause: what they change follows the user's ops. */
  | { readonly kind: 'recalculate' };

export interface FillRequest {
  /** What the change is called; a fill of the fields its ops name when left out. */
  readonly label?: ChangeLabel;
  /** What the user did: shown at once. */
  readonly ops: readonly ChangeOp[];
  readonly scripts: FillScripts | null;
  /** What its scripts ask for (a message, a submit) counts for whoever started it. */
  readonly startedBy: StartedBy;
}

/** How a fill ended, once the engine answered. */
export interface FillOutcome {
  readonly result: FormCommitResult;
  /** The form before the fill, as the view showed it. */
  readonly before: FieldIndex;
  /** The form once the fill had all its ops, as the view showed it. */
  readonly after: FieldIndex;
}

/** A fill shown, waiting for its turn. */
interface Begun {
  readonly request: FillRequest;
  /** The form before the user's ops showed. */
  readonly before: FieldIndex;
  /** The form as the user's ops showed it. */
  readonly shown: FieldIndex;
  readonly hold: HeldChange | null;
}

/** A fill sent, waiting for the engine. */
interface Sent {
  readonly script: FormScriptResult | null;
  /** `false` when `script` is the plugin's own check of a format, and no script ran. */
  readonly scripted?: boolean;
  /** The changes it was sent as: one, or two when the hold went before the scripts finished. */
  readonly changes: readonly PendingChange[];
  readonly after: FieldIndex;
}

/** What a sent change that also carries the scripts' ops has of the user's. */
interface Carried {
  readonly own: readonly ChangeOp[];
  readonly undo: ReturnType<typeof undoLookOf>;
  readonly startedBy: StartedBy;
  /** Once the engine refused the change: the user's own ops, sent again; `null` when it had none. */
  instead?: PendingChange | null;
}

/** A refused value writes only what the document's open scripts did, outside the history. */
const SCRIPTS_LABEL: ChangeLabel = { key: 'form.scripts' };
/** The calculations again, outside the history: after a refused fill, or a stale one. */
const RECALCULATE_LABEL: ChangeLabel = { key: 'form.recalculate' };
/** What the engine says of an op it won't write, as opposed to an answer that never came. */
const OP_REFUSALS: ReadonlySet<string> = new Set([
  'Forbidden',
  'ProtectedDocument',
  'InvalidArg',
  'NotFound',
  'Unknown',
]);
const refusesAnOp = (error: PluginError): boolean => {
  const { cause } = error as { cause?: unknown };
  return EngineError.is(cause) && OP_REFUSALS.has(cause.code);
};

/** The changes that, refused, leave calculations made with their values. */
const FILLS = new Set(['form.fill', 'form.reset']);

const sameOp = (left: ChangeOp, right: ChangeOp): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

const sameValue = (left: FormField | null, right: FormField | null): boolean =>
  JSON.stringify(left?.valueEntry ?? null) === JSON.stringify(right?.valueEntry ?? null);

export function createFill(
  ctx: FormContext,
  {
    fields,
    scripting,
    cursor,
    enqueue,
  }: Pick<FormServices, 'fields' | 'scripting' | 'cursor' | 'enqueue'>,
) {
  const labelOf = (request: FillRequest, index: FieldIndex, ops: readonly ChangeOp[]) =>
    request.label ?? { key: 'form.fill', count: fieldsNamedBy(index, ops).length };

  /** Step 1: what the user did shows at once. */
  const begin = (request: FillRequest): Begun => {
    const before = fields.view();
    const shown = request.ops.reduce(predictFormOp, before);
    if (request.ops.length === 0) return { request, before, shown, hold: null };
    cursor.hides(request.ops, request.startedBy);
    const hold = ctx.changes.hold(labelOf(request, before, request.ops));
    hold.set(request.ops, undoLookOf(before, request.ops));
    return { request, before, shown, hold };
  };

  /**
   * The form the change is undone to: as it is now, with the user's own fields as they were
   * before the user's ops showed.
   */
  const baseOf = ({ request, before }: Begun): FieldIndex =>
    withFieldsFrom(fields.view(), before, fieldsNamedBy(before, request.ops));

  /** Whether the hold went with the user's ops before the scripts finished. */
  const sentEarly = ({ hold }: Begun): boolean => hold !== null && !hold.open && !!hold.change;

  /** Whether the form still shows the values the user's ops wrote: the scripts ran for those. */
  const stillShown = ({ request, shown }: Begun): boolean => {
    const now = fields.view();
    return fieldsNamedBy(shown, request.ops).every((field) =>
      sameValue(fieldByKey(now, fieldKeyOf(field)), field),
    );
  };

  /** The changes sent that have the scripts' ops beside the user's. */
  const carried = new WeakMap<PendingChange, Carried>();

  /** Note which of a sent change's ops are the user's, when it has the scripts' too. */
  const carries = (begun: Begun, change: PendingChange | null, ops: readonly ChangeOp[]): void => {
    const { request } = begun;
    if (!change || request.ops.length === 0) return;
    const base = baseOf(begun);
    const filled = new Set(fieldsNamedBy(base, request.ops).map(fieldKeyOf));
    const own = ops.filter((op) => {
      const named = fieldsNamedBy(base, [op]);
      return named.length > 0 && named.every((field) => filled.has(fieldKeyOf(field)));
    });
    // Nothing of the user's that can be told apart, in a change that should have it: a refusal
    // of the change is the user's to hear.
    if (own.length === ops.length || (own.length === 0 && change === begun.hold?.change)) return;
    carried.set(change, { own, undo: undoLookOf(base, own), startedBy: request.startedBy });
  };

  /** The engine refused what the scripts made: the user's own ops go in its place. */
  const sendOwn = (change: PendingChange, part: Carried, error: PluginError): void => {
    part.instead =
      part.own.length > 0
        ? ctx.changes.stage({ label: change.label, ops: part.own, undo: part.undo })
        : null;
    scripting.surface(
      {
        uiEffects: [],
        diagnostics: [
          {
            code: 'field-write-refused',
            message: `what the form's scripts wrote was refused (kept the filled values): ${error.message}`,
          },
        ],
      },
      part.startedBy,
    );
  };

  /** Step 3: the change with all its ops, sent. */
  const send = (begun: Begun, ops: readonly ChangeOp[], script: FormScriptResult | null): Sent => {
    const { request, hold } = begun;
    if (ops.length === 0) {
      hold?.cancel();
      return { script, changes: [], after: fields.view() };
    }
    cursor.hides(ops, request.startedBy);
    if (!hold) {
      const label = labelOf(request, fields.view(), ops);
      const change = ctx.changes.stage({ label, ops, undo: undoLookOf(baseOf(begun), ops) });
      return { script, changes: [change], after: fields.view() };
    }
    if (hold.open) {
      hold.set(ops, undoLookOf(baseOf(begun), ops));
      const change = hold.send();
      carries(begun, change, ops);
      return { script, changes: change ? [change] : [], after: fields.view() };
    }
    // Something sent the hold with the user's ops while the scripts ran (another plugin's
    // change, a download): the rest is a change of its own.
    const sent = hold.change;
    const rest = ops.filter((op) => !sent?.shows.some((shown) => sameOp(shown as ChangeOp, op)));
    const changes = sent ? [sent] : [];
    if (rest.length > 0) {
      const label = labelOf(request, fields.view(), rest);
      const change = ctx.changes.stage({ label, ops: rest, undo: undoLookOf(fields.view(), rest) });
      carries(begun, change, rest);
      changes.push(change);
    }
    return { script, changes, after: fields.view() };
  };

  /** The user's ops went on their own and the scripts refused them: their fields are written back. */
  const takeBack = ({ request, before }: Begun): void => {
    const ops = fieldsNamedBy(before, request.ops).flatMap((field): ChangeOp[] => {
      const value = fieldValueOf(field);
      return value ? [{ type: 'forms.setValue', field: field.ref, value }] : [];
    });
    if (ops.length === 0) return;
    ctx.changes.stage({ label: labelOf(request, before, ops), ops, history: false });
  };

  /** The calculations again, against what the form shows now: one change, outside the history. */
  const recalculateNow = async (scripts: FormScripts, startedBy: StartedBy): Promise<void> => {
    const shown = fields.view().snapshot;
    if (!shown) return;
    const script = await scripts.recalculate(shown);
    scripting.surface(script, startedBy);
    if (script.status !== 'accepted' || script.effects.length === 0) return;
    const ops = formEffectOps(script.effects);
    cursor.hides(ops, startedBy);
    ctx.changes.stage({ label: RECALCULATE_LABEL, ops, history: false });
  };

  /** Step 2: the scripts, against the view. */
  const runScripts = (
    scripts: FormScripts,
    begun: Begun,
    plan: FillScripts,
  ): Promise<FormScriptResult> | null => {
    const shown = fields.view().snapshot;
    if (!shown) return null;
    switch (plan.kind) {
      case 'commit': {
        // The value's own scripts read the form without it.
        const form = baseOf(begun).snapshot ?? shown;
        return scripts.commit(form, plan.field, plan.value);
      }
      case 'activate':
        return scripts.activate(shown, plan.field, plan.action);
      case 'recalculate':
        return scripts.recalculate(shown);
    }
  };

  /**
   * Steps 2 and 3 for a value whose scripts don't run, though the form's checks are on: the
   * field's own date or time check stands in for its keystroke and format scripts.
   */
  const finishUnscripted = (begun: Begun, plan: FillScripts): Sent => {
    const { request, hold } = begun;
    const field =
      plan.kind === 'commit' && ctx.settings().get().validation === 'scripts'
        ? fieldByRef(baseOf(begun), plan.field)
        : null;
    const own =
      field && plan.kind === 'commit' ? ownFormatOf(field, plan.value, ctx.clock.today()) : null;
    if (!field || plan.kind !== 'commit' || !own) return send(begun, request.ops, null);
    if (own.status === 'accepted') {
      // The value under the field's own ref, then what it shows: the ops its scripts would make.
      const value: ChangeOp = { type: 'forms.setValue', field: field.ref, value: plan.value };
      return send(begun, [value, ...own.ops], null);
    }
    return refuse(begun, own);
  };

  /** A value the field's own check refuses, told as a script's refusal is: nothing is written. */
  const refuse = (begun: Begun, own: Extract<OwnFormatOutcome, { status: 'rejected' }>): Sent => {
    const { request, hold } = begun;
    const early = sentEarly(begun);
    hold?.cancel();
    if (early) takeBack(begun);
    const script: FormScriptResult = {
      status: 'rejected',
      effects: [],
      bootEffects: [],
      uiEffects: [{ type: 'alert', message: own.message, icon: 0, phase: 'user' }],
      diagnostics: [own.diagnostic],
    };
    scripting.surface(script, request.startedBy);
    return { script, scripted: false, changes: [], after: fields.view() };
  };

  /**
   * The refusal of a value by a rule the pipeline doesn't run, though the document's scripts
   * do: a dropdown's date or time rule (`standsInForKeystroke`). `null` for any other value,
   * and for a date: the pipeline takes it on, to the field's validate script and its format.
   */
  const refusedByOwnRule = (begun: Begun, plan: FillScripts): Sent | null => {
    if (plan.kind !== 'commit') return null;
    const field = fieldByRef(baseOf(begun), plan.field);
    if (!field || !standsInForKeystroke(field)) return null;
    const own = ownFormatOf(field, plan.value, ctx.clock.today());
    return own?.status === 'rejected' ? refuse(begun, own) : null;
  };

  /** Steps 2 and 3, when the fill's turn comes. */
  const finish = async (begun: Begun): Promise<Sent> => {
    const { request, hold } = begun;
    const plan = request.scripts;
    if (!plan) return send(begun, request.ops, null);
    // What checks a value is the form's to say (its scripts, a field's own format): a form not
    // read yet says nothing, so it is read before the check is chosen.
    if (!fields.view().snapshot) await fields.settled();
    // A widget's action runs its own script; a value's scripts are the form's fields'.
    const pipeline =
      plan.kind === 'activate' ? scripting.controller() : scripting.scriptsFor(fields.view());
    if (!pipeline) return finishUnscripted(begun, plan);
    const refused = refusedByOwnRule(begun, plan);
    if (refused) return refused;
    try {
      // The ops are set inside the realm transaction: the next one reads the form with them.
      return await pipeline.transaction(async (scripts) => {
        const running = runScripts(scripts, begun, plan);
        if (!running) return send(begun, request.ops, null);
        const script = await running;
        scripting.surface(script, request.startedBy);
        const early = sentEarly(begun);
        if (script.status !== 'accepted') {
          hold?.cancel();
          if (early) takeBack(begun);
          if (script.status === 'rejected' && script.bootEffects.length > 0) {
            ctx.changes.stage({
              label: SCRIPTS_LABEL,
              ops: formEffectOps(script.bootEffects),
              history: false,
            });
          }
          return { script, changes: [], after: fields.view() };
        }
        if (early && !stillShown(begun)) {
          // The form shows other values for the user's fields now (an undo, a later fill): what
          // the scripts made of the user's values is stale, and the calculations run again.
          await recalculateNow(scripts, request.startedBy);
          return { script, changes: [hold!.change!], after: fields.view() };
        }
        const effects = formEffectOps(script.effects);
        return send(
          begun,
          plan.kind === 'recalculate' ? [...request.ops, ...effects] : effects,
          script,
        );
      });
    } catch (error) {
      hold?.cancel();
      throw error;
    }
  };

  /** What a sent fill did, once the engine answered. */
  const answered = async (begun: Begun, sent: Sent): Promise<FillOutcome> => {
    const { script } = sent;
    const scripted = sent.scripted ?? script !== null;
    const reported = {
      scripted,
      uiEffects: script?.uiEffects ?? [],
      diagnostics: script?.diagnostics ?? [],
    };
    const outcome = (status: FormCommitResult['status']): FillOutcome => ({
      result: {
        status,
        ...reported,
        ...(status === 'failed' && script?.error ? { error: script.error } : {}),
      },
      before: begun.before,
      after: sent.after,
    });
    if (script?.status === 'failed') return outcome('failed');
    if (script?.status === 'rejected') return outcome('rejected');
    let undoable = false;
    for (const change of sent.changes) {
      try {
        undoable = (await change.result).meta.undoable || undoable;
      } catch (error) {
        const instead = carried.get(change)?.instead;
        if (instead === undefined) throw toPluginError('form', error);
        // The user's own ops went in its place: what the engine says of them is the answer.
        if (instead) undoable = (await instead.result).meta.undoable || undoable;
      }
    }
    return outcome(undoable ? 'applied' : 'unchanged');
  };

  /**
   * Fill the form in: shown at once, sent when its turn comes; resolves once the engine
   * answered. A change the engine refuses rejects.
   */
  const fill = async (request: FillRequest, options?: OperationOptions): Promise<FillOutcome> => {
    const begun = begin(request);
    let sent: Sent;
    try {
      sent = await enqueue(() => finish(begun), options);
    } catch (error) {
      begun.hold?.cancel();
      throw toPluginError('form', error);
    }
    return ctx.cancellable(options?.signal, answered(begun, sent));
  };

  /**
   * Fill the form in without waiting: what a script's effects need, written while its own
   * transaction still runs. A failure is reported as the scripts' error.
   */
  const fillSoon = (request: FillRequest): void => {
    const begun = begin(request);
    void enqueue(() => finish(begun)).catch((error: unknown) => {
      begun.hold?.cancel();
      const message = toPluginError('form', error).message;
      scripting.surface(
        { uiEffects: [], diagnostics: [], error: scriptError(message) },
        request.startedBy,
      );
    });
  };

  // A fill the engine refused leaves the view, and the fills after it were calculated with its
  // values: the calculations run again against what is left. The user didn't start these: the
  // message, the submit or the page their fill caused came with the fill.
  let recalculating = false;
  const recalculate = (): Promise<void> =>
    enqueue(async () => {
      recalculating = false;
      const pipeline = scripting.controller();
      if (pipeline) {
        await pipeline.transaction((scripts) =>
          recalculateNow(scripts, { origin: 'lifecycle', view: 'stays' }),
        );
      }
    });
  ctx.changes.onSettled((settled) => {
    if (settled.status !== 'refused' || settled.change.undoOf !== null) return;
    const part = carried.get(settled.change);
    if (part && refusesAnOp(settled.error)) sendOwn(settled.change, part, settled.error);
    if (!FILLS.has(settled.change.label.key) || recalculating) return;
    const order = fields.view().snapshot?.calculationOrder ?? [];
    if (!scripting.controller() || !order.some((ref) => ref !== null)) return;
    recalculating = true;
    void recalculate().catch(() => {
      /* the scripts' failure is surfaced; a refused recalculation is reported by the queue */
    });
  });

  // A download waits for the fills on their way, and for the engine's answers to them.
  ctx.onSettle(async () => {
    await enqueue.idle();
    await ctx.changes.whenSettled();
  });

  return { fill, fillSoon };
}

export type Fills = ReturnType<typeof createFill>;

/** A fill that failed in the form's own scripts, as the verbs report it. */
export function failedFill(result: FormCommitResult): PluginError {
  return new PluginError(
    'operation-failed',
    'form',
    result.error?.message ?? result.diagnostics[0]?.message ?? 'the write failed',
  );
}
