/**
 * Mirrors: local copies of data the engine owns, kept current from the
 * document event stream.
 *
 * A mirror changes in exactly two ways: a load (the whole value, or some
 * pages of it) and a fold (one confirmed event applied by a pure function).
 * Plugin verbs never write a mirror. Both engines publish the event for a
 * session's own mutation before the mutation's promise resolves, so a verb
 * that awaits its engine call already sees its own write in the mirror.
 *
 * What the user sees is `view()`: the mirror's value with this session's
 * pending changes (changes.ts) replayed on top through the spec's `predict`
 * or `predictAll`. A change leaves the view once the mirror holds its answer: when
 * the last of its events folded (even before the answer itself arrives), or,
 * when a fold asked to read again, once that read (or a later full load)
 * lands. Until then such a change is drawn in the place of its event: the
 * events confirmed after it are folded over what it shows, so what the
 * engine confirmed later shows later, whoever made it.
 *
 * The load protocol:
 *   1. The mirror subscribes to the event stream when it is created.
 *   2. The first load starts once the plugin is connected, or, for a mirror
 *      `onDemand`, when something asks for it (`ensureLoaded()`, `refresh()`).
 *   3. Events that arrive while a full load runs are queued, then replayed
 *      after the loaded value lands, skipping events the snapshot already
 *      contains (`origin.serverId <= cursor`). Replaying confirmed records in
 *      arrival order is idempotent, so engines without a cursor replay
 *      everything.
 *   4. A failed load keeps the previous value, applies the queued events to
 *      it, and reports `error` (or `forbidden`) through `getStatus()`.
 *   5. `stream.desynced` and `document.versioned` reload; `fold` never sees
 *      them. A `fold` that throws is reported and also reloads.
 *   6. One read runs at a time, a full load or a page reload. What is asked
 *      for while it runs is read after it: everything once, or the pages
 *      together.
 *   7. Events that arrive while a page reload runs are folded at once. When
 *      it lands, the pages it read are merged into the value from before
 *      those events, and they are folded over it again: the engine may have
 *      made the read before an event's write. A failed page reload is
 *      reported, and a full load follows.
 *   8. The value lives in a leased store cell, revoked when the instance
 *      closes, so it is reactive and a closed instance cannot write it.
 */
import {
  encodePageKey,
  type DocumentEvent,
  type DocumentHandle,
  type PageRef,
} from '@embedpdf/engine-core/runtime';

import type { ChangeViews, PredictedOp, QueuedChange } from './changes';
import { isPluginError } from './errors';
import type { PageViewReads } from './page-view';
import type { SliceLease } from './store';
import type { ResourceStatus } from './types';

const RELOAD = Symbol('mirror.reload');

/** What `fold` returns when an event is too coarse to apply: reload everything, or some pages. */
export interface MirrorReload {
  readonly [RELOAD]: 'all' | readonly PageRef[];
}

/** Ask the mirror to reload instead of applying the event. */
export function reload(options?: { pages?: readonly PageRef[] }): MirrorReload {
  return { [RELOAD]: options?.pages ?? 'all' };
}

const isReload = (value: unknown): value is MirrorReload =>
  typeof value === 'object' && value !== null && RELOAD in value;

/** One applied change of a mirror, handed to the spec's `onChanged` callback. */
export interface MirrorChange<V> {
  /** `load` for loads and reloads, `event` for a folded event. */
  readonly cause: 'load' | 'event';
  /** The folded event; null for loads. */
  readonly event: DocumentEvent | null;
  /** For loads: every page (`'all'`) or the pages that were reloaded. Null for events. */
  readonly pages: 'all' | readonly PageRef[] | null;
  readonly previous: V;
  readonly next: V;
}

