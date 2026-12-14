import { isLaterRevision } from './revision';
import type { SyncServerState, SyncUnansweredWrite } from './state';
import type { SyncRecord, SyncRevision } from './types';

/**
 * Decide which incoming record can take a place in the document. Check
 * authors only for candidates that could still stand or be kept aside.
 */
export interface SyncOrder {
  receive(
    key: string,
    record: SyncRecord,
    standing: SyncRevision | null,
    checked: () => SyncRecord | null,
  ): SyncRecord | null;
  submit(
    key: string,
    submissionId: string | undefined,
    rev: SyncRevision,
    previous?: SyncRecord,
  ): void;
  kept(key: string, record: SyncRecord): boolean;
  finish(): SyncServerState | undefined;
}

const clientOrder: SyncOrder = {
  receive: (_, record, standing, checked) =>
    isLaterRevision(record.rev, standing) ? checked() : null,
  submit: () => {},
  kept: () => false,
  finish: () => undefined,
};

export function orderFor(server?: SyncServerState): SyncOrder {
  return server ? new ServerOrder(server) : clientOrder;
}

/** The server's newest confirmed row, independent of the order its answers arrived in. */
export function newestConfirmed(
  row: SyncRecord | null,
  aside: SyncRecord | null,
): SyncRecord | null {
  if (!row) return aside;
  return aside && isLaterRevision(aside.rev, row.rev) ? aside : row;
}

/** A server compares confirmed rows separately from provisional local revisions. */
export class ServerOrder implements SyncOrder {
  private writes?: Map<string, readonly SyncUnansweredWrite[]>;
  private readonly confirmed = new Map<string, SyncRecord | null>();

  constructor(private readonly state: SyncServerState) {}

  receive(
    key: string,
    record: SyncRecord,
    standing: SyncRevision | null,
    checked: () => SyncRecord | null,
  ): SyncRecord | null {
    if (!this.unanswered.has(key)) return clientOrder.receive(key, record, standing, checked);
    const row = checked();
    if (row) this.hold(key, row);
    return null;
  }

  kept(key: string, record: SyncRecord): boolean {
    return this.confirmed.get(key) === record;
  }

  finish(): SyncServerState {
    const unanswered = this.unanswered;
    if (!this.confirmed.size) return { unanswered, keptAside: this.state.keptAside };
    const keptAside = new Map(this.state.keptAside);
    // The result identifies the submitted row. Only the server state owns a copy.
    for (const [key, row] of this.confirmed) {
      if (row) keptAside.set(key, structuredClone(row));
      else keptAside.delete(key);
    }
    return { unanswered, keptAside };
  }

  private get unanswered() {
    return this.writes ?? this.state.unanswered;
  }

  private keptAsideOf(key: string): SyncRecord | null {
    return this.confirmed.has(key)
      ? this.confirmed.get(key)!
      : (this.state.keptAside.get(key) ?? null);
  }

  submit(
    key: string,
    submissionId: string | undefined,
    rev: SyncRevision,
    previous?: SyncRecord,
  ): void {
    if (!submissionId) throw new Error('sync: missing submission for a local write');
    // Only the first outstanding edit replaces a confirmed row. Later
    // writes to this key replace provisional values.
    if (!this.unanswered.has(key) && previous && previous.rev.n > 0) this.hold(key, previous);
    this.writes ??= new Map(this.state.unanswered);
    this.writes.set(key, [...(this.writes.get(key) ?? []), { submissionId, rev: { ...rev } }]);
  }

  private hold(key: string, row: SyncRecord): void {
    const current = this.keptAsideOf(key);
    if (newestConfirmed(row, current) !== row) return;
    this.confirmed.set(key, row);
  }

  /** Undefined keeps the local value. Null leaves the key as it was at open. */
  answer(key: string, submissionId: string, row: SyncRecord | null): SyncRecord | null | undefined {
    const pending = this.unanswered.get(key);
    if (!pending?.some((write) => write.submissionId === submissionId)) return undefined;
    const remaining = pending.filter((write) => write.submissionId !== submissionId);
    this.writes ??= new Map(this.state.unanswered);
    if (remaining.length) {
      this.writes.set(key, remaining);
      if (row) this.hold(key, row);
      return undefined;
    }
    this.writes.delete(key);
    const winner = newestConfirmed(row, this.keptAsideOf(key));
    this.confirmed.set(key, null);
    return winner;
  }
}
