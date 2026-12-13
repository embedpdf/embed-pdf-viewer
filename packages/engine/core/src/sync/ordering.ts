import { isLaterRevision } from './revision';
import type { SyncState, SyncUnansweredWrite } from './state';
import type { SyncRecord, SyncRevision } from './types';

/** Peers install a local write immediately. Only a later revision can replace it. */
export function winsAtPeer(record: SyncRecord, standing: SyncRevision | null): boolean {
  return isLaterRevision(record.rev, standing);
}

/** The server's newest confirmed row, independent of the order its answers arrived in. */
export function newestConfirmed(
  row: SyncRecord | null,
  aside: SyncRecord | null,
): SyncRecord | null {
  if (!row) return aside;
  return aside && isLaterRevision(aside.rev, row.rev) ? aside : row;
}

/** Working copies for a single plan. Peers reuse the empty tables without copying them. */
export class ServerOrder {
  private writes?: Map<string, readonly SyncUnansweredWrite[]>;
  private confirmed?: Map<string, SyncRecord>;

  constructor(private readonly state: Pick<SyncState, 'unanswered' | 'keptAside'>) {}

  get unanswered() {
    return this.writes ?? this.state.unanswered;
  }
  get keptAside() {
    return this.confirmed ?? this.state.keptAside;
  }

  submit(key: string, write: SyncUnansweredWrite): void {
    this.writes ??= new Map(this.state.unanswered);
    this.writes.set(key, [...(this.writes.get(key) ?? []), write]);
  }

  hold(key: string, row: SyncRecord): void {
    const current = this.keptAside.get(key) ?? null;
    if (newestConfirmed(row, current) !== row) return;
    this.confirmed ??= new Map(this.state.keptAside);
    this.confirmed.set(key, row);
  }

  /** Undefined keeps the local value. Null removes a refused creation. */
  answer(key: string, opId: string, rowOf: () => SyncRecord | null): SyncRecord | null | undefined {
    const pending = this.unanswered.get(key);
    if (!pending?.some((write) => write.opId === opId)) return undefined;
    const remaining = pending.filter((write) => write.opId !== opId);
    this.writes ??= new Map(this.state.unanswered);
    const row = rowOf();
    if (remaining.length) {
      this.writes.set(key, remaining);
      if (row) this.hold(key, row);
      return undefined;
    }
    this.writes.delete(key);
    const winner = newestConfirmed(row, this.keptAside.get(key) ?? null);
    this.confirmed ??= new Map(this.state.keptAside);
    this.confirmed.delete(key);
    return winner;
  }
}
