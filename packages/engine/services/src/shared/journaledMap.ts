/**
 * What a run of changes to some maps did, entry by entry, so it can be
 * taken back: each entry keeps the value it had before the run first
 * changed it. Taking a run back costs what the run changed, not the size
 * of the maps.
 */
export class MapJournal {
  private readonly before: {
    map: Map<unknown, unknown>;
    key: unknown;
    had: boolean;
    value: unknown;
  }[] = [];
  private readonly noted = new Map<Map<unknown, unknown>, Set<unknown>>();
  private open = false;

  /** Start a run: from now on, each entry's first change is noted. */
  begin(): void {
    this.forget();
    this.open = true;
  }

  /** The first and final value of each entry touched in this run, in first-write order. */
  *changesOf<K, V>(
    map: ReadonlyMap<K, V>,
  ): IterableIterator<{
    key: K;
    before: V | undefined;
    after: V | undefined;
  }> {
    for (const entry of this.before) {
      if (entry.map !== map) continue;
      const key = entry.key as K;
      yield { key, before: entry.value as V | undefined, after: map.get(key) };
    }
  }

  /** The run stands: what it changed stays. */
  keep(): void {
    this.forget();
  }

  /** Take the run back: every entry it changed holds what it held before the run. */
  takeBack(): void {
    for (let index = this.before.length - 1; index >= 0; index--) {
      const { map, key, had, value } = this.before[index]!;
      if (had) Map.prototype.set.call(map, key, value);
      else Map.prototype.delete.call(map, key);
    }
    this.forget();
  }

  /** Run `body` without notes: what it changes stays, also when the run is taken back. */
  unnoted<T>(body: () => T): T {
    const open = this.open;
    this.open = false;
    try {
      return body();
    } finally {
      this.open = open;
    }
  }

  /** `map` is about to change `key`: keep what it holds now, the first time in the run. */
  note(map: Map<unknown, unknown>, key: unknown): void {
    if (!this.open) return;
    let keys = this.noted.get(map);
    if (!keys) this.noted.set(map, (keys = new Set()));
    if (keys.has(key)) return;
    keys.add(key);
    this.before.push({ map, key, had: map.has(key), value: map.get(key) });
  }

  private forget(): void {
    this.before.length = 0;
    this.noted.clear();
    this.open = false;
  }
}

/**
 * A `Map` whose changes during a run of `journal` can be taken back. Made
 * empty: entries come in through `set`.
 */
export class JournaledMap<K, V> extends Map<K, V> {
  constructor(private readonly journal: MapJournal) {
    super();
  }

  override set(key: K, value: V): this {
    this.journal.note(this as Map<unknown, unknown>, key);
    return super.set(key, value);
  }

  override delete(key: K): boolean {
    if (!this.has(key)) return false;
    this.journal.note(this as Map<unknown, unknown>, key);
    return super.delete(key);
  }

  override clear(): void {
    for (const key of this.keys()) this.journal.note(this as Map<unknown, unknown>, key);
    super.clear();
  }
}
