/**
 * What an apply does: which records the document shows, which wait, and
 * the writes that get it there. An annotation is in the document only
 * while what it links to is: a reply waits for its parent, a popup for the
 * annotation it shows, and a delete takes what links to the deleted
 * annotation with it, to wait for it. So devices that hold the same records
 * show the same annotations, in whatever order the records came.
 *
 * Nothing here touches a document: it is read through a
 * {@link SyncDocumentView}, with the writes so far kept on top, and the
 * writes are returned for an engine to make, with the state after them.
 */
import { decodeSyncKey, encodeSyncKey } from './key';
import { orderFor, type SyncOrder } from './ordering';
import { syncOwnerOf } from './owner';
import { problemOf, syncLinksOf } from './recordChecks';
import { compareSyncRevisions, FILE_REVISION, isLaterRevision } from './revision';
import { assertSyncAuthor, checkSyncRecord, type SyncAuthorContext } from './rights';
import type {
  SyncDocumentView,
  SyncShown,
  SyncState,
  SyncUnconfirmedRecord,
  WaitingUsage,
} from './state';
import type {
  SyncAnnotation,
  SyncApplyResult,
  SyncDrop,
  SyncExisting,
  SyncKey,
  SyncRecord,
  SyncRevision,
} from './types';
import { accountForWaiting, type WaitTrial, type WaitingChanges } from './waiting';
import { semanticEqual } from '../annotation/appearance';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import {
  DEFAULT_BUNDLE_LIMITS,
  manifestBytesOf,
  type BundleLimits,
} from '../transfer/bundleLimits';

/**
 * One write a plan asks of the engine. None is a local change: each
 * restores the record's attribution, keeps no undo, and is published as
 * another session's.
 *
 * - `create`, `update`: the record's state, under its key. Its `/NM` is the
 *   record's `nm`, which need not be the key's name.
 * - `revert`: the annotation as the file as opened holds it.
 * - `remove`: the annotation and what links to it (`members`, the
 *   annotation first), which the engine deletes with it today. They wait.
 */
export type SyncWrite =
  | { readonly type: 'create'; readonly record: SyncRecord }
  | { readonly type: 'update'; readonly record: SyncRecord }
  | { readonly type: 'revert'; readonly record: SyncRecord }
  | { readonly type: 'remove'; readonly key: SyncKey; readonly members: readonly SyncKey[] };

/** The writes of one apply, in order, and the state once they are made. */
export interface SyncPlan {
  readonly writes: readonly SyncWrite[];
  /** Final records to install, including stamped writes and waiting children.
   * A null entry forgets a refused creation. A delete is a record with null data. */
  readonly accepted: ReadonlyMap<string, SyncRecord | null>;
  /** Changed waiting keys only. Null releases a key. An empty set releases a link. */
  readonly waiting: ReadonlyMap<string, SyncRecord | null>;
  readonly waitingByLink: ReadonlyMap<string, ReadonlySet<string>>;
  /** Changed candidates only. An empty list clears the key. */
  readonly unconfirmed: ReadonlyMap<string, readonly SyncUnconfirmedRecord[]>;
  readonly capacity?: WaitingChanges;
  readonly pending: Pick<SyncState, 'waitingCount' | 'server' | 'waitingBytes'>;
  readonly result: SyncApplyResult;
}

export interface SyncTables {
  readonly records: Map<string, SyncRecord>;
  readonly waiting: Map<string, SyncRecord>;
  readonly waitingByLink: Map<string, ReadonlySet<string>>;
  readonly unconfirmed: Map<string, readonly SyncUnconfirmedRecord[]>;
  readonly unresolved: Map<string, boolean>;
  readonly waitingUsage: Map<string, WaitingUsage>;
  readonly waitingReferences: Map<string, number>;
}

/**
 * Install a plan in the caller's transaction. Store a private copy of each
 * accepted record because inline callers still own the submitted values.
 * The waiting index points at those same copies.
 */
