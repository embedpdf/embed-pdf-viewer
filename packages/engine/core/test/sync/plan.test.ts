import { describe, expect, it } from 'vitest';

import { permissionFlagsOf } from '../../src/auth/scope';
import { EngineErrorCode } from '../../src/errors/EngineErrorCode';
import { decodeSyncKey, encodeSyncKey } from '../../src/sync/key';
import { commitSyncPlan, planSyncApply } from '../../src/sync/plan';
import type { SyncAuthorContext } from '../../src/sync/rights';
import type { SyncState } from '../../src/sync/state';
import type { SyncAnnotation, SyncRecord } from '../../src/sync/types';
import { DEFAULT_BUNDLE_LIMITS } from '../../src/transfer/bundleLimits';
import {
  deviceTables,
  expectedOf,
  latestOf,
  PAGE_A,
  PAGE_B,
  Random,
  randomEdit,
  SimDevice,
  SimFile,
  SyncNetwork,
} from '../helpers/syncDevices';

const NOTE = 'named:3:file-note';
const NO_OWNER = { author: null, userId: null, createdBy: null, groupId: null };
const NOTE_POPUP = 'base:3:obj:11';
const REPLY = 'named:3:file-reply';

function record(
  key: string,
  [n, session]: [number, string],
  data: Partial<SyncAnnotation> | Record<string, unknown> | null = {},
): SyncRecord {
  return {
    type: 'annotation',
    key: decodeSyncKey(key)!,
    rev: { n, session },
    data: data
      ? ({
          subtype: 'square',
          page: PAGE_A,
          nm: null,
          reply: null,
          contents: '',
          ...data,
        } as SyncAnnotation)
      : null,
    resources: {},
  };
}
const replyTo = (key: string) => ({
  subtype: 'text',
  reply: { to: decodeSyncKey(key)!, type: 'reply' },
});
const popupOf = (key: string) => ({ subtype: 'popup', parent: decodeSyncKey(key)! });
const device = () => new SimDevice('me', new SimFile(), false);
const keysOf = (records: readonly SyncRecord[]) => records.map((item) => encodeSyncKey(item.key));
const lastWrites = (on: SimDevice) =>
  on.plans
    .at(-1)!
    .writes.map((write) =>
      write.type === 'remove'
        ? ['remove', ...write.members.map(encodeSyncKey)]
        : [write.type, encodeSyncKey(write.record.key)],
    );

