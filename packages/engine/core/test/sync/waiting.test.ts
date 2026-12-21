import { describe, expect, it, vi } from 'vitest';

import { permissionFlagsOf } from '../../src/auth/scope';
import { decodeSyncKey, encodeSyncKey } from '../../src/sync/key';
import { commitSyncPlan, planSyncApply, SyncPlanner } from '../../src/sync/plan';
import { syncLinksOf } from '../../src/sync/recordChecks';
import { checkSyncRecord, type SyncAuthorContext } from '../../src/sync/rights';
import type { SyncAnnotation, SyncRecord } from '../../src/sync/types';
import type { ResourceId } from '../../src/transfer/bundle';
import {
  DEFAULT_BUNDLE_LIMITS,
  manifestBytesOf,
  type BundleLimits,
} from '../../src/transfer/bundleLimits';
import { deviceTables, PAGE_A, SimDevice, SimFile, withSeed } from '../helpers/syncDevices';

const key = (name: string) => decodeSyncKey('named:3:' + name)!;
const row = (name: string, parent?: string, n = 1): SyncRecord => ({
  type: 'annotation',
  key: key(name),
  rev: { n, session: 'session' },
  data: {
    subtype: 'text',
    page: PAGE_A,
    nm: name,
    contents: 'é',
    modifiedBy: 'forged',
    reply: parent ? { to: key(parent), type: 'reply' } : null,
  } as SyncAnnotation,
  resources: {},
});
const deleted = (name: string, n = 2): SyncRecord => ({ ...row(name, undefined, n), data: null });
const writer = (userId: string, namePrefix?: string): SyncAuthorContext => ({
  author: { identity: { userId }, scope: ['*'], namePrefix },
  permissionFlags: permissionFlagsOf(null),
  protection: null,
});
const ana = writer('Ana');
const ben = writer('Ben');
const carol = writer('Carol');
const full = (authorId: string, ...records: SyncRecord[]) =>
  records.map((record) => ({ record, reason: 'waiting-full', authorId }));
const file = (name: string, id: ResourceId, n = 1): SyncRecord => ({
  ...row(name, 'later', n),
  resources: { file: id },
});
const first = `sha256-${'a'.repeat(64)}` as const;
const second = `sha256-${'b'.repeat(64)}` as const;

function receiver(overrides: Partial<BundleLimits> = { items: 2 }) {
  const device = new SimDevice('receiver', new SimFile([]), false);
  device.view.resourceBytesOf = (id) => (id === first ? 1000 : 2000);
  const limits = { ...DEFAULT_BUNDLE_LIMITS, ...overrides };
  const send = (author: SyncAuthorContext | undefined, ...records: SyncRecord[]) =>
    device.receive(records, author, limits);
  const standing = (name: string) => device.state.records.get(encodeSyncKey(key(name)));
  return { device, send, standing };
}

