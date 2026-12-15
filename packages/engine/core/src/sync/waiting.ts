import { encodeSyncKey } from './key';
import type { SyncPlan } from './plan';
import { syncLinksOf } from './recordChecks';
import type { SyncDocumentView, SyncState, SyncUnconfirmedRecord, WaitingUsage } from './state';
import type { SyncRecord } from './types';
import { manifestBytesOf } from '../transfer/bundleLimits';

/** Per authenticated writer on one document, independent of the size of one transfer. */
const WAITING_LIMITS: WaitingUsage = {
  items: 10_000,
  manifestBytes: 16 * 1024 * 1024,
  resources: 2_000,
  bundleBytes: 50 * 1024 * 1024,
};

const EMPTY: WaitingUsage = { items: 0, manifestBytes: 0, resources: 0, bundleBytes: 0 };

export interface WaitingChanges {
  readonly unresolved: ReadonlyMap<string, boolean>;
  readonly usage: ReadonlyMap<string, WaitingUsage>;
  readonly references: ReadonlyMap<string, number>;
}

/**
 * Revisit only changed links and their waiting descendants. A known deletion,
 * a shown target or another writer's established row ends a path. Peel off rows
 * whose paths all end there. Missing links and same-writer cycles remain.
 */
function unresolvedOf(state: SyncState, document: SyncDocumentView, plan: SyncPlan) {
  const waiting = (key: string) =>
    plan.waiting.has(key) ? plan.waiting.get(key) : state.waiting.get(key);
  const children = (key: string) =>
    plan.waitingByLink.get(key) ?? state.waitingByLink.get(key) ?? [];
  const affected = new Set([...plan.waiting.keys(), ...plan.accepted.keys()]);
  for (const key of affected) {
    for (const child of children(key)) affected.add(child);
  }

  const counts = new Map<string, number>();
  const resolved: string[] = [];
  const changes = new Map<string, boolean>();
  for (const key of affected) {
    const row = waiting(key);
    const writer = row?.data?.modifiedBy;
    if (!writer) {
      if (state.unresolved.has(key)) changes.set(key, false);
      continue;
    }
    let count = 0;
    for (const link of new Set(syncLinksOf(row.data!))) {
      const target = plan.accepted.has(link) ? plan.accepted.get(link) : state.records.get(link);
      if (!target && !document.cameWithFile(link)) count++;
      else if (
        waiting(link)?.data?.modifiedBy === writer &&
        (affected.has(link) || state.unresolved.has(link))
      )
        count++;
    }
    counts.set(key, count);
    if (!count) resolved.push(key);
  }
  for (const key of resolved) {
    for (const child of children(key)) {
      if (!counts.has(child) || waiting(child)?.data?.modifiedBy !== waiting(key)?.data?.modifiedBy)
        continue;
      const count = counts.get(child)! - 1;
      counts.set(child, count);
      if (!count) resolved.push(child);
    }
  }
  for (const [key, count] of counts) {
    if (state.unresolved.has(key) !== count > 0) changes.set(key, count > 0);
  }
  return changes;
}

interface Charge {
  readonly writer: string;
  readonly record: SyncRecord;
  readonly manifest: number;
  readonly unresolved: boolean;
}

interface Replacement {
  readonly prior?: Charge;
  readonly next: Charge;
}

export interface WaitTrial {
  readonly latest: SyncRecord;
  readonly record: SyncRecord;
  readonly missing: boolean;
}

/** One buffer counts once in each writer's total and once in their unresolved subset. */
class Usage {
  readonly usage = new Map<string, WaitingUsage>();
  readonly references = new Map<string, number>();

  constructor(
    private readonly state: SyncState,
    private readonly document: SyncDocumentView,
  ) {}

  get(name: string): WaitingUsage {
    return this.usage.get(name) ?? this.state.waitingUsage.get(name) ?? EMPTY;
  }

  change(charge: Charge | undefined, delta: 1 | -1): void {
    if (!charge) return;
    this.count('all:' + charge.writer, charge, delta);
    if (charge.unresolved) this.count('missing:' + charge.writer, charge, delta);
  }

  private count(name: string, charge: Charge, delta: 1 | -1): void {
    const current = this.get(name);
    let { resources, bundleBytes } = current;
    for (const id of Object.values(charge.record.resources)) {
      if (!id) continue;
      const key = id + ':' + name;
      const before = this.references.get(key) ?? this.state.waitingReferences.get(key) ?? 0;
      const after = before + delta;
      this.references.set(key, after);
      if (!before || !after) {
        resources += delta;
        bundleBytes += delta * (this.document.resourceBytesOf?.(id) ?? 0);
      }
    }
    this.usage.set(name, {
      items: current.items + delta,
      manifestBytes: current.manifestBytes + delta * charge.manifest,
      resources,
      bundleBytes: bundleBytes + delta * charge.manifest,
    });
  }