export function commitSyncPlan(tables: SyncTables, plan: SyncPlan): SyncState {
  const { records, waiting, waitingByLink } = tables;
  for (const [key, record] of plan.accepted) {
    if (record) records.set(key, structuredClone(record));
    else records.delete(key);
  }
  for (const [key, record] of plan.waiting) {
    if (record) waiting.set(key, records.get(key)!);
    else waiting.delete(key);
  }
  for (const [key, links] of plan.waitingByLink) {
    if (links.size) waitingByLink.set(key, links);
    else waitingByLink.delete(key);
  }
  // Clone the changed lists together so candidates keep one private copy of their author.
  for (const [key, candidates] of structuredClone([...plan.unconfirmed])) {
    if (candidates.length) tables.unconfirmed.set(key, candidates);
    else tables.unconfirmed.delete(key);
  }
  if (plan.capacity) {
    for (const [key, missing] of plan.capacity.unresolved) {
      if (missing) tables.unresolved.set(key, true);
      else tables.unresolved.delete(key);
    }
    for (const [key, usage] of plan.capacity.usage) {
      if (usage.items) tables.waitingUsage.set(key, usage);
      else tables.waitingUsage.delete(key);
    }
    for (const [key, count] of plan.capacity.references) {
      if (count) tables.waitingReferences.set(key, count);
      else tables.waitingReferences.delete(key);
    }
  }
  return { ...plan.pending, ...tables };
}

export interface SyncApplyInput {
  readonly state: SyncState;
  readonly records: readonly SyncRecord[];
  readonly document: SyncDocumentView;
  /**
   * Check each record as this author's write; the author needs a user id.
   * Left out, the records are trusted.
   */
  readonly author?: SyncAuthorContext;
  readonly limits?: BundleLimits;
}

/**
 * Plan applying `records` from elsewhere. A record replaces what the
 * device has for its key only when it is later; it is then shown when
 * what it links to is, and waits otherwise. An annotation has one popup:
 * one that came with the file stands before any other, then the one whose
 * key string sorts first, and the others wait. Records for an annotation
 * with an unanswered local write are kept aside.
 *
 * `PayloadTooLarge` when there are more records than `limits.items`.
 * A checked input with no room to wait is dropped as `waiting-full`. An invalid or
 * unauthorized record is dropped with a reason. An author without a user
 * id is refused with `InvalidArg`.
 */
export function planSyncApply(input: SyncApplyInput): SyncPlan {
  const limits = input.limits ?? DEFAULT_BUNDLE_LIMITS;
  if (input.records.length > limits.items) {
    throw new EngineError(
      EngineErrorCode.PayloadTooLarge,
      `the sync change is past its items limit: ${input.records.length} > ${limits.items}`,
      { details: { limit: 'items', max: limits.items, value: input.records.length } },
    );
  }
  if (input.author) assertSyncAuthor(input.author);
  const refused = new Set<SyncRecord>();
  const checked = input.author && new Set(input.records);
  for (;;) {
    const planner = new SyncPlanner(input.state, input.document);
    for (const record of input.records) {
      if (!refused.has(record)) planner.receive(record, input.author);
      // Checkpoint replay sees the same confirmed sequence without transfer
      // boundaries. Give ready replies their place at the same point here.
      if (input.state.server) planner.release();
    }
    const { plan, excess, alternatives } = accountForWaiting(
      input.state,
      input.document,
      planner.finish(),
      checked,
      input.limits,
    );
    if (!excess.length) {
      if (!refused.size) return plan;
      const dropped = [...plan.result.dropped];
      for (const record of input.records) {
        if (refused.delete(record)) dropped.push({ record, reason: 'waiting-full' });
      }
      return { ...plan, result: { ...plan.result, dropped } };
    }
    const earlier = new Map<string, SyncRecord[]>();
    for (const row of plan.result.superseded) {
      const key = encodeSyncKey(row.key);
      let revisions = earlier.get(key);
      if (!revisions) earlier.set(key, (revisions = []));
      revisions.push(row);
    }
    const trials = new Map<SyncRecord, WaitTrial>();
    for (const record of independentRefusals(input, plan, excess, earlier)) {
      refused.add(record);
      const key = encodeSyncKey(record.key);
      const revisions = earlier.get(key);
      // Other refusals may free space or put a parent back. Settle them
      // before pricing older revisions against the remaining batch.
      if (
        excess.length === 1 &&
        revisions &&
        plan.waiting.get(key) &&
        !input.state.unconfirmed.has(key)
      ) {
        olderWaits(input, plan, record, revisions, trials);
      }
    }
    if (trials.size && alternatives) {
      const fits = alternatives(trials);
      const viable = new Set<SyncRecord>();
      for (const [row, { latest }] of trials) {
        if (fits.has(row)) viable.add(latest);
        if (!viable.has(latest)) refused.add(row);
      }
    }
  }
}