describe('planSyncApply', () => {
  it('applies a later record, and leaves an equal or earlier one superseded', () => {
    const on = device();
    expect(
      on.receive([record(NOTE, [2, 'b'], { subtype: 'text', contents: 'two' })]).applied,
    ).toHaveLength(1);
    const again = on.receive([
      record(NOTE, [2, 'b'], { subtype: 'text', contents: 'two' }),
      record(NOTE, [2, 'a'], { subtype: 'text', contents: 'earlier' }),
      record(NOTE, [1, 'z'], { subtype: 'text', contents: 'earlier' }),
    ]);
    expect(again.superseded).toHaveLength(3);
    expect(on.plans.at(-1)!.writes).toEqual([]);
    expect(on.annotationAt(NOTE)!.contents).toBe('two');
  });

  it('drops what is not valid, with its reason, and throws for none of it', () => {
    const cases: Array<[SyncRecord, string]> = [
      [record('named:3:a', [0, 's']), 'invalid-revision'],
      [record('named:3:a', [1.5, 's']), 'invalid-revision'],
      [record('named:3:a', [Number.MAX_SAFE_INTEGER + 1, 's']), 'invalid-revision'],
      [record('named:3:a', [1, ''], {}), 'invalid-revision'],
      [
        { ...record('named:3:a', [1, 's']), key: { kind: 'named', name: 'a' } as never },
        'invalid-key',
      ],
      [record('base:3:obj:99', [1, 's']), 'invalid-key'],
      [record('named:3:a', [1, 's'], { page: PAGE_B }), 'invalid-key'],
      [record('named:3:a', [1, 's'], replyTo('named:7:file-square')), 'invalid-link'],
      [record('named:3:a', [1, 's'], replyTo('named:3:a')), 'invalid-link'],
      [
        record('named:3:a', [1, 's'], {
          subtype: 'text',
          reply: { to: decodeSyncKey(NOTE)!, type: 'other' },
        }),
        'invalid-link',
      ],
      [record('named:3:a', [1, 's'], { subtype: 'popup', parent: null }), 'invalid-link'],
      [record('named:3:a', [1, 's'], { subtype: 'widget' }), 'unsupported-kind'],
      [record('named:3:a', [1, 's'], { subtype: 'unsupported' }), 'unsupported-kind'],
      [record('named:3:a', [1, 's'], { subtype: 7 }), 'unsupported-kind'],
      [{ ...record('named:3:a', [1, 's']), type: 'form' as never }, 'unsupported-kind'],
      [{ ...record('named:3:a', [1, 's']), owner: NO_OWNER }, 'invalid-owner'],
      [
        { ...record('named:3:a', [1, 's'], null), owner: { userId: 'x' } as never },
        'invalid-owner',
      ],
    ];
    const on = device();
    const result = on.receive(cases.map(([item]) => item));
    expect(result.dropped.map((drop) => drop.reason)).toEqual(cases.map(([, reason]) => reason));
    expect(result.applied).toEqual([]);
    expect(on.plans.at(-1)!.writes).toEqual([]);
  });

  it('refuses a call with more records than the items limit, before it changes anything', () => {
    const on = device();
    const records = [record('named:3:a', [1, 's']), record('named:3:b', [1, 's'])];
    expect(() =>
      planSyncApply({
        state: on.state,
        records,
        document: on.view,
        limits: { ...DEFAULT_BUNDLE_LIMITS, items: 1 },
      }),
    ).toThrow(expect.objectContaining({ code: EngineErrorCode.PayloadTooLarge }));
  });

  it.each(['client', 'server'] as const)(
    'keeps every trusted %s row across transfers at the waiting limit',
    (order) => {
      const on = new SimDevice('me', new SimFile(), order === 'server');
      const tables = deviceTables();
      const limits = { ...DEFAULT_BUNDLE_LIMITS, items: 2 };
      const parent = record('named:3:missing', [1, 's']);
      const children = ['a', 'b', 'c'].map((name) =>
        record(`named:3:${name}`, [1, 's'], replyTo('named:3:missing')),
      );
      const other = record('named:3:other', [1, 's']);
      let state = on.state;
      const deliver = (records: SyncRecord[]) => {
        const plan = planSyncApply({ state, records, document: on.view, limits });
        state = commitSyncPlan(tables, plan);
        expect(plan.result.dropped).toEqual([]);
        return plan;
      };
      expect(deliver(children.slice(0, 2)).result.waiting).toHaveLength(2);
      expect(deliver([other, children[2]!]).result).toMatchObject({
        applied: [other],
        waiting: [children[2]],
      });
      expect(state.waiting.size).toBe(3);
      expect(deliver([parent]).writes).toHaveLength(4);
      expect(state.waiting.size).toBe(0);
      expect(state.waitingByLink.size).toBe(0);
      expect(state.records.size).toBe(5);
    },
  );

  it('places each checked early reply directly after its parent within a transfer', () => {
    const on = device();
    const author = {
      author: { identity: { userId: 'Ann' }, scope: ['*'] },
      permissionFlags: permissionFlagsOf(null),
      protection: null,
    };
    const records = ['a', 'b'].flatMap((name) => [
      record('named:3:' + name + '-reply', [1, 's'], replyTo('named:3:' + name)),
      record('named:3:' + name, [1, 's']),
    ]);
    expect(on.receive(records, author).applied).toEqual(records);
    expect(lastWrites(on)).toEqual([
      ['create', 'named:3:a'],
      ['create', 'named:3:a-reply'],
      ['create', 'named:3:b'],
      ['create', 'named:3:b-reply'],
    ]);
  });

  it('drops a checked input that exceeds the waiting limits as waiting-full', () => {
    const on = device();
    const author = {
      author: { identity: { userId: 'writer' }, scope: ['*'] },
      permissionFlags: permissionFlagsOf(null),
      protection: null,
    };
    const tables = deviceTables();
    let state: SyncState = on.state;
    const limits = { ...DEFAULT_BUNDLE_LIMITS, items: 3 };
    const reasons: string[] = [];
    for (const name of ['a', 'b', 'c', 'd']) {
      const plan = planSyncApply({
        state,
        records: [record(`named:3:${name}`, [1, 's'], replyTo('named:3:absent'))],
        author,
        document: on.view,
        limits,
      });
      state = commitSyncPlan(tables, plan);
      reasons.push(...plan.result.dropped.map((drop) => drop.reason));
    }
    expect(state.waiting.size).toBe(3);
    expect(reasons).toEqual(['waiting-full']);

    const tight = { ...DEFAULT_BUNDLE_LIMITS, manifestBytes: 200 };
    const big = planSyncApply({
      state: on.state,
      records: [
        record('named:3:big', [1, 's'], {
          ...replyTo('named:3:absent'),
          contents: 'x'.repeat(300),
        }),
      ],
      document: on.view,
      limits: tight,
      author,
    });
    expect(big.result.dropped.map((drop) => drop.reason)).toEqual(['waiting-full']);
  });

  it('makes an annotation whose record has no name under its key, and finds it by the key after', () => {
    const on = device();
    on.receive([record('named:3:k', [1, 's'], { nm: null, contents: 'one' })]);
    expect(on.annotationAt('named:3:k')!.nm).toBeNull();
    on.receive([record('named:3:k', [2, 's'], { nm: null, contents: 'two' })]);
    expect(lastWrites(on)).toEqual([['update', 'named:3:k']]);
    expect(on.annotationAt('named:3:k')!.contents).toBe('two');
  });

  it("applies a record whose name is not its key's, for a named key and a base key", () => {
    const on = device();
    const result = on.receive([
      record(NOTE, [1, 'x'], { subtype: 'text', nm: 'another-name', open: false }),
      record('base:3:obj:12', [1, 'x'], { nm: 'given' }),
      record('named:3:made', [1, 'x'], { nm: 'not-made' }),
    ]);
    expect(result.dropped).toEqual([]);
    expect(result.applied).toHaveLength(3);
    expect(on.annotationAt(NOTE)!.nm).toBe('another-name');
    expect(on.annotationAt(REPLY)).not.toBeNull();
    expect(on.annotationAt('base:3:obj:12')!.nm).toBe('given');
    expect(on.annotationAt('named:3:made')!.nm).toBe('not-made');
  });

  it('removes a deleted annotation with what links to it, which waits for it and comes back with it', () => {
    const on = device();
    const result = on.receive([record(NOTE, [1, 'x'], null)]);
    expect(result.applied).toHaveLength(1);
    expect(lastWrites(on)).toEqual([['remove', NOTE, NOTE_POPUP, REPLY]]);
    expect([...on.state.waiting.keys()].sort()).toEqual([NOTE_POPUP, REPLY]);
    expect(on.state.waiting.get(REPLY)!.rev).toEqual({ n: 0, session: '' });

    // A reply's own record replaces its waiting copy while it waits.
    on.receive([record(REPLY, [1, 'y'], { ...replyTo(NOTE), contents: 'changed while away' })]);
    expect(on.state.waiting.get(REPLY)!.rev).toEqual({ n: 1, session: 'y' });

    on.receive([record(NOTE, [2, 'x'], { subtype: 'text', nm: 'file-note', open: false })]);
    expect(lastWrites(on).map(([type, key]) => [type, key])).toEqual([
      ['create', NOTE],
      ['create', NOTE_POPUP],
      ['create', REPLY],
    ]);
    expect(on.annotationAt(REPLY)!.contents).toBe('changed while away');
    expect(on.state.waiting.size).toBe(0);
  });

  it('shows no annotations that link in a circle: they wait', () => {
    const on = device();
    // The note would reply to its own reply.
    const result = on.receive([record(NOTE, [1, 'x'], { ...replyTo(REPLY), nm: 'file-note' })]);
    expect(keysOf(result.waiting)).toEqual([NOTE]);
    expect(on.annotationAt(NOTE)).toBeNull();
    expect(on.annotationAt(REPLY)).toBeNull();
    expect([...on.state.waiting.keys()].sort()).toEqual([NOTE_POPUP, NOTE, REPLY]);

    const pair = device();
    pair.receive([
      record('named:3:a', [1, 'x'], replyTo('named:3:b')),
      record('named:3:b', [1, 'x'], replyTo('named:3:a')),
    ]);
    expect(pair.annotationAt('named:3:a')).toBeNull();
    expect(pair.annotationAt('named:3:b')).toBeNull();
  });

  it("gives an annotation one popup: the file's first, then the one whose key sorts first", () => {
    const on = device();
    const late = on.receive([record('named:3:a', [1, 'x'], popupOf(NOTE))]);
    expect(keysOf(late.waiting)).toEqual(['named:3:a']);

    on.receive([record(NOTE_POPUP, [1, 'x'], null)]);
    expect(on.annotationAt('named:3:a')).not.toBeNull();

    on.receive([record('named:3:0', [1, 'x'], popupOf(NOTE))]);
    expect(lastWrites(on)).toEqual([
      ['remove', 'named:3:a'],
      ['create', 'named:3:0'],
    ]);
    expect(on.state.waiting.has('named:3:a')).toBe(true);
  });

  it('keeps aside what arrives for an annotation with an unanswered write: the latest of it', () => {
    const on = device();
    const state: SyncState = {
      ...on.state,
      server: {
        keptAside: new Map(),
        unanswered: new Map([[NOTE, [{ submissionId: 'op', rev: { n: 1, session: 'me' } }]]]),
      },
    };
    const plan = planSyncApply({
      state,
      records: [
        record(NOTE, [3, 'x'], { subtype: 'text', contents: 'three' }),
        record(NOTE, [2, 'x'], { subtype: 'text', contents: 'two' }),
      ],
      document: on.view,
    });
    expect(plan.writes).toEqual([]);
    expect(keysOf(plan.result.keptAside)).toEqual([NOTE]);
    expect(plan.result.superseded).toHaveLength(1);
    expect(plan.pending.server!.keptAside.get(NOTE)!.rev.n).toBe(3);
  });

  it('ends the same when a snapshot is applied in parts, in any order of the parts', () => {
    const random = new Random(77);
    const network = new SyncNetwork({ devices: 2 });
    for (let edit = 0; edit < 60; edit += 1) {
      network.edit(edit % 2, (author) => randomEdit(author, random));
      if (network.pending.length > 0) network.deliverOne(random);
    }
    const snapshot = [...latestOf(network.sent).values()];
    const expected = expectedOf(latestOf(snapshot), network.file);
    for (let run = 0; run < 10; run += 1) {
      const order = [...snapshot].sort(() => random.next() - 0.5);
      const on = new SimDevice('reader', network.file, false);
      while (order.length > 0) on.receive(order.splice(0, 1 + random.int(5)));
      expect(on.snapshot()).toEqual(expected);
    }
  });
});

