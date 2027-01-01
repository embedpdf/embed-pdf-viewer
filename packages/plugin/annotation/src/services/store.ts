/**
 * The store: the two doors every change goes through, and one path behind them.
 *
 *   commit(message)                       a gesture or a selection verb
 *     → update(model, message)            the core: next session, change set, effects
 *     → op builders                       each effect becomes the engine's ops
 *
 *   apply(changes)                        a change stated in code (the API, comments, links…)
 *     → each change checked by the engine's own rules, as its op
 *
 *   → ctx.changes.stage(…)                one door, one change: the view shows it at once
 *                                         (the records mirror predicts it), and the queue
 *                                         sends it after everything staged before it
 *
 * A change leaves the view once the engine answered: applied, the records
 * hold it; refused, the view shows the engine's records again. New records
 * are named by the object numbers they take, so a record keeps its key from
 * its first frame, and a later change to it is simply staged after its create.
 *
 * A lent record (a form widget in design mode, services/lending.ts) is
 * edited like any other, and its effects become its lender's ops in the same
 * change: a drag of two fields and a stamp is one change. Changes stated in
 * code keep to this plugin's own records, except a reorder, which reorders
 * lent records through their lender in the same change.
 *
 * The model it hands out is the view's (read/view.ts).
 */
import {
  PluginError,
  toPluginError,
  toPluginErrorInfo,
  type ChangeLabel,
  type HeldChange,
  type HoldOptions,
  type Mirror,
  type PendingChange,
} from '@embedpdf/core';
import {
  creationDraftAnchor,
  dropsWaitingInk,
  type Effect,
  type Id,
  type Message,
  type Model,
  newRecordsAtMost,
  refOf,
  update,
  type UpdateResult,
} from '@embedpdf/core-annotation';
import {
  annotationKey,
  type Annotation,
  type AnnotationDraft,
  type AnnotationPatch,
  type AnnotationPosition,
  type AnnotationRef,
  type AnnotationResources,
  type ChangeOp,
  type ChangeResult,
  type PageRef,
} from '@embedpdf/engine-core/runtime';

import type { AnnotationContext } from './context';
import type { CopySources } from './copy-sources';
import type { AnnotationEvents } from './events';
import { ownReorder, refuseLent, type Lending } from './lending';
import { createObjectNumbers } from './object-numbers';
import { createSelectionHistory } from './selection-history';
import {
  checkedCopyOf,
  checkedOpOf,
  idsOf,
  labelOf,
  modelAfter,
  modelOver,
  numbersFor,
  withFollowUps,
  withoutCoveredDeletes,
  type FollowUp,
} from './staging';
import { withSession } from '../model';
import type { View } from '../read/view';
import { predictRecords, undoOf, type AnnotationRecords, type CopyOf } from '../sync/records';

/**
 * Turns one kind of effect into the engine's ops, reading the records it
 * names from `model`, the message's result (a record it deleted is in
 * `before`). Registered by the area that owns the kind; one that writes
 * nothing (a captured drawing) returns nothing. A create it adds without an
 * object number gets one from the store.
 */
export type OpBuilder<K extends Effect['type']> = (
  effect: Extract<Effect, { type: K }>,
  model: Model,
  before: Model,
) => readonly ChangeOp[] | void;

/** How a change the store staged settled. Never a rejection: a refusal is data. */
export interface Written {
  /** The engine's refusal, with the records the change named; empty when it applied or wrote nothing. */
  readonly failed: readonly { readonly ids: readonly Id[]; readonly error: PluginError }[];
  /** What the engine answered, one item per op; `null` when it was refused or wrote nothing. */
  readonly result: ChangeResult | null;
}

/** What committing a message started. */
export interface Commit {
  readonly effects: readonly Effect[];
  /** Settles when the engine answered the message's change. */
  readonly written: Promise<Written>;
}

/**
 * A change stated in code, in the engine's own terms. A create takes an
 * object number, its record is keyed by it, and a later change in the same
 * call can name it. So does each copy a `copy` makes.
 */