describe('admitting a checked wait', () => {
  it('refuses hidden replacements together and still shows the child of a refused move', () => {
    const { send, standing, device } = receiver({ manifestBytes: 1 });
    const names = Array.from({ length: 64 }, (_, i) => 'reply-' + i);
    send(ana, row('gone'), row('visible'), ...names.map((name) => row(name, 'gone')));
    send(ana, deleted('gone'));
    const edits = names.map((name, i) => {
      const edit = row(name, i ? names[i - 1] : 'gone', 2);
      return { ...edit, data: { ...edit.data!, contents: 'larger' } };
    });
    const move = row('visible', names.at(-1), 2);
    const child = row('child', 'visible');
    const independent = row('independent');
    const receive = vi.spyOn(SyncPlanner.prototype, 'receive');
    try {
      const result = send(ana, independent, ...edits, move, child);
      expect(result.applied).toEqual([independent, child]);
      expect(result.dropped).toEqual(full('Ana', ...edits, move));
      expect(device.state.waiting.size).toBe(names.length);
      expect(standing('visible')?.rev.n).toBe(1);
      expect(standing('reply-63')?.rev.n).toBe(1);
      expect(receive.mock.calls.filter(([r]) => r === independent).length).toBeLessThanOrEqual(3);
    } finally {
      receive.mockRestore();
    }
  });

  it.each([false, true])(
    'refuses all candidate revisions together without replaying the batch (reverse %s)',
    (reverse) => {
      const { send, standing } = receiver({ manifestBytes: 1 });
      const edits = Array.from({ length: 64 }, (_, i) =>
        row('one', reverse ? 'missing-' + i : 'missing', i + 2),
      );
      if (reverse) edits.reverse();
      const usable = row('one');
      const independent = row('other');
      const receive = vi.spyOn(SyncPlanner.prototype, 'receive');
      try {
        const result = send(ana, independent, ...edits, usable);
        expect(result.dropped).toEqual(full('Ana', ...edits, usable));
        expect(result.applied).toEqual([independent]);
        expect(standing('one')).toBeUndefined();
        expect(receive.mock.calls.length).toBeLessThanOrEqual(4 * edits.length);
      } finally {
        receive.mockRestore();
      }
    },
  );

  it.each(['flat', 'chain', 'two revisions per link', 'two keys', 'ten keys'] as const)(
    "settles a writer's repeated edits at capacity in two passes (%s)",
    (shape) => {
      const { send, standing } = receiver({ manifestBytes: 1 });
      const names = Array.from({ length: 256 }, (_, i) => 'reply-' + i);
      send(ana, row('gone'), ...names.map((name) => row(name, 'gone')));
      send(ana, deleted('gone'));
      const message = names.map((_, i) => {
        const width = shape === 'two keys' ? 2 : shape === 'ten keys' ? 10 : names.length;
        const index = shape === 'two revisions per link' ? Math.floor(i / 2) : i % width;
        const chain = shape === 'chain' || shape === 'two revisions per link';
        const edit = row(names[index]!, chain && index ? names[index - 1] : 'gone', i + 2);
        return { ...edit, data: { ...edit.data!, contents: 'larger' } };
      });
      const finish = vi.spyOn(SyncPlanner.prototype, 'finish');
      try {
        const result = send(ana, ...message);
        expect(finish).toHaveBeenCalledTimes(2);
        expect(result.dropped).toEqual(full('Ana', ...message));
        expect(result.applied).toEqual([]);
        expect(standing(names[0]!)?.rev.n).toBe(1);
      } finally {
        finish.mockRestore();
      }
    },
  );

  it.each([false, true])(
    'preserves invalid, denied and stale outcomes for a refused key (reverse %s)',
    (reverse) => {
      const { send, standing } = receiver({ items: 5 });
      const author = writer('Ana', 'a:');
      const reviewer = {
        ...author,
        author: { ...author.author, scope: ['annotations:create:self', 'annotations:update:self'] },
      };
      const prior = row('a:note');
      send(ana, prior);
      send(ana, ...Array.from({ length: 5 }, (_, i) => row('held-' + i, 'later')));
      const invalid = row('a:note', undefined, 0);
      const denied = deleted('a:note', 2);
      const move = row('a:note', 'absent', 3);
      const child = row('a:reply', 'a:note');
      const records = [prior, invalid, denied, move, child];
      const result = send(reviewer, ...(reverse ? records.reverse() : records));
      expect(result.dropped).toHaveLength(3);
      expect(result.dropped).toEqual(
        expect.arrayContaining([
          { record: invalid, reason: 'invalid-revision', authorId: 'Ana' },
          { record: denied, reason: 'permission-denied', authorId: 'Ana' },
          ...full('Ana', move),
        ]),
      );
      expect(result.superseded).toEqual([prior]);
      expect(result.applied).toEqual([child]);
      expect(standing('a:note')?.rev.n).toBe(1);
    },
  );

  it('rechecks held ownership only when the owner survives the refusal', () => {
    const { send, device } = receiver({ items: 3 });
    const edit = row('b:note', undefined, 2);
    const editor = writer('Ana', 'a:');
    const restricted = {
      ...editor,
      author: { ...editor.author, scope: ['annotations:update:self'] },
    };
    expect(send(restricted, edit).waiting).toEqual([edit]);
    send(ben, row('one', 'missing'), row('two', 'missing'), row('three', 'missing'));
    const move = row('b:note', 'missing');
    const early = send(ben, move);
    expect(early.dropped).toEqual(full('Ben', move));
    expect(device.state.unconfirmed.size).toBe(1);
    expect(send(ben, row('b:note')).dropped).toEqual([
      { record: edit, reason: 'permission-denied', authorId: 'Ana' },
    ]);
    expect(device.state.unconfirmed.size).toBe(0);
  });

  it('settles seven dependent refusals and commits nothing when an eighth needs another pass', () => {
    const { send, device } = receiver({ items: 9 });
    const names = Array.from({ length: 8 }, (_, i) => 'note-' + i);
    send(ana, deleted('gone'), ...names.map((name) => deleted(name)));
    send(ana, ...Array.from({ length: 9 }, (_, i) => row('wait-' + i, 'missing')));
    const chain = names.map((name, i) => row(name, i ? names[i - 1] : 'gone', 3));
    const visible = row('independent');
    const before = structuredClone(device.state);
    expect(() => send(ana, visible, ...chain)).toThrow(
      expect.objectContaining({
        code: 'PayloadTooLarge',
        details: { reason: 'sync-too-complex', limit: 'planningPasses', max: 8, value: 9 },
      }),
    );
    expect(device.state).toEqual(before);
    expect(device.shownKeys()).toEqual([]);
    const shorter = chain.slice(0, 7);
    expect(send(ana, visible, ...shorter)).toMatchObject({
      applied: [visible],
      dropped: full('Ana', ...shorter),
    });
  });

  it('does not substitute a smaller revision from the same transfer', () => {
    const small = row('one', 'missing');
    const stamped = checkSyncRecord(small, null, ana);
    if (stamped.status !== 'allowed') throw new Error('expected a checked row');
    const { send, standing } = receiver({ manifestBytes: manifestBytesOf(stamped.record) });
    const larger = [2, 3].map((n) => ({
      ...row('one', 'missing', n),
      data: { ...small.data!, contents: 'longer' },
    }));
    expect(send(ana, ...larger, small)).toMatchObject({
      waiting: [],
      dropped: full('Ana', ...larger, small),
    });
    expect(standing('one')).toBeUndefined();
  });

  it('leaves room for an independent wait when the latest revision cannot fit', () => {
    const small = row('one', 'missing');
    const stamped = checkSyncRecord(small, null, ana);
    if (stamped.status !== 'allowed') throw new Error('expected a checked row');
    const { send } = receiver({ manifestBytes: manifestBytesOf(stamped.record) });
    const other = row('two', 'missing');
    const large = { ...row('one', 'missing', 2), data: { ...small.data!, contents: 'larger' } };
    expect(send(ana, small, other, large)).toMatchObject({
      waiting: [other],
      dropped: full('Ana', small, large),
    });
  });

  it.skipIf(!process.env.EPDF_SYNC_BENCH_LIMITS)(
    'releases a full chain and leaves its usage unchanged on an unrelated write',
    () => {
      const { device } = receiver();
      const tables = deviceTables();
      const plan = (author: SyncAuthorContext, records: SyncRecord[]) =>
        planSyncApply({ state: device.state, document: device.view, records, author });
      const count = DEFAULT_BUNDLE_LIMITS.items;
      const chain = (prefix: string) =>
        Array.from({ length: count }, (_, i) => row(prefix + i, i ? prefix + (i - 1) : 'parent'));
      const first = plan(ana, chain('a'));
      expect(first.result.waiting).toHaveLength(count);
      device.state = commitSyncPlan(tables, first);
      const overflow = plan(ana, chain('b'));
      expect(overflow.result.dropped).toHaveLength(count);
      expect(overflow.result.dropped.every((drop) => drop.reason === 'waiting-full')).toBe(true);
      device.state = commitSyncPlan(tables, overflow);
      const other = plan(carol, [row('reply', 'parent')]);
      device.state = commitSyncPlan(tables, other);
      expect(device.state.waiting.size).toBe(count + 1);
      const unrelated = plan(ben, [row('independent')]);
      expect(unrelated.capacity?.usage.size ?? 0).toBe(0);
      const released = plan(ben, [row('parent')]);
      expect(released.writes).toHaveLength(count + 2);
      device.state = commitSyncPlan(tables, released);
      expect(device.state.waiting.size).toBe(0);
      expect(device.state.waitingUsage.size).toBe(0);
      expect(device.state.unresolved.size).toBe(0);
    },
    30_000,
  );

  it('lets two writers fill their own allowance and a third reply early, hide and return', () => {
    const { device, send } = receiver();
    for (const author of [ana, ben]) {
      const prefix = author.author.identity.userId!;
      expect(
        send(author, row(prefix + '1', 'later'), row(prefix + '2', 'later')).waiting,
      ).toHaveLength(2);
      const extra = row(prefix + '3', 'later');
      expect(send(author, extra).dropped).toEqual(full(prefix, extra));
    }
    const reply = row('reply', 'parent');
    expect(send(carol, reply).waiting).toEqual([reply]);
    send(ben, row('parent'));
    expect(device.shownKeys()).toContain('named:3:reply');
    send(ben, deleted('parent'));
    expect(device.shownKeys()).toEqual([]);
    send(ben, row('parent', undefined, 3));
    send(ana, row('later'));
    expect(device.shownKeys()).toHaveLength(7);
    expect(device.state.waitingUsage.size).toBe(0);
  });

  it('uses the editor across sessions, prefixes and forged labels, preserving the original owner', () => {
    const { send, standing } = receiver({ items: 1 });
    send(ben, row('owned'));
    send(ana, row('owned', 'lost', 2));
    expect(standing('owned')?.data).toMatchObject({ userId: 'Ben', modifiedBy: 'Ana' });
    const extra = { ...row('new:extra', 'lost'), rev: { n: 1, session: 'another' } };
    expect(send(writer('Ana', 'new:'), extra).dropped).toEqual(full('Ana', extra));
    expect(send(ben, extra).waiting).toEqual([extra]);
    send(ana, deleted('owned', 3));
    expect(send(ana, row('other', 'absent')).waiting).toHaveLength(1);
  });

  it('charges only final waits in input order and releases space in the same call', () => {
    const { send, standing } = receiver({ items: 3 });
    send(ana, row('a', 'later'), row('b', 'later'), row('c', 'later'));
    for (const reversed of [true, false]) {
      const parent = row('p' + reversed);
      const child = row('r' + reversed, 'p' + reversed);
      const extra = row('x' + reversed, 'lost');
      expect(send(ana, ...(reversed ? [child, parent] : [parent, child]), extra)).toMatchObject({
        applied: reversed ? [child, parent] : [parent, child],
        dropped: full('Ana', extra),
      });
    }
    const within = row('within', 'lost');
    const over = row('over', 'lost');
    expect(send(ana, within, over, deleted('b'))).toMatchObject({
      waiting: [within],
      dropped: full('Ana', over),
    });
    expect(standing('over')).toBeUndefined();
    send(ana, row('lost'));
    expect(send(ana, over).applied).toEqual([over]);
  });

  it('restores a refused parent revision before deciding whether its child needs to wait', () => {
    const { send, standing, device } = receiver();
    send(ana, row('a', 'missing'), row('b', 'missing'));
    send(ben, row('parent'));
    const move = row('parent', 'lost', 2);
    const child = row('child', 'parent');
    expect(send(ana, move, child)).toMatchObject({ applied: [child], dropped: full('Ana', move) });
    expect(standing('parent')?.rev.n).toBe(1);
    expect(device.shownKeys()).toEqual(['named:3:child', 'named:3:parent']);
  });

  it('keeps updates to an existing child when the parent move is refused', () => {
    const { send, standing } = receiver();
    send(ana, row('a', 'missing'), row('b', 'missing'));
    send(ben, row('parent'), row('child', 'parent'));
    const move = row('parent', 'lost', 2);
    const edit = row('child', 'parent', 2);
    expect(send(ana, edit, move)).toMatchObject({ applied: [edit], dropped: full('Ana', move) });
    expect(standing('child')?.rev.n).toBe(2);
  });

  it('keeps hidden replies across deletion and trusted replay, including when a parent arrives last', () => {
    const live = receiver();
    live.send(ben, row('parent'));
    live.send(carol, row('one', 'parent'), row('two', 'one'));
    live.send(ben, deleted('parent'));
    const cold = receiver();
    for (const record of [...live.device.state.records.values()].reverse())
      cold.send(undefined, record);
    for (const { send, device } of [live, cold]) {
      const behindDelete = row('hidden', 'parent');
      expect(send(carol, behindDelete).dropped).toEqual(full('Carol', behindDelete));
      expect(send(carol, row('a', 'absent'), row('b', 'a')).waiting).toHaveLength(2);
      const extra = row('extra', 'b');
      expect(send(carol, extra).dropped).toEqual(full('Carol', extra));
      send(ben, row('parent', undefined, 3));
      expect(send(carol, behindDelete).applied).toEqual([behindDelete]);
      expect(device.state.unresolved.size).toBe(2);
    }
    expect(cold.device.state.waitingUsage).toEqual(live.device.state.waitingUsage);
  });

  it('stops at another writer, follows same-writer cycles and clears the chain when it resolves', () => {
    const { send, device } = receiver();
    send(ben, row('b'));
    send(carol, row('one', 'b'), row('two', 'one'));
    send(ben, row('b', 'missing', 2));
    expect([...device.state.unresolved.keys()]).toEqual(['named:3:b']);
    expect(send(carol, row('a', 'c'), row('c', 'a')).waiting).toHaveLength(2);
    const extra = row('extra', 'missing');
    expect(send(carol, extra).dropped).toEqual(full('Carol', extra));
    send(ana, row('c', 'a', 2));
    expect([...device.state.unresolved.keys()]).toEqual(['named:3:b']);
    expect(send(carol, extra).waiting).toEqual([extra]);
    send(ana, row('c', undefined, 3), row('missing'));
    expect(device.state.waitingUsage.size).toBe(0);
  });

  it('lets a popup displace an existing one and follows either link of a waiting popup', () => {
    const { send, device } = receiver({ items: 1 });
    const popup = (name: string, replyTo?: string): SyncRecord => {
      const base = row(name, replyTo);
      return {
        ...base,
        data: { ...base.data!, subtype: 'popup', parent: key('parent') } as SyncAnnotation,
      };
    };
    send(ben, row('parent'));
    send(ana, popup('z'));
    send(ana, row('early', 'missing'));
    expect(send(ben, popup('a')).applied).toHaveLength(1);
    expect(device.state.waiting.size).toBe(2);
    expect(device.state.unresolved.size).toBe(1);
    const behind = popup('zz');
    expect(send(ana, behind).dropped).toEqual(full('Ana', behind));
    const linked = popup('y', 'unknown');
    expect(send(carol, linked).waiting).toEqual([linked]);
    expect(device.state.unresolved.has('named:3:y')).toBe(true);
    send(ben, deleted('unknown'));
    expect(device.state.unresolved.has('named:3:y')).toBe(false);
    expect(device.state.waiting.has('named:3:y')).toBe(true);
    expect(send(carol, row('another', 'missing')).waiting).toHaveLength(1);
  });

  it('leaves trusted rows without a last editor unattributed even if they have an owner', () => {
    const { send, device } = receiver({ items: 1 });
    const incoming = row('old', 'missing');
    send(undefined, { ...incoming, data: { ...incoming.data!, userId: 'Ana', modifiedBy: null } });
    expect(device.state.waitingUsage.size).toBe(0);
    expect(send(ana, row('new', 'missing')).waiting).toHaveLength(1);
    expect(device.state.waiting.size).toBe(2);
  });

  it('checks a held edit against the final owner in a batch', () => {
    const { send, standing } = receiver();
    const candidate = row('b:note', undefined, 3);
    const editor = writer('Ana', 'a:');
    expect(send(editor, candidate).waiting).toEqual([candidate]);
    const owned = (userId: string, rev: number) => {
      const note = row('b:note', undefined, rev);
      return { ...note, data: { ...note.data!, userId, createdBy: userId } };
    };
    send(undefined, owned('Ana', 1), owned('Ben', 2));
    expect(standing('b:note')?.data).toMatchObject({ userId: 'Ben', modifiedBy: 'Ana' });
    expect(standing('b:note')?.rev.n).toBe(3);
  });

  it('holds a candidate once, checks it against its real owner and moves its charge once', () => {
    const { send, standing, device } = receiver({ items: 1 });
    const editor = writer('Ana', 'a:');
    const candidate = row('b:note', 'absent', 2);
    expect(send(editor, candidate).waiting).toEqual([candidate]);
    expect(send(editor, structuredClone(candidate)).superseded).toHaveLength(1);
    const extra = row('a:extra', 'later');
    expect(send(editor, extra).dropped).toEqual(full('Ana', extra));
    send(ben, row('b:note'));
    expect(standing('b:note')?.data).toMatchObject({ userId: 'Ben', modifiedBy: 'Ana' });
    expect(device.state.unconfirmed.size).toBe(0);
    expect(send(editor, extra).dropped).toEqual(full('Ana', extra));
    send(ben, row('absent'));
    expect(send(editor, extra).waiting).toEqual([extra]);
  });

  it('bounds retained author grants and releases a refused candidate without charging its owner', () => {
    const candidate = row('b:note', 'missing', 2);
    const editor = {
      ...writer('Ana'),
      author: { identity: { userId: 'Ana' }, namePrefix: 'a:', scope: ['annotations:update:self'] },
    };
    const tight = receiver({ manifestBytes: manifestBytesOf(candidate) });
    expect(tight.send(editor, candidate).dropped).toEqual(full('Ana', candidate));
    const { send, device } = receiver({ items: 1 });
    send(editor, candidate);
    expect(send(ben, row('b:note')).dropped).toEqual([
      { record: candidate, reason: 'permission-denied', authorId: 'Ana' },
    ]);
    expect(device.state.waitingUsage.size).toBe(0);
  });

  it('allows equal costs and reductions while a trusted load is above the limit', () => {
    const { send, standing } = receiver({ items: 1, manifestBytes: 1 });
    for (const name of ['one', 'two']) {
      const checked = checkSyncRecord(row(name, 'later'), null, ana);
      if (checked.status !== 'allowed') throw new Error('expected a checked row');
      send(undefined, checked.record);
    }
    const same = row('one', 'later', 2);
    expect(send(ana, same).waiting).toEqual([same]);
    const larger = { ...row('one', 'later', 3), data: { ...same.data!, contents: 'éé' } };
    expect(send(ana, larger).dropped).toEqual(full('Ana', larger));
    expect(standing('one')?.rev.n).toBe(2);
    send(ana, deleted('one', 4));
    expect(standing('one')?.data).toBeNull();
  });

  it('uses the stamped UTF-8 size and includes each distinct file once per writer', () => {
    const record = file('a', first);
    const checked = checkSyncRecord(record, null, ana);
    if (checked.status !== 'allowed') throw new Error('expected a checked row');
    const size = manifestBytesOf(checked.record);
    const exact = { manifestBytes: size, bundleBytes: size + 1000 };
    expect(receiver(exact).send(ana, record).waiting).toEqual([record]);
    for (const field of ['manifestBytes', 'bundleBytes'] as const) {
      expect(receiver({ ...exact, [field]: exact[field] - 1 }).send(ana, record).dropped).toEqual(
        full('Ana', record),
      );
    }
    const { send, standing, device } = receiver({ resources: 1, bundleBytes: 2 * size + 1000 });
    expect(send(ana, record, file('b', first)).waiting).toHaveLength(2);
    expect(send(ben, file('c', first)).waiting).toHaveLength(1);
    const replacement = file('a', second, 2);
    expect(send(ana, replacement).dropped).toEqual(full('Ana', replacement));
    expect(standing('a')?.resources).toEqual(record.resources);
    send(ana, deleted('b'));
    expect(send(ana, replacement).dropped).toEqual(full('Ana', replacement));
    send(ben, row('later'));
    expect(device.state.waitingReferences.size).toBe(0);
  });

  it('releases the last hash and allows a different file while another writer keeps the first', () => {
    const { send, device } = receiver({ resources: 1 });
    send(ana, file('a', first), file('b', first));
    send(ben, file('c', first));
    const replacement = file('a', second, 2);
    expect(send(ana, replacement).dropped).toEqual(full('Ana', replacement));
    send(ana, deleted('b'));
    expect(send(ana, replacement).waiting).toEqual([replacement]);
    expect(device.state.waitingReferences.size).toBe(4);
  });

  it('can replace all references to one file in a batch at the distinct file limit', () => {
    const { send } = receiver({ resources: 1 });
    send(ana, file('a', first), file('b', first));
    const replacements = [file('a', second, 2), file('b', second, 2)];
    expect(send(ana, ...replacements).waiting).toEqual(replacements);
  });

  it('rebuilds the same counts from current records after moves, deletions and mixed deliveries', () => {
    const limited = writer('Dave', 'd:');
    const reviewer = {
      ...limited,
      author: {
        ...limited.author,
        scope: ['annotations:create:self', 'annotations:update:self', 'annotations:delete:self'],
      },
    };
    const authors = [writer('Ana', 'a:'), writer('Ben', 'b:'), carol, reviewer, undefined];
    const nameOf = (i: number) => ['a:', 'b:', 'd:', 'other:'][i % 4] + i;
    for (const seed of [17, 81, 247, 288, 457, 816])
      withSeed(seed, (random) => {
        const { send, device } = receiver({ items: 4, resources: 1 });
        for (let n = 1; n <= 120; n++) {
          const batch = Array.from({ length: 1 + random.int(4) }, () => {
            const index = random.int(12);
            const name = nameOf(index);
            const rev = n * 4 + random.int(4);
            if (random.chance(0.2)) return deleted(name, rev);
            const parent = random.chance(0.75)
              ? nameOf((index + 1 + random.int(14)) % 15)
              : undefined;
            const next = row(name, parent, rev);
            if (random.chance(0.5)) return next;
            return { ...next, resources: { file: random.pick([first, second]) } };
          });
          const before = new Map(device.state.records);
          const result = send(random.pick(authors), ...batch);
          for (const { record, reason } of result.dropped) {
            if (reason !== 'waiting-full') continue;
            const key = encodeSyncKey(record.key);
            expect(device.state.records.get(key)).toEqual(before.get(key));
          }
          const state = device.state;
          // Deliberately walk each path from scratch, independent of the reverse index.
          const missing = (key: string, id: string, path: string[]): boolean => {
            if (path.includes(key)) return true;
            if (!state.records.has(key)) return true;
            const data = state.waiting.get(key)?.data;
            return (
              !!data &&
              data.modifiedBy === id &&
              syncLinksOf(data).some((link) => missing(link, id, [...path, key]))
            );
          };
          const groups = new Map<string, SyncRecord[]>();
          for (const [k, r] of state.waiting) {
            const id = r.data?.modifiedBy;
            if (!id) continue;
            const open = missing(k, id, []);
            expect(state.unresolved.has(k)).toBe(open);
            for (const group of open ? ['all:', 'missing:'] : ['all:']) {
              groups.set(group + id, [...(groups.get(group + id) ?? []), r]);
            }
          }
          const grants = new Map<string, number>();
          for (const held of state.unconfirmed.values()) {
            for (const { record, author } of held) {
              for (const group of ['all:', 'missing:']) {
                const name = group + author.author.identity.userId;
                groups.set(name, [...(groups.get(name) ?? []), record]);
                grants.set(name, (grants.get(name) ?? 0) + manifestBytesOf(author));
              }
            }
          }
          expect(state.waitingUsage.size).toBe(groups.size);
          for (const [group, rows] of groups) {
            const resources = new Set(rows.flatMap((r) => Object.values(r.resources)));
            const manifestBytes = rows.reduce(
              (total, r) => total + manifestBytesOf(r),
              grants.get(group) ?? 0,
            );
            const bundleBytes =
              manifestBytes +
              (resources.has(first) ? 1000 : 0) +
              (resources.has(second) ? 2000 : 0);
            expect(state.waitingUsage.get(group)).toEqual({
              items: rows.length,
              manifestBytes,
              bundleBytes,
              resources: resources.size,
            });
          }
        }
      });
  });
});