/**
 * Restore a parent first only if it can change the placement or allowance of
 * a child. Reverting a chain of hidden edits to equally hidden replies does
 * neither. A previous link that the batch changes may itself become visible.
 */
function independentRefusals(
  { state, document }: SyncApplyInput,
  plan: SyncPlan,
  excess: SyncRecord[],
  earlier: ReadonlyMap<string, SyncRecord[]>,
): SyncRecord[] {
  const changed = new Set<string>();
  const stable = new Set<string>();
  const missing = (key: string) => plan.capacity?.unresolved.get(key) ?? state.unresolved.has(key);
  for (const row of excess) {
    const key = encodeSyncKey(row.key);
    const prior = state.waiting.get(key);
    if (earlier.has(key)) changed.add(key);
    else if (prior) {
      if (
        prior.data!.subtype === 'popup' ||
        (missing(key) && prior.data!.modifiedBy !== plan.waiting.get(key)?.data?.modifiedBy) ||
        state.unresolved.has(key) !== missing(key)
      )
        changed.add(key);
      else stable.add(key);
    } else if (state.records.has(key) || document.cameWithFile(key) || !missing(key)) {
      changed.add(key);
    }
  }
  // Follow the old links through the replies that would be restored. An
  // old target edited elsewhere in the batch can release an entire thread.
  const affected = new Set<string>();
  for (const key of stable) {
    for (const parent of syncLinksOf(state.waiting.get(key)!.data!)) {
      if (!stable.has(parent) && (plan.accepted.has(parent) || plan.waiting.has(parent)))
        affected.add(key);
    }
  }
  for (const key of affected) {
    changed.add(key);
    for (const child of state.waitingByLink.get(key) ?? [])
      if (stable.has(child)) affected.add(child);
  }
  for (const key of changed) {
    const children = plan.waitingByLink.get(key) ?? state.waitingByLink.get(key);
    if (children) for (const child of children) changed.add(child);
  }
  const roots = excess.filter(
    (row) => !row.data || !syncLinksOf(row.data).some((link) => changed.has(link)),
  );
  return roots.length ? roots : excess;
}

/** When the newest revision cannot wait, try its predecessors at the same
 * key without replaying the other keys. Stop at a viable revision, a change
 * of ownership or any link whose placement depends on the batch. */
function olderWaits(
  { state, document, author }: SyncApplyInput,
  plan: SyncPlan,
  latest: SyncRecord,
  revisions: SyncRecord[],
  trials: Map<SyncRecord, WaitTrial>,
): void {
  const key = encodeSyncKey(latest.key);
  const prior = state.records.get(key);
  const data = prior?.data ?? document.shownOf(key)?.data;
  const owner = data ? syncOwnerOf(data) : prior?.owner;
  const target = latest.data?.reply?.to;
  if (!target || latest.data!.subtype === 'popup') return;
  const link = encodeSyncKey(target);
  const missing = plan.capacity?.unresolved.get(key) ?? state.unresolved.has(key);
  revisions.sort((a, b) => compareSyncRevisions(b.rev, a.rev));
  for (const row of revisions) {
    if (prior && !isLaterRevision(row.rev, prior.rev)) break;
    if (!row.data || row.data.subtype === 'popup' || !row.data.reply) break;
    const targetKey = encodeSyncKey(row.data.reply.to);
    if (targetKey !== link) {
      // Another absent parent or another deleted parent gives the same
      // placement only if it uses the same allowance and cannot change.
      if (plan.accepted.has(targetKey) || plan.waiting.has(targetKey)) break;
      const target = state.records.get(targetKey);
      if (missing ? target || document.cameWithFile(targetKey) : target?.data !== null) break;
    }
    const verdict = checkSyncRecord(row, owner ? { owner } : null, author!);
    if (verdict.status !== 'allowed') break;
    trials.set(row, { latest, record: verdict.record, missing });
  }
}