export type StoreChange =
  | {
      readonly type: 'create';
      readonly page: PageRef;
      readonly draft: AnnotationDraft;
      readonly resources?: AnnotationResources;
    }
  | {
      readonly type: 'update';
      readonly ref: AnnotationRef;
      readonly patch: AnnotationPatch;
      readonly resources?: AnnotationResources;
    }
  | { readonly type: 'delete'; readonly ref: AnnotationRef }
  /** Drawing order: the annotations go together to `position` among the page's others. */
  | {
      readonly type: 'reorder';
      readonly page: PageRef;
      readonly refs: readonly AnnotationRef[];
      readonly position: AnnotationPosition;
    }
  /**
   * Copies of these annotations, which the engine makes in one op: moved by
   * `offset`, on `page` when one is named. `along` is copied after them
   * (an annotation's attached link), and its copies aren't among the records
   * the change names.
   */
  | {
      readonly type: 'copy';
      readonly refs: readonly AnnotationRef[];
      readonly along?: readonly AnnotationRef[];
      readonly page?: PageRef;
      readonly offset?: { readonly x: number; readonly y: number };
    };

export interface ApplyOptions {
  readonly select?: boolean;
  /**
   * What the change does to lent records, worked out by their lender (the
   * copies of a form's widgets): its ops join the change after this
   * plugin's, and `ids` are the records they make, named with the rest.
   */
  readonly lent?: { readonly ops: readonly ChangeOp[]; readonly ids: readonly Id[] };
  /** What the change is called, when its ops alone don't say (`labelOf`). */
  readonly label?: ChangeLabel;
  /** `false`: not a step of the history, as for what an app changes by itself. */
  readonly history?: false;
}

/**
 * What applying stated changes started: the records the changes name, in
 * order. One per change, except a copy, which names the copy of each
 * annotation in its `refs`.
 */
export interface Applied {
  readonly ids: readonly Id[];
  /** Settles when the engine answered. */
  readonly written: Promise<AppliedOutcome>;
}

/** How stated changes settled, and what the engine wrote for each. */
export interface AppliedOutcome extends Written {
  /**
   * The annotation each create or update left, as the engine read it back, in
   * the order of the changes. `null` for a delete, a reorder, a copy (its
   * copies are in `result`), a change with nothing to write, and a refused one.
   */
  readonly annotations: readonly (Annotation | null)[];
}

/**
 * A change still being made, as typing is: every commit into it replaces its
 * ops, and nothing is sent until it is (after a pause), or until anything
 * else is staged.
 */
export interface StoreHold {
  /** Whether a commit can still go into it. Once it was sent, typing goes on in a new one. */
  readonly open: boolean;
  send(): void;
  cancel(): void;
}