  /** A trusted load can start above any limit. Only growth needs space. */
  admit(changes: Replacement[], limits: WaitingUsage, trial = false): boolean {
    const before = new Map<string, WaitingUsage>();
    for (const { next } of changes) {
      const name = (next.unresolved ? 'missing:' : 'all:') + next.writer;
      before.set(name, this.get(name));
    }
    for (const { prior, next } of changes) {
      this.change(prior, -1);
      this.change(next, 1);
    }
    let fits = true;
    for (const [name, previous] of before) {
      const after = this.get(name);
      const fields = Object.keys(EMPTY) as (keyof WaitingUsage)[];
      if (fields.some((field) => after[field] > limits[field] && after[field] > previous[field])) {
        fits = false;
        break;
      }
    }
    if (trial || !fits) {
      for (const { prior, next } of changes) {
        this.change(next, -1);
        this.change(prior, 1);
      }
    }
    return fits;
  }
}

/**
 * Account after links settle, including local and trusted visibility changes.
 * Only new checked waits compete for room. Existing candidates that were just
 * checked against their owner have already paid for their place.
 */
export function accountForWaiting(
  state: SyncState,
  document: SyncDocumentView,
  plan: SyncPlan,
  checked?: ReadonlySet<SyncRecord>,
  limits: WaitingUsage = WAITING_LIMITS,
): {
  plan: SyncPlan;
  excess: SyncRecord[];
  alternatives?: (trials: ReadonlyMap<SyncRecord, WaitTrial>) => Set<SyncRecord>;
} {
  if (state.server) return { plan, excess: [] };
  const unresolved = unresolvedOf(state, document, plan);
  const costs = new Usage(state, document);
  const candidates = new Map<SyncRecord, Replacement>();
  const submitted = plan.result.waiting.filter((record) => checked?.has(record));
  const originals = new Map<SyncRecord, SyncRecord>();
  for (const record of submitted) {
    const standing = plan.waiting.get(encodeSyncKey(record.key));
    originals.set(standing ?? record, record);
  }

  function charge(record: SyncRecord | null | undefined, missing: boolean): Charge | undefined {
    const writer = record?.data?.modifiedBy;
    if (writer) return { writer, record, manifest: manifestBytesOf(record), unresolved: missing };
  }

  for (const key of new Set([...plan.waiting.keys(), ...unresolved.keys()])) {
    const prior = charge(state.waiting.get(key), state.unresolved.has(key));
    const row = plan.waiting.has(key) ? plan.waiting.get(key) : state.waiting.get(key);
    const next = charge(row, unresolved.get(key) ?? state.unresolved.has(key));
    const original = next && originals.get(next.record);
    if (next && original) candidates.set(original, { prior, next });
    else {
      costs.change(prior, -1);
      costs.change(next, 1);
    }
  }

  const contexts = new Map<SyncUnconfirmedRecord['author'], number>();
  function held({ record, author }: SyncUnconfirmedRecord): Charge {
    // Budget the full retained identity and grants even when a batch shares them.
    let bytes = contexts.get(author);
    if (bytes === undefined) contexts.set(author, (bytes = manifestBytesOf(author)));
    return {
      writer: author.author.identity.userId!,
      record,
      manifest: manifestBytesOf(record) + bytes,
      unresolved: true,
    };
  }
  for (const [key, entries] of plan.unconfirmed) {
    for (const entry of state.unconfirmed.get(key) ?? []) costs.change(held(entry), -1);
    for (const entry of entries) {
      const next = held(entry);
      if (originals.has(entry.record)) candidates.set(entry.record, { next });
      else costs.change(next, 1);
    }
  }

  // Two replacements may exchange the final references to different files.
  // Test their net effect first. If the batch cannot fit, use submission order.
  const changes = submitted.map((record) => candidates.get(record)!);
  const excess =
    changes.length && !costs.admit(changes, limits)
      ? submitted.filter((_, i) => !costs.admit([changes[i]!], limits))
      : [];
  const capacity = { unresolved, usage: costs.usage, references: costs.references };
  // Each earlier version must fail both the net batch test and the test
  // at its own position. Walk the other successful charges backwards once.
  function alternatives(trials: ReadonlyMap<SyncRecord, WaitTrial>) {
    const fits = new Set<SyncRecord>();
    const refused = new Set(excess);
    const tests = new Map<SyncRecord, Replacement>();
    for (const [row, { latest, record, missing }] of trials) {
      const prior = candidates.get(latest)!.prior;
      const test = { prior, next: charge(record, missing)! };
      if (costs.admit([test], limits, true)) fits.add(row);
      else tests.set(row, test);
    }
    for (const row of [...checked!].reverse()) {
      const test = tests.get(row);
      if (test && costs.admit([test], limits, true)) fits.add(row);
      const change = candidates.get(row);
      if (change && !refused.has(row)) {
        costs.change(change.next, -1);
        costs.change(change.prior, 1);
      }
    }
    return fits;
  }
  return { plan: { ...plan, capacity }, excess, alternatives };
}