/** A record that can't be shown yet. */
export const WAITS = 'waits';
/** Whether a record can be shown, and which shown popup it would take the place of. */
export type Placement = typeof WAITS | { readonly holder: string | null };

/** The document as the writes so far leave it: the view, with what they showed and removed on top. */
class DocumentOverlay {
  private readonly changed = new Map<string, SyncShown | null>();
  /** By link target, the keys the writes showed that link to it. */
  private readonly children = new Map<string, Set<string>>();

  constructor(private readonly view: SyncDocumentView) {}

  shownOf(key: string): SyncShown | null {
    return this.changed.has(key) ? this.changed.get(key)! : this.view.shownOf(key);
  }

  isShown(key: string): boolean {
    return this.shownOf(key) !== null;
  }

  show(key: string, shown: SyncShown): void {
    this.changed.set(key, shown);
    for (const link of syncLinksOf(shown.data)) {
      let children = this.children.get(link);
      if (!children) this.children.set(link, (children = new Set()));
      children.add(key);
    }
  }

  remove(key: string): void {
    this.changed.set(key, null);
  }

  /** The shown annotations that link to `key`, by key string. */
  linkedTo(key: string): string[] {
    const found = new Set<string>();
    for (const child of [...this.view.linkedTo(key), ...(this.children.get(key) ?? [])]) {
      const shown = this.shownOf(child);
      if (shown && syncLinksOf(shown.data).includes(key)) found.add(child);
    }
    return [...found].sort();
  }

  /** The shown popup that shows `parent`, other than `except`. */
  popupOf(parent: string, except: string): string | null {
    for (const child of this.linkedTo(parent)) {
      const data = this.shownOf(child)!.data;
      if (child === except || data.subtype !== 'popup' || !data.parent) continue;
      if (encodeSyncKey(data.parent) === parent) return child;
    }
    return null;
  }
}

/**
 * The working state of one apply: changes to standing records, the document
 * under the writes so far, and what happened to each record. A local
 * change and an answer are worked out on it too.
 */
export class SyncPlanner {
  readonly accepted = new Map<string, SyncRecord | null>();
  private readonly waiting = new Map<string, SyncRecord | null>();
  private readonly unconfirmed = new Map<string, readonly SyncUnconfirmedRecord[]>();
  readonly overlay: DocumentOverlay;
  private waitingBytes: number;
  private waitingCount: number;
  private readonly writes: SyncWrite[] = [];
  /** By link target, the waiting records that link to it. */
  private readonly waiters = new Map<string, Set<string>>();
  /** Keys whose waiting and unconfirmed records may now be shown or checked. */
  private readonly queue = new Set<string>();
  /**
   * The records this plan was given, and the unconfirmed records of
   * earlier plans it checked, with the record each stands as once its
   * author is stamped.
   */
  private readonly received = new Set<SyncRecord>();
  private readonly stamped = new Map<SyncRecord, SyncRecord>();
  private readonly dropped: SyncDrop[] = [];
  private readonly bytes = new WeakMap<SyncRecord, number>();

  constructor(
    private readonly state: SyncState,
    readonly document: SyncDocumentView,
    readonly order: SyncOrder = orderFor(state.server),
  ) {
    this.overlay = new DocumentOverlay(document);
    this.waitingBytes = state.waitingBytes;
    this.waitingCount = state.waitingCount;
  }

  private unconfirmedOf(key: string): readonly SyncUnconfirmedRecord[] | undefined {
    return this.unconfirmed.get(key) ?? this.state.unconfirmed.get(key);
  }

  private waitingOf(key: string): SyncRecord | null {
    return this.waiting.has(key) ? this.waiting.get(key)! : (this.state.waiting.get(key) ?? null);
  }

  private recordOf(key: string): SyncRecord | null {
    return this.accepted.has(key) ? this.accepted.get(key)! : (this.state.records.get(key) ?? null);
  }

  /** The revision of what stands for `key`: its record, the file's state, or nothing. */
  standingOf(key: string): SyncRevision | null {
    return this.recordOf(key)?.rev ?? (this.document.cameWithFile(key) ? FILE_REVISION : null);
  }

