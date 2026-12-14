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
import { decodeSyncKey, encodeSyncKey, isSyncKey, pageOfSyncKey } from './key';
import { orderFor, type SyncOrder } from './ordering';
import { isSyncOwner, syncOwnerOf } from './owner';
import { FILE_REVISION, isLaterRevision, isValidSyncRevision } from './revision';
import { assertSyncAuthor, checkSyncRecord, type SyncAuthorContext } from './rights';
import type { SyncDocumentView, SyncShown, SyncState, SyncUnconfirmedRecord } from './state';
import type {
  SyncAnnotation,
  SyncApplyResult,
  SyncDrop,
  SyncDropReason,
  SyncExisting,
  SyncKey,
  SyncRecord,
  SyncRevision,
} from './types';
import { semanticEqual } from '../annotation/appearance';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import { pageRefsEqual } from '../identity/PageRef';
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
  readonly pending: Pick<SyncState, 'waitingCount' | 'server' | 'waitingBytes'>;
  readonly result: SyncApplyResult;
}

export interface SyncTables {
  readonly records: Map<string, SyncRecord>;
  readonly waiting: Map<string, SyncRecord>;
  readonly waitingByLink: Map<string, ReadonlySet<string>>;
  readonly unconfirmed: Map<string, readonly SyncUnconfirmedRecord[]>;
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
  for (const [key, candidates] of plan.unconfirmed) {
    if (candidates.length) tables.unconfirmed.set(key, structuredClone(candidates));
    else tables.unconfirmed.delete(key);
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
 * `PayloadTooLarge` when there are more records than `limits.items` or
 * removing an annotation would lose a child already accepted. A new
 * record with no room to wait is dropped as `waiting-full`. An invalid or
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
  const planner = new SyncPlanner(input.state, input.document, limits);
  for (const record of input.records) planner.receive(record, input.author);
  return planner.finish();
}

/** A record that can't be shown yet. */
export const WAITS = 'waits';
/** Whether a record can be shown, and which shown popup it would take the place of. */
export type Placement = typeof WAITS | { readonly holder: string | null };

/** The keys `data` links to: what it replies to, and the annotation a popup shows. */
export function syncLinksOf(data: SyncAnnotation): string[] {
  const links: string[] = [];
  if (data.reply) links.push(encodeSyncKey(data.reply.to));
  if (data.subtype === 'popup' && data.parent) links.push(encodeSyncKey(data.parent));
  return links;
}

/**
 * Why `record` can't be applied, or `null`. A link is to an annotation on
 * the same page and never to itself: replies and popups are on their
 * parent's page (ISO 32000-2 §12.5.6.2).
 */
export function problemOf(record: SyncRecord, document: SyncDocumentView): SyncDropReason | null {
  if (record?.type !== 'annotation') return 'unsupported-kind';
  if (!isValidSyncRevision(record.rev)) return 'invalid-revision';
  if (!isSyncKey(record.key)) return 'invalid-key';
  if (record.owner !== undefined && (record.data !== null || !isSyncOwner(record.owner))) {
    return 'invalid-owner';
  }
  const key = encodeSyncKey(record.key);
  if (record.key.kind === 'base' && !document.cameWithFile(key)) return 'invalid-key';
  const data = record.data as unknown;
  if (data === null) return null;
  if (typeof data !== 'object' || typeof (data as { subtype?: unknown }).subtype !== 'string') {
    return 'unsupported-kind';
  }
  const annotation = data as SyncAnnotation;
  if (annotation.subtype === 'widget' || annotation.subtype === 'unsupported') {
    return 'unsupported-kind';
  }
  const page = pageOfSyncKey(record.key);
  if (annotation.page && !pageRefsEqual(annotation.page, page)) return 'invalid-key';
  const reply = annotation.reply as { to?: unknown; type?: unknown } | null | undefined;
  if (reply !== null && reply !== undefined) {
    if (typeof reply !== 'object' || !isLink(reply.to)) return 'invalid-link';
    if (reply.type !== 'reply' && reply.type !== 'group') return 'invalid-link';
  }
  if (annotation.subtype === 'popup' && !isLink(annotation.parent)) return 'invalid-link';
  return null;

  function isLink(to: unknown): boolean {
    return isSyncKey(to) && pageRefsEqual(pageOfSyncKey(to), page) && encodeSyncKey(to) !== key;
  }
}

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
    private readonly limits: BundleLimits,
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
    if (effective) this.accept(key, effective, record);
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
   * when it can be, waiting otherwise. Only a new incoming record may
   * be dropped at capacity. Recovery of a file row uses revision zero.
   */
  accept(key: string, record: SyncRecord, submitted?: SyncRecord): void {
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
      if (submitted && !this.hasRoomToWait(key, record)) {
        this.dropped.push({ record: submitted, reason: 'waiting-full' });
        return;
      }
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
    const visit = (member: string): void => {
      if (seen.has(member)) return;
      seen.add(member);
      members.push(member);
      for (const child of this.overlay.linkedTo(member)) visit(child);
    };
    visit(key);
    return members;
  }

  /** Whether one more record, or this one in place of the key's, stays within the limits. */
  hasRoomToWait(key: string, record: SyncRecord): boolean {
    const replacing = this.waitingOf(key);
    const count = this.waitingCount + (replacing ? 0 : 1);
    const bytes =
      this.waitingBytes - (replacing ? this.bytesOf(replacing) : 0) + this.bytesOf(record);
    return count <= this.limits.items && bytes <= this.limits.manifestBytes;
  }

  wait(key: string, record: SyncRecord): void {
    // An incoming record can be refused before acceptance. Once it stands,
    // a delete that cannot retain it must fail as a whole.
    if (!this.hasRoomToWait(key, record)) {
      throw new EngineError(
        EngineErrorCode.PayloadTooLarge,
        'sync: no room to retain a removed annotation',
        {
          details: { reason: 'waiting-full' },
        },
      );
    }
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
    if (
      this.waitingCount + 1 > this.limits.items ||
      this.waitingBytes + this.bytesOf(record) > this.limits.manifestBytes
    ) {
      this.dropped.push({ record, reason: 'waiting-full' });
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
    while (this.queue.size > 0) {
      const [key] = this.queue as Set<string>;
      this.queue.delete(key!);
      this.checkUnconfirmed(key!);
      const waiters = this.waiters.get(key!) ?? this.state.waitingByLink.get(key!);
      for (const waiter of [...(waiters ?? [])].sort()) {
        const record = this.waitingOf(waiter);
        if (!record || !syncLinksOf(record.data!).includes(key!)) continue;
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