export interface AnnotationStore {
  /** The current model: what every read and gesture works on. */
  model(): Model;
  /**
   * Run one message through the core and stage its change: it shows at once
   * and is sent in turn. Throws, before anything shows, for a message the
   * engine would refuse (a `rect` with a new shape), as `apply` does.
   * `adjust` changes the core's result before it shows: a tool's
   * `afterCreate` decides whether what it just made is selected
   * (write/after-create.ts). `into` makes the message part of a change still
   * being made (typing).
   *
   * A message that may create needs object numbers. When the document's pool
   * has none left (rare: it refills as it goes), the message runs once it
   * has; its commit then reports no effects, and `written` settles after it ran.
   *
   * An ink drawing that waits for its next stroke is finished work held in
   * the draft. A message that would take its place runs after the drawing
   * became an annotation (`onWaitingInk`); only `cancel` drops it.
   */
  commit(
    message: Message,
    options?: { adjust?: (result: UpdateResult) => UpdateResult; into?: StoreHold },
  ): Commit;
  /**
   * Show changes stated in code at once, as one change, exactly like a
   * gesture's. Throws, before anything shows, for a change the engine refuses
   * without its schemas (`resolveAnnotationPatch`), a record the view doesn't
   * have, or, when the document's pool is
   * out of object numbers, a create or a copy (`applyWhenNumbered` waits for
   * them). `select`: the records it names are selected as they show: at
   * once, or, for one that shows only when the engine answers, then.
   */
  apply(changes: readonly StoreChange[], options?: ApplyOptions): Applied;
  /** `apply`, once the object numbers its creates and copies take are there: at once, in this call, when they are. */
  applyWhenNumbered(changes: readonly StoreChange[], options?: ApplyOptions): Promise<Applied>;
  /**
   * A change that later commits go into (`commit(…, { into })`); its label names it in history,
   * and consecutive holds with the same `merge` key are one step of it.
   */
  hold(label: ChangeLabel, options?: HoldOptions): StoreHold;
  /** Claim the ops of one kind of effect (one builder per kind; last wins). */
  onEffect<K extends Effect['type']>(kind: K, build: OpBuilder<K>): void;
  /** Claim what follows an update (one; last wins). */
  onUpdate(followUp: FollowUp): void;
  /**
   * Claim what makes an ink drawing that waits for its next stroke an
   * annotation (one; last wins). `commit` calls it before a message that
   * would take the drawing's place in the draft, so the strokes are kept.
   */
  onWaitingInk(finish: () => void): void;
  /** Resolves once every change staged so far has its answer. */
  whenWritten(): Promise<void>;
}

/** The refs behind a list of model ids. */
export const refsOfIn = (model: Model, ids: readonly Id[]): AnnotationRef[] =>
  ids.map((id) => refOf(model.byId[id])).filter((ref): ref is AnnotationRef => ref != null);

const sameIds = (left: readonly Id[], right: readonly Id[]): boolean =>
  left === right || (left.length === right.length && left.every((id, i) => id === right[i]));

const NOTHING_WRITTEN: Written = { failed: [], result: null };

const noNumbers = (): PluginError =>
  new PluginError(
    'not-ready',
    'annotation',
    'the document holds no object number for a new annotation right now',
  );