export interface MirrorSpec<V> {
  /** Unique within the plugin; names the store cell and appears in errors. */
  readonly name: string;
  /** The value before the first load lands. */
  readonly initial: () => V;
  /** False: status `forbidden` and no engine read. Asked before every load. */
  readonly readable?: () => boolean;
  /**
   * Load only when asked: the mirror stays `idle`, folding confirmed events into its value,
   * until `ensureLoaded()` or `refresh()` runs. For data nothing needs when a document opens.
   * Without it, the first load starts once the plugin is connected.
   */
  readonly onDemand?: true;
  /**
   * Read the whole value. `cursor` is the newest server event the snapshot
   * already contains (cloud engines); omit it when the engine has none.
   */
  load(doc: DocumentHandle, signal: AbortSignal): Promise<{ value: V; cursor?: number }>;
  /**
   * Apply one confirmed event. Pure, and the same for every origin. Return
   * `value` itself when the event does not apply, or `reload(...)` when the
   * event does not carry enough to apply.
   */
  fold(value: V, event: DocumentEvent): V | MirrorReload;
  /**
   * Apply one op of a change this session staged and the engine hasn't
   * answered, as the engine will: the same rules, and absolute, so an op the
   * value already holds changes nothing. Pure. Return `value` itself for an op
   * it doesn't concern. Without either predictor, `view()` is `get()`.
   */
  predict?(value: V, op: PredictedOp): V;
  /**
   * Apply all visible ops in staging order in one pass. Takes precedence over
   * `predict` and must produce the same value as applying each op in turn.
   * The input and every previously returned value remain immutable.
   */
  predictAll?(value: V, ops: readonly PredictedOp[]): V;
  /**
   * Read some pages and return how to merge them into the value. Required
   * when `fold` asks for a page-scoped reload; without it such a request
   * reloads everything.
   */
  loadPages?(
    doc: DocumentHandle,
    pages: readonly PageRef[],
    signal: AbortSignal,
  ): Promise<(value: V) => V>;
  /**
   * Runs after every load (even one that changed nothing) and every event
   * that changed the value: the one place a plugin emits the events this
   * data drives.
   */
  readonly onChanged?: (change: MirrorChange<V>) => void;
}

export interface Mirror<V> {
  /** What the engine confirmed. */
  get(): V;
  /** What the user sees: `get()` with this session's pending changes on top. */
  view(): V;
  /** `idle` until the first load starts; stays `ready` while a reload runs. */
  getStatus(): ResourceStatus;
  /**
   * Load unless it is loaded or loading: a load in flight is shared, and a loaded mirror
   * resolves at once. After a failed load it tries again. Rejects when the load fails.
   */
  ensureLoaded(): Promise<void>;
  /** Reload everything. Joins a running load; rejects when the load fails. */
  refresh(): Promise<void>;
  /**
   * Resolves once no load or page reload is running, including reloads
   * started by events that arrive while it waits. Never rejects.
   */
  settled(): Promise<void>;
}

/** What the kernel hands a mirror: the instance's document, lifetime and store access. */
export interface MirrorEnvironment {
  readonly doc: DocumentHandle;
  readonly lifetime: AbortSignal;
  /** A store cell owned by this instance, revoked when it closes. */
  cell<T>(name: string, initial: T): SliceLease<T>;
  /** Subscribe to the document's confirmed events for the instance's lifetime. */
  onDocumentEvent(listener: (event: DocumentEvent) => void): void;
  /** The document's pending changes, which `view()` shows. */
  readonly changes: ChangeViews;
  /** The document's pages as the user sees them: a page mirror reads a page once the engine has it. */
  readonly pages: PageViewReads;
  /** Wake the store's readers: what `view()` shows changed outside a store write. */
  notify(): void;
  report(error: unknown): void;
}

interface MirrorCell<V> {
  readonly value: V;
  readonly status: ResourceStatus;
}

/** A value that is drawn, which may itself be null or undefined. */
interface Drawn<V> {
  readonly value: V;
  /** The change drawn last, until another event folds or a read lands. */
  readonly change?: QueuedChange;
}

/** The pages to read next, each once, and the changes kept until that read lands. */
interface PagesWanted {
  readonly pages: Map<string, PageRef>;
  readonly keptFor: string[];
}

/** Events that invalidate every mirror: the stream skipped events, or the document moved to new bytes. */
export const isResync = (event: DocumentEvent): boolean =>
  event.type === 'stream.desynced' || event.type === 'document.versioned';

export const statusOfFailure = (error: unknown): ResourceStatus =>
  isPluginError(error, 'permission-denied') ? 'forbidden' : 'error';

/** The `opId` of the change an event belongs to, or null for an event of none. */
export const changeIdOf = (event: DocumentEvent): string | null =>
  'origin' in event ? (event.origin.transaction?.id ?? null) : null;

/** The `opId` of the change whose last event this is, or null. */
export const lastEventOf = (event: DocumentEvent): string | null => {
  const tx = 'origin' in event ? event.origin.transaction : undefined;
  return tx && tx.index === tx.count - 1 ? tx.id : null;
};