  /**
   * `key`'s annotation as it stands, to wait while it is out of the
   * document: under the revision of what stands for it. `null` when its
   * delete stands, or nothing does, as for a create the server refused:
   * then it goes.
   */
  asItStands(
    key: string,
    data: SyncAnnotation,
    resources: SyncRecord['resources'],
  ): SyncRecord | null {
    const stored = this.recordOf(key);
    if (stored) return stored.data ? stored : null;
    if (!this.document.cameWithFile(key)) return null;
    return { type: 'annotation', key: decodeSyncKey(key)!, rev: FILE_REVISION, data, resources };
  }

  /**
   * What the device knows of the annotation `key` names: whose the
   * annotation there is, shown or waiting, or the owner its delete kept;
   * `null` for a key the device has never seen, or one deleted without an
   * owner.
   */
  existingOf(key: string): SyncExisting | null {
    const data = this.overlay.shownOf(key)?.data ?? this.waitingOf(key)?.data;
    if (data) return { owner: syncOwnerOf(data) };
    const owner = this.recordOf(key)?.owner;
    return owner ? { owner } : null;
  }

  /** An incoming record: dropped, kept aside, superseded, held for its author, or accepted. */
  receive(record: SyncRecord, author: SyncAuthorContext | undefined): void {
    this.received.add(record);
    const problem = problemOf(record, this.document);
    if (problem) {
      this.dropped.push({ record, reason: problem });
      return;
    }
    const key = encodeSyncKey(record.key);
    this.consider(key, record, author);
  }

  private consider(key: string, record: SyncRecord, author?: SyncAuthorContext): void {
    const effective = this.order.receive(key, record, this.standingOf(key), () =>
      author ? this.check(key, record, author) : record,
    );
    if (effective) this.accept(key, effective);
  }

  /** `record` as its author may write it, or `null` when it is dropped or waits for its annotation. */
  private check(key: string, record: SyncRecord, author: SyncAuthorContext): SyncRecord | null {
    const verdict = checkSyncRecord(record, this.existingOf(key), author);
    if (verdict.status === 'refused') {
      this.dropped.push({ record, reason: verdict.reason });
      return null;
    }
    if (verdict.status === 'unconfirmed') {
      this.holdUnconfirmed(key, record, author);
      return null;
    }
    this.stamped.set(record, verdict.record);
    return verdict.record;
  }

  /**
   * Make `record` what stands for `key`, whatever stood before: shown
   * when it can be, waiting otherwise. Only checked inputs compete for
   * room. Confirmed rows and children hidden by a delete already belong
   * to the document, even when they arrive before their parent.
   */
  accept(key: string, record: SyncRecord): void {
    const shown = this.overlay.isShown(key);
    const data = record.data;
    if (data === null) {
      this.accepted.set(key, record);
      this.unwait(key);
      if (shown) this.remove(key);
      // Records held for the key are now checked against its owner.
      this.enqueue(key);
      return;
    }
    const placement = this.placementOf(key, data);
    if (placement === WAITS) {
      this.accepted.set(key, record);
      if (shown) this.remove(key);
      this.wait(key, record);
      return;
    }
    this.accepted.set(key, record);
    this.unwait(key);
    this.show(key, record, placement.holder, shown ? 'update' : 'create');
  }

  /**
   * Bring a shown annotation in line with what stands for its key, after a
   * local write put it back: what waits for it, or its delete, or nothing,
   * where a server refused the write that made it. When the document shows
   * what waits for it already, there is nothing to write.
   */
  reconcile(key: string): void {
    const record = this.waitingOf(key);
    if (record) {
      const placement = this.placementOf(key, record.data!);
      if (placement === WAITS) {
        this.remove(key);
        return;
      }
      this.unwait(key);
      if (!this.showsAlready(key, record)) this.show(key, record, placement.holder, 'update');
      else if (placement.holder) this.displace(placement.holder);
    } else if (this.recordOf(key)?.data === null || this.standingOf(key) === null) {
      this.remove(key);
    }
  }

  /**
   * Whether the document shows `record`'s data and resources under `key`,
   * equal as the engine judges a write that changes nothing.
   */
  private showsAlready(key: string, record: SyncRecord): boolean {
    const shown = this.overlay.shownOf(key);
    return (
      shown !== null &&
      semanticEqual(shown.data, record.data) &&
      semanticEqual(shown.resources, record.resources)
    );
  }