export function createStore(
  ctx: Pick<AnnotationContext, 'state' | 'changes' | 'doc' | 'watch'>,
  view: View,
  records: Pick<Mirror<AnnotationRecords>, 'view'>,
  events: AnnotationEvents,
  lending: Pick<Lending, 'lender' | 'owns'>,
  copySources: Pick<CopySources, 'note'>,
): AnnotationStore {
  let followUp: FollowUp | null = null;
  let finishWaitingInk: (() => void) | null = null;
  // Keyed by effect type, so a builder only ever receives effects of its own kind.
  const builders = new Map<
    Effect['type'],
    (effect: Effect, model: Model, before: Model) => readonly ChangeOp[] | void
  >();
  const model = view.model;

  /** The changes this plugin staged that the engine hasn't answered: their refusals are reported. */
  const mine = new Set<string>();
  ctx.changes.onSettled((settled) => {
    if (!mine.delete(settled.change.opId) || settled.status !== 'refused') return;
    if (settled.error.code === 'operation-cancelled' || settled.error.code === 'instance-closed') {
      return;
    }
    const refs = settled.change.shows.flatMap((op) =>
      op.type === 'annotations.create' && op.objectNumber !== undefined
        ? [{ kind: 'objectNumber' as const, page: op.page, objectNumber: op.objectNumber }]
        : op.type === 'annotations.update' || op.type === 'annotations.delete'
          ? [op.ref]
          : op.type === 'annotations.copy'
            ? [...op.refs]
            : op.type === 'forms.updateWidget' || op.type === 'forms.deleteWidget'
              ? [op.widget]
              : op.type === 'annotations.reorder'
                ? [...op.refs]
                : op.type === 'forms.reorderWidgets'
                  ? [...op.widgets]
                  : [],
    );
    events.writeFailed.emit({ refs, error: toPluginErrorInfo(settled.error) });
  });

  /** How a staged change settles, for the records it names. */
  const writtenOf = (change: PendingChange, ids: readonly Id[]): Promise<Written> =>
    change.result.then(
      (result): Written => ({ failed: [], result }),
      (error: unknown): Written => ({
        failed: [{ ids, error: toPluginError('annotation', error) }],
        result: null,
      }),
    );

  /**
   * Stage this plugin's ops and its lender's as one change. Undoing it undoes
   * the lent ops first: they come last.
   */
  const stage = (
    ops: readonly ChangeOp[],
    before: AnnotationRecords,
    lent: readonly ChangeOp[] = [],
    label?: ChangeLabel,
    history?: false,
  ): PendingChange => {
    const all = [...ops, ...lent];
    const undo = [
      ...(lent.length ? (lending.lender()?.undoOf(lent) ?? []) : []),
      ...undoOf(before, ops),
    ];
    const change = ctx.changes.stage({
      label: label ?? labelOf(all),
      ops: all,
      undo,
      ...(history === false ? { history } : {}),
    });
    mine.add(change.opId);
    return change;
  };

  const numbers = createObjectNumbers(ctx);
  const selections = createSelectionHistory(ctx, { model, commit: (message) => commit(message) });

  /* ── the doors ───────────────────────────────────────────────────────── */

  /** A change being made, and the records from before its first commit (what undoing it brings back). */
  interface Hold extends StoreHold {
    readonly held: HeldChange;
    base: AnnotationRecords | null;
  }

  const hold = (label: ChangeLabel, options?: HoldOptions): StoreHold => {
    const held = ctx.changes.hold(label, options);
    const entry: Hold = {
      held,
      base: null,
      get open() {
        return held.open;
      },
      send: () => void held.send(),
      cancel: () => {
        if (held.change) mine.delete(held.change.opId);
        held.cancel();
      },
    };
    return entry;
  };

  const commit: AnnotationStore['commit'] = (message, options = {}) => {
    const needed = newRecordsAtMost(message);
    if (needed > 0 && !numbers.hold(needed)) return commitWhenNumbered(message, options, needed);
    const before = model();
    // A message the engine would refuse (a `rect` with a new shape) throws
    // before anything shows, as a stated change does.
    let result: UpdateResult;
    try {
      result = update(before, message);
    } catch (error) {
      throw toPluginError('annotation', error);
    }
    if (finishWaitingInk && dropsWaitingInk(before, result.session, message)) {
      finishWaitingInk();
      // The drawing is an annotation now: the message runs on that model. When
      // its create still waits for an object number, the message goes ahead.
      if (model().draft !== before.draft) return commit(message, options);
    }
    if (options.adjust) result = options.adjust(result);
    const after = modelAfter(before, result);
    const shown = records.view();
    // A lent record's effects are its lender's to write.
    const lender = lending.lender();
    const isLent = (effect: Effect): boolean =>
      lender !== null && 'id' in effect && lending.owns(effect.id);
    const lentEffects = result.effects.filter(isLent);
    const built = withFollowUps(
      result.effects
        .filter((effect) => !isLent(effect))
        .flatMap((effect) => builders.get(effect.type)?.(effect, after, before) ?? []),
      followUp,
      after,
    );
    const lent = lentEffects.length && lender ? lender.opsOf(lentEffects, after, before) : [];
    const named = numbers.named(built, result.session.objectNumbers);
    const ops = withoutCoveredDeletes(shown, named.ops);
    if (named.held !== result.session.objectNumbers) {
      result = { ...result, session: { ...result.session, objectNumbers: named.held } };
    }
    let written = Promise.resolve(NOTHING_WRITTEN);
    if (lent.length && !options.into) {
      const change = stage(ops, shown, lent);
      selections.remember(change.opId, before.selected, result.session.selected);
      written = writtenOf(change, idsOf([...ops, ...lent]));
    } else if (ops.length) {
      const into = options.into as Hold | undefined;
      if (into) {
        // Typing: the change keeps its place, its ops are the latest, and
        // undoing it brings back what was there before its first keystroke.
        into.base ??= shown;
        into.held.set(ops, undoOf(into.base, ops));
        const change = into.held.change;
        if (change) {
          mine.add(change.opId);
          selections.remember(change.opId, before.selected, result.session.selected);
          written = writtenOf(change, idsOf(ops));
        }
      } else {
        const change = stage(ops, shown);
        selections.remember(change.opId, before.selected, result.session.selected);
        written = writtenOf(change, idsOf(ops));
      }
    }
    // The records this message drew live render live from now on.
    const vector = result.change.put
      .filter((record) => record.source === 'vector')
      .map((record) => record.id);
    ctx.state.update(withSession, result.session, vector);
    return { effects: result.effects, written };
  };

  /** A message that may create, run once the pool has the numbers it needs. */
  const commitWhenNumbered = (
    message: Message,
    options: Parameters<AnnotationStore['commit']>[1],
    needed: number,
  ): Commit => {
    // A gesture that moved on meanwhile (another press) made nothing to finish.
    const draft = model().draft;
    const written = ctx.changes.reserveObjectNumbers(needed).then(
      () => (model().draft === draft ? commit(message, options).written : NOTHING_WRITTEN),
      (error: unknown): Written => ({
        failed: [{ ids: [], error: toPluginError('annotation', error) }],
        result: null,
      }),
    );
    return { effects: [], written };
  };

  const apply: AnnotationStore['apply'] = (changes, options = {}) => {
    // Everything is worked out before anything shows: one refused change
    // stages none. Each change is worked out against the ones before it, as
    // the engine will apply them.
    const shown = records.view();
    const needed = numbersFor(changes);
    const taken = needed ? numbers.take(needed) : [];
    if (!taken) throw noNumbers();
    const ops: ChangeOp[] = [];
    /** Lent records reordered: their lender's ops, last in the change. */
    const lent: ChangeOp[] = [];
    /** Where each change's op is among `ops`, or -1 for a change that writes nothing. */
    const opIndex: number[] = [];
    const ids: Id[] = [];
    const vector: Id[] = [];
    /** The copies the change makes, each with the annotation it copies. */
    const copied: CopyOf[] = [];
    let current = shown;
    try {
      for (const stated of changes) {
        if (stated.type === 'update' || stated.type === 'delete') refuseLent(lending, stated.ref);
        if (stated.type === 'copy') {
          // A lent record is its lender's to copy.
          for (const ref of [...stated.refs, ...(stated.along ?? [])]) refuseLent(lending, ref);
          const copy = checkedCopyOf(stated, current, taken);
          ids.push(...copy.ids);
          opIndex.push(ops.length);
          ops.push(copy.op);
          vector.push(...copy.live);
          copied.push(...copy.copies);
          current = predictRecords(current, copy.op);
          continue;
        }
        const change = stated.type === 'reorder' ? ownReorder(lending, stated, lent) : stated;
        if (!change) {
          ids.push(annotationKey((stated as Extract<StoreChange, { type: 'reorder' }>).refs[0]!));
          opIndex.push(-1);
          continue;
        }
        const op = checkedOpOf(change, current, taken, (id) => model().byId[id]);
        ids.push(op.id);
        opIndex.push(op.op ? ops.length : -1);
        if (!op.op) continue;
        ops.push(op.op);
        if (op.live) vector.push(op.id);
        current = predictRecords(current, op.op);
      }
    } catch (error) {
      throw toPluginError('annotation', error);
    }
    if (options.lent) {
      lent.push(...options.lent.ops);
      ids.push(...options.lent.ids);
    }
    if (!ops.length && !lent.length) {
      return {
        ids,
        written: Promise.resolve({ ...NOTHING_WRITTEN, annotations: changes.map(() => null) }),
      };
    }
    // What follows each update joins the change, after the ops stated (the
    // answer's items stay in the order of the changes).
    const following = numbers.named(
      withFollowUps(ops, followUp, modelOver(model(), shown, current)).filter(
        (op) => !ops.includes(op),
      ),
      ctx.state.get().session.objectNumbers,
    );
    if (following.held !== ctx.state.get().session.objectNumbers) {
      ctx.state.update((state) => ({
        ...state,
        session: { ...state.session, objectNumbers: following.held },
      }));
    }
    const selected = model().selected;
    // Before the copies show: a view reads their picture source as soon as they do.
    copySources.note(copied);
    const change = stage(
      withoutCoveredDeletes(shown, [...ops, ...following.ops]),
      shown,
      lent,
      options.label,
      options.history,
    );
    selections.remember(change.opId, selected, options.select ? ids : selected);
    if (vector.length) ctx.state.update(withSession, ctx.state.get().session, vector);
    if (options.select) {
      commit({ type: 'select', ids });
      // A record that only shows once the engine answered (a copy the view
      // can't read beforehand) is selected then, with the others, unless
      // the selection moved on meanwhile.
      if (ids.some((id) => !(id in model().byId))) {
        const staged = model().selected;
        const selectLate = (): void => {
          if (sameIds(model().selected, staged)) commit({ type: 'select', ids });
        };
        void change.result.then(selectLate, () => {});
      }
    }
    const written = writtenOf(change, idsOf([...ops, ...lent])).then(
      (outcome): AppliedOutcome => ({
        ...outcome,
        annotations: opIndex.map((index) => {
          const item = index < 0 ? undefined : outcome.result?.items[index];
          return item && 'annotation' in item ? (item.annotation as Annotation) : null;
        }),
      }),
    );
    return { ids, written };
  };

  const applyWhenNumbered: AnnotationStore['applyWhenNumbered'] = async (changes, options) => {
    const needed = numbersFor(changes);
    while (!numbers.hold(needed)) await ctx.changes.reserveObjectNumbers(needed);
    return apply(changes, options);
  };

  // Session references follow the view. A record that left the view (deleted
  // elsewhere, a refused create, a page read again) leaves the selection, the
  // hover and the text editor, and a gesture on it ends.
  ctx.watch(view.view, (next, previous) => {
    const gone = previous.order.filter((id) => !(id in next.byId));
    if (gone.length) commit({ type: 'forget', ids: gone });
  });

  // The selection, draft and editing events, derived from each change of the
  // model's session (a record leaving the view changes the session too, via `forget`).
  let announced = model();
  ctx.state.onChange((change) => {
    // Render preferences can change on every event in a burst. The last
    // announced model keeps the refs even after a selected record disappears.
    if (change.previous.session === change.next.session) return;
    const next = model();
    const previous = announced;
    announced = next;
    if (!sameIds(previous.selected, next.selected)) {
      events.selectionChanged.emit({
        refs: refsOfIn(next, next.selected),
        previousRefs: refsOfIn(previous, previous.selected),
      });
    }
    if (previous.draft !== next.draft)
      events.draftChanged.emit({ draft: creationDraftAnchor(next) });
    if (previous.editing !== next.editing) {
      events.editingChanged.emit({
        ref: next.editing ? refOf(next.byId[next.editing]) : null,
      });
    }
    if (previous.hovered !== next.hovered) {
      events.hoverChanged.emit({
        ref: next.hovered ? refOf(next.byId[next.hovered]) : null,
      });
    }
  });

  return {
    model,
    commit,
    apply,
    applyWhenNumbered,
    hold,
    onUpdate: (next) => {
      followUp = next;
    },
    onWaitingInk: (finish) => {
      finishWaitingInk = finish;
    },
    onEffect: (kind, build) => {
      builders.set(kind, (effect, current, before) =>
        build(effect as Extract<Effect, { type: typeof kind }>, current, before),
      );
    },
    whenWritten: () => ctx.changes.whenSettled(),
  };
}
