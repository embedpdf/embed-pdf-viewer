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
 * ago), the user's are sent again on their own, but for the fields a newer edit wrote since.
 *
 * A fill of more ops than the engine takes in one change goes as several, sent together and one
 * step to undo, each written whole or not at all.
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
  isKeptRefusal,
  type ChangeOp,
  type FormField,
  type FormFieldRef,
  type FormFieldValue,
  type PdfActionTree,
} from '@embedpdf/engine-core/runtime';

import type { StartedBy } from '@embedpdf/plugin-actions/contract/host';

import { ownPartOf, partsOf, withoutWrittenOver } from './fill-ops';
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
  /**
   * The request's ops the engine refused, when it took others of them: a batch of more ops than
   * one change holds is written in parts. Empty for every other fill.
   */
  readonly refused: ReadonlyMap<ChangeOp, PluginError>;
}

/** A fill shown, waiting for its turn. */
interface Begun {
  readonly request: FillRequest;
  /** The changes it goes as are one step of the history: their `merge` key. */
  readonly step: string;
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
  /**
   * The changes it was sent as: one, or more when the hold went before the scripts finished, or
   * when it has more ops than the engine takes in one.
   */
  readonly changes: readonly PendingChange[];
  readonly after: FieldIndex;
}

/** What a sent change that also carries the scripts' ops has of the user's. */
interface Carried {
  readonly begun: Begun;
  /** The form the change was made over: what undoing it looks like is read off it. */
  readonly base: FieldIndex;
  /** The user's ops in it: what goes again when the engine refuses it. */
  readonly own: readonly ChangeOp[];
  /** The changes sent after it, but for those the engine refused: the newer edits. */
  readonly newer: Set<PendingChange>;
  /** Once the engine refused it: the change that went in its place, `null` when nothing did. */
  instead?: PendingChange | null;
}

/** A refused value writes only what the document's open scripts did, outside the history. */
const SCRIPTS_LABEL: ChangeLabel = { key: 'form.scripts' };
/** The calculations again, outside the history: after a refused fill, or a stale one. */
const RECALCULATE_LABEL: ChangeLabel = { key: 'form.recalculate' };
/**
 * Whether the engine said no to a change, as opposed to an answer that never came: without one
 * the change may have been written, and sending its ops again could write over what came after.
 */