/**
 * The changes of this session whose events a mirror folded, every one of
 * them: the mirror holds their answer, so its view stops replaying them, even
 * before the answer itself arrives. An entry goes once its change left the
 * queue.
 */
export function createFoldedChanges(changes: ChangeViews) {
  const folded = new Set<string>();
  return {
    has: (opId: string) => folded.has(opId),
    /** The event folded: when it was a change's last, the change is held. True when that's new. */
    add(event: DocumentEvent): boolean {
      const opId = lastEventOf(event);
      if (opId === null || folded.has(opId) || !changes.find(opId)) return false;
      for (const each of folded) if (!changes.find(each)) folded.delete(each);
      folded.add(opId);
      return true;
    },
  };
}

/**
 * The changes a view shows: the queue's, but those whose events the mirror
 * folded already, and the answered ones a mirror keeps (it asked to read
 * again), each once.
 */
export function showingWith(
  changes: ChangeViews,
  kept: Iterable<{ readonly change: QueuedChange }>,
  folded: { has(opId: string): boolean },
): QueuedChange[] {
  const shown = new Map(
    changes
      .shown()
      .filter((change) => !folded.has(change.opId))
      .map((change) => [change.opId, change]),
  );
  for (const { change } of kept) shown.set(change.opId, change);
  return [...shown.values()];
}

/**
 * Replay changes over a value, in staging order: the shown ones and the
 * answered ones a mirror still shows. A `predict` that throws is reported,
 * and the value shows the truth.
 */
export function replay<V>(
  value: V,
  changes: readonly QueuedChange[],
  predict: MirrorSpec<V>['predict'],
  report: (error: unknown) => void,
  predictAll?: MirrorSpec<V>['predictAll'],
): V {
  const ordered = [...changes].sort((left, right) => left.seq - right.seq);
  let next = value;
  try {
    if (predictAll) {
      const ops = ordered.flatMap((change) => change.shows);
      return ops.length ? predictAll(value, ops) : value;
    }
    if (!predict) return value;
    for (const change of ordered) for (const op of change.shows) next = predict(next, op);
  } catch (error) {
    report(error);
    return value;
  }
  return next;
}

/** A mirror plus the kernel-side `start`, called once the plugin is connected. */
export interface MirrorController<V> {
  readonly mirror: Mirror<V>;
  start(): void;
}