describe('planSyncApply and owners', () => {
  const owner = { author: 'Ann', userId: 'ann', createdBy: 'ann', groupId: null };

  it('keeps the owner a trusted delete names', () => {
    const on = device();
    on.receive([{ ...record(NOTE, [1, 'x'], null), owner }]);
    expect(on.state.records.get(NOTE)).toMatchObject({
      rev: { n: 1, session: 'x' },
      data: null,
      owner,
    });
    on.receive([record('named:3:none', [1, 'x'], null)]);
    expect(on.state.records.get('named:3:none')).toMatchObject({
      rev: { n: 1, session: 'x' },
      data: null,
    });
  });

  it('takes the owner of a delete applied as an author from what is there, not from the record', () => {
    const on = device();
    const as = {
      author: { identity: { userId: 'admin', displayName: 'Admin' }, scope: ['*'] },
      permissionFlags: permissionFlagsOf(null),
      protection: null,
    };
    on.receive([{ ...record(NOTE, [1, 'x'], null), owner }], as);
    expect(on.state.records.get(NOTE)!.owner).toEqual(NO_OWNER);
  });
});

describe('planSyncApply as an author', () => {
  const flags = permissionFlagsOf(null);
  const as = (
    userId: string,
    scope: string[],
    extra: Partial<SyncAuthorContext> = {},
  ): SyncAuthorContext => ({
    author: { identity: { userId, displayName: userId }, scope },
    permissionFlags: flags,
    protection: null,
    ...extra,
  });
  const selfOnly = ['doc.annotate.modify', 'annotations:update:self', 'annotations:delete:self'];
  const bens = (rev: [number, string]) =>
    record('named:3:bens', rev, {
      userId: 'ben',
      author: 'ben',
      createdBy: 'ben',
      modifiedBy: 'ben',
      contents: 'ben',
    });

  it("applies an admin's delete of someone else's annotation", () => {
    const on = device();
    on.receive([bens([1, 'b'])], as('ben', selfOnly));
    const result = on.receive([record('named:3:bens', [2, 'a'], null)], as('admin', ['*']));
    expect(result.applied).toHaveLength(1);
    expect(on.annotationAt('named:3:bens')).toBeNull();
  });

  it("drops a :self author's change to someone else's annotation", () => {
    const on = device();
    on.receive([bens([1, 'b'])], as('ben', selfOnly));
    const result = on.receive(
      [
        record('named:3:bens', [2, 'm'], { contents: 'mallory' }),
        record('named:3:bens', [3, 'm'], null),
      ],
      as('mallory', selfOnly),
    );
    expect(result.dropped.map((drop) => drop.reason)).toEqual([
      'permission-denied',
      'permission-denied',
    ]);
    expect(on.annotationAt('named:3:bens')!.contents).toBe('ben');
  });

  it('stamps what an author writes as their own write would be', () => {
    const on = device();
    on.receive(
      [record('named:3:new', [1, 'b'], { userId: 'someone else', author: 'forged' })],
      as('ben', selfOnly),
    );
    const made = on.annotationAt('named:3:new')!;
    expect([made.userId, made.author, made.createdBy, made.modifiedBy, made.importedBy]).toEqual([
      'ben',
      'ben',
      'ben',
      'ben',
      null,
    ]);
    on.receive(
      [record('named:3:new', [2, 'a'], { contents: 'moderated', userId: 'admin' })],
      as('admin', ['*']),
    );
    const moderated = on.annotationAt('named:3:new')!;
    expect([moderated.userId, moderated.createdBy, moderated.modifiedBy]).toEqual([
      'ben',
      'ben',
      'admin',
    ]);
  });

  it('refuses every record in a document whose signatures forbid annotating', () => {
    const on = device();
    const protection = {
      enforced: 'fill' as const,
      judged: 'fill' as const,
      certification: null,
      fieldLocks: [],
      policyVersion: 1,
    };
    const result = on.receive([record('named:3:a', [1, 's'])], as('admin', ['*'], { protection }));
    expect(result.dropped.map((drop) => drop.reason)).toEqual(['protected-document']);
  });

  it('refuses an author with no user id with InvalidArg once, before any record is looked at', () => {
    const on = device();
    const kiosk: SyncAuthorContext = {
      author: { identity: { displayName: 'Kiosk' }, scope: ['*'] },
      permissionFlags: flags,
      protection: null,
    };
    // Not a drop per record: an invalid record, and no record at all, throw the same.
    for (const records of [[record('named:3:a', [1, 's']), record('base:9:obj:1', [1, 's'])], []]) {
      expect(() =>
        planSyncApply({ state: on.state, records, document: on.view, author: kiosk }),
      ).toThrow(expect.objectContaining({ code: EngineErrorCode.InvalidArg }));
    }
  });
});