  /** Whether `data` under `key` can be shown, and which shown popup it takes the place of. */
  placementOf(key: string, data: SyncAnnotation): Placement {
    const shown = this.overlay.isShown(key);
    for (const link of syncLinksOf(data)) {
      if (!this.overlay.isShown(link)) return WAITS;
      // Shown annotations never link in a circle: a reply to its own reply waits.
      if (shown && this.leadsTo(link, key)) return WAITS;
    }
    if (data.subtype !== 'popup' || !data.parent) return { holder: null };
    const holder = this.overlay.popupOf(encodeSyncKey(data.parent), key);
    if (holder && !this.beats(key, holder)) return WAITS;
    return { holder };
  }

  /** Whether following links up from `start` through shown annotations reaches `target`. */
  private leadsTo(start: string, target: string): boolean {
    const seen = new Set<string>();
    const pending = [start];
    while (pending.length > 0) {
      const key = pending.pop()!;
      if (key === target) return true;
      if (seen.has(key)) continue;
      seen.add(key);
      const shown = this.overlay.shownOf(key);
      if (shown) pending.push(...syncLinksOf(shown.data));
    }
    return false;
  }

  /** Whether popup `key` stands before popup `holder`: one that came with the file first, then the key string. */
  private beats(key: string, holder: string): boolean {
    const fromFile = this.document.cameWithFile(key);
    if (fromFile !== this.document.cameWithFile(holder)) return fromFile;
    return key < holder;
  }

  private show(
    key: string,
    record: SyncRecord,
    holder: string | null,
    type: 'create' | 'update',
  ): void {
    if (holder) this.displace(holder);
    const previous = this.overlay.shownOf(key);
    // A file child can wait while its parent is missing. In server order
    // the layer still has its original capture when it comes back.
    const restore = this.state.server && record.rev.n === FILE_REVISION.n;
    this.writes.push({ type: restore ? 'revert' : type, record });
    this.overlay.show(key, { data: record.data!, resources: record.resources });
    // A popup that showed another annotation leaves its place there to another.
    for (const link of previous ? syncLinksOf(previous.data) : []) this.enqueue(link);
    this.enqueue(key);
  }

  /**
   * Take `key` out of the document with everything that links to it, as a
   * delete does. What goes with it waits, as it stands, unless its own
   * delete stands or nothing stands for it.
   */
  remove(key: string): void {
    this.takeOut(key, false);
  }

  /** Take a shown popup out of its place for another: it waits too, as it stands. */
  displace(key: string): void {
    this.takeOut(key, true);
  }

  private takeOut(key: string, keyWaits: boolean): void {
    const members = this.closureOf(key);
    this.writes.push({
      type: 'remove',
      key: decodeSyncKey(key)!,
      members: members.map((member) => decodeSyncKey(member)!),
    });
    for (const member of keyWaits ? members : members.slice(1)) {
      const shown = this.overlay.shownOf(member)!;
      const standing = this.asItStands(member, shown.data, shown.resources);
      if (!standing) continue;
      this.wait(member, standing);
    }
    for (const member of members) {
      const shown = this.overlay.shownOf(member);
      this.overlay.remove(member);
      for (const link of shown ? syncLinksOf(shown.data) : []) this.enqueue(link);
    }
  }

  /** `key` and every shown annotation that links to it, directly or through another, `key` first. */
  private closureOf(key: string): string[] {
    const members: string[] = [];
    const seen = new Set<string>();
    const stack = [key];
    while (stack.length) {
      const member = stack.pop()!;
      if (seen.has(member)) continue;
      seen.add(member);
      members.push(member);
      for (const child of this.overlay.linkedTo(member).reverse()) stack.push(child);
    }
    return members;
  }

  wait(key: string, record: SyncRecord): void {
    this.unwait(key);
    if (!this.recordOf(key)) this.accepted.set(key, record);
    this.waiting.set(key, record);
    this.waitingCount += 1;
    this.waitingBytes += this.bytesOf(record);
    for (const link of syncLinksOf(record.data!)) this.waitersOf(link).add(key);
    this.enqueue(key);
  }