export function createMirror<V>(spec: MirrorSpec<V>, env: MirrorEnvironment): MirrorController<V> {
  const cell = env.cell<MirrorCell<V>>(`mirror/${spec.name}`, {
    value: spec.initial(),
    status: 'idle',
  });
  let started = false;
  /** The reads, one at a time, until nothing more was asked for. */
  let running: Promise<void> | null = null;
  /** What is read next: everything, or some pages. Null: nothing was asked for. */
  let wanted: 'all' | PagesWanted | null = null;
  /** Whether the read that runs is a full load. */
  let loadingAll = false;
  /** Those who wait for the full loads asked for: settled with the outcome of the last one. */
  let fullLoad: { promise: Promise<void>; resolve(): void; reject(error: unknown): void } | null =
    null;
  /** Non-null while a full load runs: the events to replay after it lands. */
  let queued: DocumentEvent[] | null = null;
  /** Non-null while a page reload runs: the events folded since it started, to fold over what it reads. */
  let foldedSince: DocumentEvent[] | null = null;
  /** How many full loads have started: a load clears what was kept before it started. */
  let fullLoads = 0;

  /**
   * Changes of this session the engine answered and the value doesn't hold
   * yet: a fold asked to read again, and that read hasn't landed. `after`: the
   * full loads started before; a later full load that lands holds the change.
   */
  const waiting = new Map<string, { change: QueuedChange; after: number }>();
  /**
   * The value as it is drawn while a change waits: with what the change shows
   * in the place of its event, and every event confirmed since folded over
   * that, so what the engine confirmed later is drawn later, whoever made it.
   * Null when no change waits: the value itself is drawn. Held in a box, since
   * a mirror's value may itself be null or undefined.
   */
  let drawn: Drawn<V> | null = null;
  /**
   * Changes of this session whose events wait for the full load that runs:
   * shown over what is drawn until it lands. `after`: the full loads started
   * before that one.
   */
  const kept = new Map<string, { change: QueuedChange; after: number }>();
  let keptVersion = 0;
  const predicts = !!(spec.predict || spec.predictAll);
  const folded = createFoldedChanges(env.changes);
  /** What the view doesn't replay: the value holds it, or it is drawn in its place. */
  const held = { has: (opId: string) => folded.has(opId) || waiting.has(opId) };

  /** The change of this session an event belongs to, also once it was answered and left the queue. */
  const changeOf = (event: DocumentEvent): QueuedChange | undefined => {
    const opId = changeIdOf(event);
    if (opId === null || !predicts) return undefined;
    return env.changes.find(opId) ?? waiting.get(opId)?.change ?? kept.get(opId)?.change;
  };

  /** Show the change of an event that waits for the running load, until that load lands. */
  const keepUntilLoaded = (event: DocumentEvent): void => {
    const change = changeOf(event);
    // One that waits for a read is drawn in its place already.
    if (!change || waiting.has(change.opId)) return;
    kept.set(change.opId, { change, after: fullLoads - 1 });
    keptVersion += 1;
  };

  const releaseLoadedBy = (load: number): void => {
    const before = kept.size;
    for (const [opId, entry] of kept) if (entry.after < load) kept.delete(opId);
    if (kept.size === before) return;
    keptVersion += 1;
    env.notify();
  };

  /** Several consecutive events can ask for reads for the same change. Draw it once. */
  const drawOver = (previous: Drawn<V> | null, base: V, change: QueuedChange): Drawn<V> => {
    if (spec.predictAll && previous?.change === change) return previous;
    const from = previous ? previous.value : base;
    return {
      value: replay(from, [change], spec.predict, env.report, spec.predictAll),
      change,
    };
  };

  /** An event folded over what is drawn. One that can't be folded there leaves it as it is. */
  const foldDrawn = (from: V, event: DocumentEvent): V => {
    try {
      const result = spec.fold(from, event);
      return isReload(result) ? from : result;
    } catch {
      return from;
    }
  };

  let viewMemo: {
    from: V;
    version: number;
    kept: number;
    shown: readonly Pick<QueuedChange, 'seq' | 'shows'>[];
    view: V;
  } | null = null;
  const view = (): V => {
    const value = cell.read().value;
    if (!predicts) return value;
    const from = drawn ? drawn.value : value;
    const version = env.changes.version();
    const cached = viewMemo?.from === from ? viewMemo : null;
    if (cached && cached.version === version && cached.kept === keptVersion) {
      return cached.view;
    }
    const changes = showingWith(env.changes, kept.values(), held);
    // An answer can leave the queue after its last event already took it out
    // of this view. A hold, in contrast, can replace its ops in the same entry.
    if (
      cached &&
      cached.shown.length === changes.length &&
      changes.every(
        ({ seq, shows }, index) =>
          cached.shown[index]!.seq === seq && cached.shown[index]!.shows === shows,
      )
    ) {
      cached.version = version;
      cached.kept = keptVersion;
      return cached.view;
    }
    const next = replay(from, changes, spec.predict, env.report, spec.predictAll);
    const shown = changes.map(({ seq, shows }) => ({ seq, shows }));
    viewMemo = { from, version, kept: keptVersion, shown, view: next };
    return next;
  };

  const announce = (change: MirrorChange<V>): void => {
    try {
      spec.onChanged?.(change);
    } catch (error) {
      env.report(error);
    }
  };

  /** Write a folded value. False when it is the value already, or the instance closed. */
  const commit = (next: V, change: Omit<MirrorChange<V>, 'previous' | 'next'>): boolean => {
    const previous = cell.read().value;
    if (next === previous) return false;
    if (!cell.write({ ...cell.read(), value: next })) return false;
    announce({ ...change, previous, next });
    return true;
  };

  const reloadInBackground = (): void => {
    void refresh().catch(() => {
      /* the failure is reported through getStatus() */
    });
  };

  /** Read these pages: now, or with whatever else is asked for while a read runs. */
  const reloadPagesInBackground = (pages: readonly PageRef[], waitingFor: string | null): void => {
    // A full load that comes next reads them too.
    if (wanted !== 'all') {
      wanted ??= { pages: new Map(), keptFor: [] };
      for (const page of pages) wanted.pages.set(encodePageKey(page), page);
      if (waitingFor !== null) wanted.keptFor.push(waitingFor);
    }
    read();
  };

  /**
   * An event that can't be folded: read what it asks for. Its change, when it
   * is one of ours, waits for that read: the caller draws it in the event's place.
   */
  const readFor = (asked: MirrorReload, event: DocumentEvent): QueuedChange | null => {
    const change = changeOf(event) ?? null;
    if (change) {
      waiting.set(change.opId, { change, after: fullLoads });
      kept.delete(change.opId);
      keptVersion += 1;
    }
    const pages = asked[RELOAD];
    if (pages === 'all' || !spec.loadPages) reloadInBackground();
    else reloadPagesInBackground(pages, change?.opId ?? null);
    return change;
  };

  const reloadPages = async (request: PagesWanted): Promise<void> => {
    const pages = [...request.pages.values()];
    // What the read is merged into: the value from before the events that arrive while it runs,
    // and what was drawn then, when a change waits for another read than this one.
    const base = cell.read().value;
    const others = [...waiting.keys()].some((opId) => !request.keptFor.includes(opId));
    const drawnBase = others ? drawn : null;
    const since: DocumentEvent[] = [];
    foldedSince = since;
    let next: V;
    let nextDrawn: Drawn<V> | null;
    try {
      const merge = await spec.loadPages!(env.doc, pages, env.lifetime);
      foldedSince = null;
      if (!cell.live) return;
      next = merge(base);
      nextDrawn = drawnBase && { value: merge(drawnBase.value) };
    } catch (error) {
      foldedSince = null;
      if (isPluginError(error, 'instance-closed') || !cell.live) return;
      env.report(error);
      // What a page read couldn't read, a full load does.
      wantAll();
      return;
    }
    // The engine may have made the read before the events that arrived meanwhile. Folded over
    // what it read, in the order they arrived, each holds in the value once, as it did when it
    // was folded at arrival. One that can't be folded there is read for next, and drawn.
    const waitingOn = new Set<string>();
    for (const event of since) {
      let result: V | MirrorReload;
      try {
        result = spec.fold(next, event);
      } catch (error) {
        env.report(error);
        wantAll();
        continue;
      }
      if (isReload(result)) {
        const change = readFor(result, event);
        if (!change) continue;
        waitingOn.add(change.opId);
        nextDrawn = drawOver(nextDrawn, next, change);
        continue;
      }
      next = result;
      if (nextDrawn) nextDrawn = { value: foldDrawn(nextDrawn.value, event) };
    }
    // What the read brought holds the changes it was for, but one that waits for the next read too.
    for (const opId of request.keptFor) if (!waitingOn.has(opId)) waiting.delete(opId);
    const previous = cell.read().value;
    drawn = waiting.size > 0 ? nextDrawn : null;
    keptVersion += 1;
    cell.write({ ...cell.read(), value: next });
    announce({ cause: 'load', event: null, pages, previous, next });
    env.notify();
  };

  const applyEvent = (event: DocumentEvent): void => {
    let result: V | MirrorReload;
    try {
      result = spec.fold(cell.read().value, event);
    } catch (error) {
      env.report(error);
      if (!spec.onDemand || started) reloadInBackground();
      return;
    }
    if (isReload(result)) {
      // An on-demand mirror nobody has asked for reads everything fresh when someone does.
      if (spec.onDemand && !started) return;
      const change = readFor(result, event);
      if (!change) return;
      drawn = drawOver(drawn, cell.read().value, change);
      keptVersion += 1;
      env.notify();
      return;
    }
    if (predicts && folded.add(event)) keptVersion += 1;
    // What is drawn takes the event too, before anything is told the value changed.
    let redrawn = false;
    if (drawn) {
      const next = foldDrawn(drawn.value, event);
      redrawn = next !== drawn.value;
      drawn = { value: next };
      keptVersion += 1;
    }
    const written = commit(result, { cause: 'event', event, pages: null });
    if (redrawn && !written) env.notify();
  };

  env.onDocumentEvent((event) => {
    if (!cell.live) return;
    if (isResync(event)) {
      if (started) reloadInBackground();
      return;
    }
    if (queued) {
      // Folded once the running load lands: shown until then.
      queued.push(event);
      keepUntilLoaded(event);
    } else {
      // Noted before it is folded: whoever is told of it may send the next event at once,
      // and that one arrived after it. An event that starts a page reload finds none running.
      foldedSince?.push(event);
      applyEvent(event);
    }
  });

  /**
   * Fold the events that waited for a full load, in the order they arrived. One that
   * arrives meanwhile (whoever is told of a change may send it at once) waits behind them.
   */
  const replayQueued = (skips: (event: DocumentEvent) => boolean): void => {
    const pending = queued ?? [];
    try {
      for (let index = 0; index < pending.length; index += 1) {
        const event = pending[index]!;
        if (!skips(event)) applyEvent(event);
      }
    } finally {
      queued = null;
    }
  };

  const loadOnce = async (): Promise<void> => {
    if (spec.readable && !spec.readable()) {
      cell.write({ ...cell.read(), status: 'forbidden' });
      return;
    }
    if (cell.read().status !== 'ready') cell.write({ ...cell.read(), status: 'loading' });
    const load = ++fullLoads;
    queued = [];
    let loaded: { value: V; cursor?: number };
    try {
      loaded = await spec.load(env.doc, env.lifetime);
    } catch (error) {
      if (!cell.live || isPluginError(error, 'instance-closed')) {
        queued = null;
        return;
      }
      cell.write({ ...cell.read(), status: statusOfFailure(error) });
      replayQueued(() => false);
      // The value holds the changes whose events waited: they are no longer shown over it.
      releaseLoadedBy(load + 1);
      throw error;
    }
    if (!cell.live) {
      queued = null;
      return;
    }
    const previous = cell.read().value;
    // The load holds every change that waited for a read. What waits from here on, the replay finds.
    waiting.clear();
    drawn = null;
    keptVersion += 1;
    cell.write({ value: loaded.value, status: 'ready' });
    announce({ cause: 'load', event: null, pages: 'all', previous, next: loaded.value });
    const cursor = loaded.cursor ?? null;
    replayQueued((event) => {
      const serverId = 'origin' in event ? event.origin.serverSequence : null;
      return cursor !== null && serverId !== null && serverId <= cursor;
    });
    releaseLoadedBy(load);
  };

  /** A full load, then its outcome for those who wait, unless another was asked for meanwhile. */
  const loadAll = async (): Promise<void> => {
    loadingAll = true;
    let failure: { error: unknown } | null = null;
    try {
      await loadOnce();
    } catch (error) {
      failure = { error };
    }
    loadingAll = false;
    if (wanted === 'all' && cell.live) return;
    const waiting = fullLoad;
    fullLoad = null;
    if (failure) waiting?.reject(failure.error);
    else waiting?.resolve();
  };

  /** One read after another, until nothing more was asked for. */
  const readWanted = async (): Promise<void> => {
    try {
      while (wanted !== null) {
        const next = wanted;
        wanted = null;
        if (next === 'all') await loadAll();
        else await reloadPages(next);
        if (!cell.live) wanted = null;
      }
    } finally {
      // In the same step as the last look at `wanted`: what is asked for after it starts anew.
      running = null;
      // A full load the closing instance dropped: those who wait for it wait no longer.
      const waitingForLoad = fullLoad;
      fullLoad = null;
      waitingForLoad?.resolve();
    }
  };

  /**
   * Read what was asked for, or leave it to the reads that run: one read at
   * a time, so a read never lands after one that started later.
   */
  function read(): void {
    if (running) return;
    let ended!: () => void;
    // Named before its first step runs: whatever that step makes ask again joins it.
    running = new Promise<void>((resolve) => (ended = resolve));
    void readWanted().then(ended, ended);
  }

  /** A full load comes next, whatever pages were asked for. */
  function wantAll(): void {
    started = true;
    wanted = 'all';
  }

  /** Settles with the full load that runs or comes next: page reloads after it are not waited for. */
  function whenLoaded(): Promise<void> {
    if (!fullLoad) {
      let settle!: { resolve(): void; reject(error: unknown): void };
      const promise = new Promise<void>((resolve, reject) => (settle = { resolve, reject }));
      fullLoad = { promise, ...settle };
    }
    return fullLoad.promise;
  }

  function refresh(): Promise<void> {
    wantAll();
    const loaded = whenLoaded();
    read();
    return loaded;
  }

  return {
    mirror: {
      get: () => cell.read().value,
      view,
      getStatus: () => cell.read().status,
      ensureLoaded: () => {
        // A full load that runs, or comes next, is shared.
        if (loadingAll || wanted === 'all') return whenLoaded();
        if (cell.read().status === 'ready') return Promise.resolve();
        return refresh();
      },
      refresh,
      async settled() {
        while (running) await running;
      },
    },
    start() {
      if (!started && !spec.onDemand) reloadInBackground();
    },
  };
}