const isRefusal = (error: PluginError): boolean => {
  const { cause } = error as { cause?: unknown };
  return EngineError.is(cause) && isKeptRefusal(cause.code);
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
    rights,
    scripting,
    cursor,
    enqueue,
  }: Pick<FormServices, 'fields' | 'rights' | 'scripting' | 'cursor' | 'enqueue'>,
) {
  let begunFills = 0;

  const labelOf = (request: FillRequest, index: FieldIndex, ops: readonly ChangeOp[]) =>
    request.label ?? { key: 'form.fill', count: fieldsNamedBy(index, ops).length };

  /** Step 1: what the user did shows at once. */
  const begin = (request: FillRequest): Begun => {
    const before = fields.view();
    const shown = request.ops.reduce(predictFormOp, before);
    begunFills += 1;
    const step = `form.fill:${begunFills}`;
    if (request.ops.length === 0) return { request, step, before, shown, hold: null };
    cursor.hides(request.ops, request.startedBy);
    const hold = ctx.changes.hold(labelOf(request, before, request.ops), { merge: step });
    hold.set(request.ops, undoLookOf(before, request.ops));
    return { request, step, before, shown, hold };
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

  /** `ops` as the changes the engine takes them in. */
  const inParts = (index: FieldIndex, ops: readonly ChangeOp[], asked: readonly ChangeOp[] = []) =>
    partsOf(index, ops, { max: ctx.doc.maxChangeOps, asked, mayFill: rights.mayFill });

  /** Stage ops nobody undoes: what the form works out for itself. */
  const stageUnrecorded = (label: ChangeLabel, ops: readonly ChangeOp[]): void => {
    for (const part of inParts(fields.view(), ops)) {
      ctx.changes.stage({ label, ops: part, history: false });
    }
  };

  /** The changes sent that have the scripts' ops beside the user's. */
  const carried = new WeakMap<PendingChange, Carried>();
  /** Those the engine hasn't answered yet. */
  const waiting = new Set<Carried>();

  /** Note which of a sent change's ops are the user's, when it has the scripts' too. */
  const carries = (
    begun: Begun,
    change: PendingChange,
    ops: readonly ChangeOp[],
    base: FieldIndex,
  ): void => {
    const own = ownPartOf(base, ops, begun.request.ops);
    if (!own) return;
    const part: Carried = { begun, base, own, newer: new Set() };
    carried.set(change, part);
    waiting.add(part);
  };

  /**
   * The engine refused what the scripts made: the user's own ops go in its place. They go after
   * the newer edits, whether those are answered or not, so what those wrote over stays out.
   */
  const sendOwn = (refused: PendingChange, part: Carried, error: PluginError): void => {
    const { begun, base } = part;
    // An open hold is sent before anything staged now.
    const holds = ctx.changes.listPending().filter((change) => change.held);
    const own = withoutWrittenOver(
      fields.view(),
      part.own,
      [...part.newer, ...holds].flatMap((change) => change.shows),
    );
    part.instead = null;
    if (own.length > 0) {
      const undo = undoLookOf(base, own);
      part.instead = ctx.changes.stage({ label: refused.label, ops: own, undo, merge: begun.step });
      carries(begun, part.instead, own, base);
    }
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
      begun.request.startedBy,
    );
  };

  /** Step 3: the fill with all its ops, sent. */
  const send = (begun: Begun, ops: readonly ChangeOp[], script: FormScriptResult | null): Sent => {
    const { request, step, hold } = begun;
    if (ops.length === 0) {
      hold?.cancel();
      return { script, changes: [], after: fields.view() };
    }
    cursor.hides(ops, request.startedBy);
    // Something sent the hold with the user's ops while the scripts ran (another plugin's
    // change, a download): the rest goes after it.
    const early = sentEarly(begun) ? hold!.change! : null;
    const rest = early
      ? ops.filter((op) => !early.shows.some((shown) => sameOp(shown as ChangeOp, op)))
      : ops;
    const changes = early ? [early] : [];
    if (rest.length === 0) return { script, changes, after: fields.view() };

    let base = early ? fields.view() : baseOf(begun);
    const label = labelOf(request, base, rest);
    for (const part of inParts(base, rest, request.ops)) {
      const undo = undoLookOf(base, part);
      let change: PendingChange;
      if (hold?.open) {
        hold.set(part, undo);
        change = hold.send()!;
      } else {
        change = ctx.changes.stage({ label, ops: part, undo, merge: step });
      }
      carries(begun, change, part, base);
      changes.push(change);
      base = part.reduce(predictFormOp, base);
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
    stageUnrecorded(labelOf(request, before, ops), ops);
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
    stageUnrecorded(RECALCULATE_LABEL, ops);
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
            stageUnrecorded(SCRIPTS_LABEL, formEffectOps(script.bootEffects));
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

  /**
   * Whether a change left something to undo, or the change that went in its place did. Rejects
   * when the engine didn't write what it has of the user's.
   */
  const undoable = async (change: PendingChange): Promise<boolean> => {
    try {
      return (await change.result).meta.undoable;
    } catch (error) {
      const part = carried.get(change);
      if (part?.instead) return undoable(part.instead);
      if (part?.instead === null || part?.own.length === 0) return false;
      throw toPluginError('form', error);
    }
  };

  /** What a sent fill did, once the engine answered. */
  const answered = async (begun: Begun, sent: Sent): Promise<FillOutcome> => {
    const { script } = sent;
    const { ops } = begun.request;
    const scripted = sent.scripted ?? script !== null;
    const reported = {
      scripted,
      uiEffects: script?.uiEffects ?? [],
      diagnostics: script?.diagnostics ?? [],
    };
    const refused = new Map<ChangeOp, PluginError>();
    const outcome = (status: FormCommitResult['status']): FillOutcome => ({
      result: {
        status,
        ...reported,
        ...(status === 'failed' && script?.error ? { error: script.error } : {}),
      },
      before: begun.before,
      after: sent.after,
      refused,
    });
    if (script?.status === 'failed') return outcome('failed');
    if (script?.status === 'rejected') return outcome('rejected');

    let applied = false;
    let failure: PluginError | null = null;
    for (const change of sent.changes) {
      try {
        applied = (await undoable(change)) || applied;
      } catch (error) {
        failure ??= error as PluginError;
        for (const op of ops) if (change.shows.includes(op)) refused.set(op, error as PluginError);
      }
    }
    // A batch that was written in part says which of it wasn't; any other fill is refused.
    if (failure && (refused.size === 0 || refused.size === ops.length)) throw failure;
    return outcome(applied ? 'applied' : 'unchanged');
  };

  /**
   * Fill the form in: shown at once, sent when its turn comes; resolves once the engine
   * answered. A fill the engine refuses rejects; one it took a part of says what it refused.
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
  ctx.changes.onStaged((change) => {
    for (const part of waiting) part.newer.add(change);
  });
  ctx.changes.onSettled((settled) => {
    const part = carried.get(settled.change);
    if (part) waiting.delete(part);
    if (settled.status !== 'refused') return;
    for (const other of waiting) other.newer.delete(settled.change);
    if (settled.change.undoOf !== null) return;
    if (part && isRefusal(settled.error)) sendOwn(settled.change, part, settled.error);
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