describe('planSyncApply with changes that wait for their annotation', () => {
  const NAME = 'named:3:ben:note';
  const as = (userId: string, scope: string[]): SyncAuthorContext => ({
    author: { identity: { userId }, scope, namePrefix: userId + ':' },
    permissionFlags: permissionFlagsOf(null),
    protection: null,
  });
  const selfOnly = [
    'annotations:create:self',
    'annotations:update:self',
    'annotations:delete:self',
  ];
  const moderator = [...selfOnly, 'annotations:update:all', 'annotations:delete:all'];
  interface Message {
    readonly author: SyncAuthorContext;
    readonly record: SyncRecord;
  }
  const message = (
    author: SyncAuthorContext,
    n: number,
    session: string,
    contents: string | null,
  ) => ({
    author,
    record: record(NAME, [n, session], contents === null ? null : { contents }),
  });
  const note = message(as('ben', selfOnly), 1, 'ben', 'original');
  /** The contents of the note once the messages have arrived in this order; `null` when it isn't there. */
  function after(...messages: Message[]) {
    const on = device();
    for (const { author, record } of messages) on.receive([record], author);
    expect(on.state.unconfirmed.size).toBe(0);
    return on.annotationAt(NAME)?.contents ?? null;
  }

  it.each([
    ['edit', 'moderated'],
    ['delete', null],
  ])(
    "applies a moderator's %s in every order, though someone else sends its revision",
    (_, contents) => {
      const real = message(as('carol', moderator), 2, 'carol', contents);
      const copy = message(as('mallory', selfOnly), 2, 'carol', 'forged');
      for (const order of [
        [note, real, copy],
        [note, copy, real],
        [real, note, copy],
        [copy, note, real],
        [real, copy, note],
        [copy, real, note],
      ]) {
        expect(after(...order)).toBe(contents);
      }
    },
  );

  it('keeps the first of two allowed changes with one revision, also when they waited', () => {
    const carols = message(as('carol', moderator), 2, 'same', 'from carol');
    const danas = message(as('dana', moderator), 2, 'same', 'from dana');
    expect(after(note, carols, danas)).toBe('from carol');
    expect(after(carols, danas, note)).toBe('from carol');
    expect(after(note, danas, carols)).toBe('from dana');
    expect(after(danas, carols, note)).toBe('from dana');
  });

  it.each([
    ['its permissions in another order', { scope: [...moderator].reverse() }],
    ['one more permission', { scope: [...moderator, 'annotations:set-group:all'] }],
    ['a new display name', { identity: { userId: 'carol', displayName: 'Carol' } }],
  ])('counts a waiting change once when its author sends it again with %s', (_, changed) => {
    const on = device();
    const { author, record: removal } = message(as('carol', moderator), 2, 'carol', null);
    expect(on.receive([removal], author).waiting).toEqual([removal]);
    const usage = on.state.waitingUsage;
    const again = structuredClone(removal);
    const context = { ...author, author: { ...author.author, ...changed } };
    expect(on.receive([again], context).superseded).toEqual([again]);
    expect(on.state.unconfirmed.get(NAME)).toHaveLength(1);
    expect(on.state.waitingUsage).toEqual(usage);
  });

  it('checks a waiting change with the rights it came with, and a later one with its own', () => {
    const before = message(as('carol', selfOnly), 2, 'carol', 'moderated');
    const promoted = { ...before, author: as('carol', moderator) };
    expect(after(before, promoted, note)).toBe('original');
    expect(after(before, promoted, note, promoted)).toBe('moderated');
  });
});