  unwait(key: string): void {
    const record = this.waitingOf(key);
    if (!record) return;
    this.waiting.set(key, null);
    for (const link of syncLinksOf(record.data!)) this.waitersOf(link).delete(key);
    this.waitingCount -= 1;
    this.waitingBytes -= this.bytesOf(record);
  }

  /** Copy only the link set that this transaction changes. */
  private waitersOf(link: string): Set<string> {
    let keys = this.waiters.get(link);
    if (!keys) this.waiters.set(link, (keys = new Set(this.state.waitingByLink.get(link))));
    return keys;
  }

  private holdUnconfirmed(key: string, record: SyncRecord, author: SyncAuthorContext): void {
    const held = this.unconfirmedOf(key) ?? [];
    if (
      held.some(
        (entry) =>
          entry.record.rev.n === record.rev.n && entry.record.rev.session === record.rev.session,
      )
    ) {
      return;
    }
    this.unconfirmed.set(key, [...held, { record, author }]);
    this.waitingCount += 1;
    this.waitingBytes += this.bytesOf(record);
  }

  enqueue(key: string): void {
    this.queue.add(key);
  }

  /**
   * Show every waiting record that can now be shown, and check every
   * unconfirmed record whose annotation is now there, until nothing more
   * changes.
   */
  release(): void {
    // A Set iterator also visits keys enqueued while releasing their parents.
    for (const key of this.queue) {
      this.queue.delete(key);
      this.checkUnconfirmed(key);
      const waiters = this.waiters.get(key) ?? this.state.waitingByLink.get(key);
      for (const waiter of [...(waiters ?? [])].sort()) {
        const record = this.waitingOf(waiter);
        if (!record || !syncLinksOf(record.data!).includes(key)) continue;
        const placement = this.placementOf(waiter, record.data!);
        if (placement === WAITS) continue;
        this.unwait(waiter);
        this.show(waiter, record, placement.holder, 'create');
      }
    }
  }

  private checkUnconfirmed(key: string): void {
    const held = this.unconfirmedOf(key);
    if (!held?.length || !this.existingOf(key)) return;
    this.unconfirmed.set(key, []);
    for (const { record } of held) {
      this.waitingCount -= 1;
      this.waitingBytes -= this.bytesOf(record);
    }
    const ordered = [...held].sort((left, right) =>
      isLaterRevision(left.record.rev, right.record.rev) ? 1 : -1,
    );
    for (const { record, author } of ordered) {
      this.received.add(record);
      this.consider(key, record, author);
    }
  }

  private bytesOf(record: SyncRecord): number {
    let size = this.bytes.get(record);
    if (size === undefined) this.bytes.set(record, (size = manifestBytesOf(record)));
    return size;
  }

  /** Show what can now be shown, and return the writes, the state and what became of each record. */
  finish(): SyncPlan {
    this.release();
    const server = this.order.finish();
    const pending = {
      waitingCount: this.waitingCount,
      ...(server ? { server } : {}),
      waitingBytes: this.waitingBytes,
    };
    return {
      writes: this.writes,
      accepted: this.accepted,
      waiting: this.waiting,
      unconfirmed: this.unconfirmed,
      waitingByLink: this.waiters,
      pending,
      result: this.resultOf(),
    };
  }

  private resultOf(): SyncApplyResult {
    const droppedRecords = new Set(this.dropped.map((drop) => drop.record));
    const applied: SyncRecord[] = [];
    const waiting: SyncRecord[] = [];
    const keptAside: SyncRecord[] = [];
    const superseded: SyncRecord[] = [];
    for (const record of this.received) {
      const effective = this.stamped.get(record) ?? record;
      if (droppedRecords.has(record)) continue;
      const key = encodeSyncKey(record.key);
      if ((this.unconfirmedOf(key) ?? []).some((held) => held.record === record)) {
        waiting.push(record);
      } else if (this.order.kept(key, effective)) {
        keptAside.push(record);
      } else if (this.accepted.get(key) !== effective) {
        superseded.push(record);
      } else if (this.waitingOf(key) === effective) {
        waiting.push(record);
      } else {
        applied.push(record);
      }
    }
    return { applied, waiting, keptAside, superseded, dropped: this.dropped };
  }
}
