import { describe, expect, it } from 'vitest';

import type { Annotation } from '../../src/annotation/kinds';
import type { DocumentEvent } from '../../src/events/DocumentEvent';
import { annotationKey } from '../../src/identity/annotationKey';
import type { AnnotationRef } from '../../src/identity/AnnotationRef';
import { toPageRef } from '../../src/identity/PageRef';
import { encodeSyncKey } from '../../src/sync/key';
import { recordsOf, type SyncLocalContext } from '../../src/sync/records';
import { emptySyncState, type SyncState } from '../../src/sync/state';
import type { SyncKey, SyncRecord } from '../../src/sync/types';

const page = toPageRef(3);
const ref = (objectNumber: number): AnnotationRef => ({ kind: 'objectNumber', page, objectNumber });
const named = (name: string): SyncKey => ({ kind: 'named', page, name });

function annotation(objectNumber: number, fields: Record<string, unknown> = {}): Annotation {
  return {
    subtype: 'square',
    ref: ref(objectNumber),
    page,
    nm: null,
    reply: null,
    popup: null,
    contents: '',
    ...fields,
  } as unknown as Annotation;
}

/** A document: what it holds, what is gone, and the key of each ref. */
class Document {
  readonly held = new Map<string, Annotation>();
  readonly gone = new Map<string, Annotation>();
  readonly keys = new Map<string, SyncKey>();
  /** The key strings of the annotations the file as opened holds. */
  readonly fileKeys = new Set<string>();
  private minted = 0;

  add(item: Annotation, key: SyncKey | null): Annotation {
    this.held.set(annotationKey(item.ref), item);
    if (key) this.keys.set(annotationKey(item.ref), key);
    return item;
  }

  drop(...refs: AnnotationRef[]): void {
    for (const item of refs) {
      this.gone.set(annotationKey(item), this.held.get(annotationKey(item))!);
      this.held.delete(annotationKey(item));
    }
  }

  readonly context: SyncLocalContext = {
    session: 's',
    keyOf: (item) => this.keys.get(annotationKey(item)) ?? null,
    mintName: () => `minted-${++this.minted}`,
    annotationOf: (item) =>
      this.held.get(annotationKey(item)) ?? this.gone.get(annotationKey(item)) ?? null,
    cameWithFile: (key) => this.fileKeys.has(key),
    resourcesOf: (item) =>
      item.subtype === 'stamp' ? { appearance: `sha256-${'a'.repeat(64)}` } : {},
  };
}

const event = (type: string, fields: Record<string, unknown>) =>
  ({
    type,
    page,
    origin: { kind: 'local', sessionId: 's', subject: null, at: '' },
    ...fields,
  }) as unknown as DocumentEvent;
const created = (item: Annotation) =>
  event('annotations.created', { annotation: item, meta: { changedRefs: [item.ref] } });
const updated = (item: Annotation, changedRefs: AnnotationRef[] = [item.ref]) =>
  event('annotations.updated', { annotation: item, meta: { changedRefs } });
const deleted = (...refs: AnnotationRef[]) =>
  event('annotations.deleted', { deleted: refs, meta: { changedRefs: refs } });
const restored = (...items: Annotation[]) =>
  event('annotations.restored', {
    annotations: items,
    meta: { changedRefs: items.map((item) => item.ref) },
  });

/** Ann's attribution, as a read returns it. */
const ANNS = { author: 'Ann', userId: 'ann', createdBy: 'ann', modifiedBy: 'bob', groupId: 'g1' };
const ANNS_OWNER = { author: 'Ann', userId: 'ann', createdBy: 'ann', groupId: 'g1' };

/** Ann's note with a popup and a reply, each under its own name. */
function thread(): Document {
  const document = new Document();
  document.add(
    annotation(10, { subtype: 'text', nm: 'note', popup: ref(11), open: true, ...ANNS }),
    named('note'),
  );
  document.add(annotation(11, { subtype: 'popup', parent: ref(10), open: true }), named('popup'));
  document.add(
    annotation(12, {
      subtype: 'text',
      nm: 'reply',
      reply: { to: ref(10), type: 'reply' },
      open: false,
    }),
    named('reply'),
  );
  return document;
}

describe('recordsOf', () => {
  it('sends an annotation made as one record under its name, linked by keys, without its ref', () => {
    const document = thread();
    const reply = document.add(
      annotation(13, { subtype: 'text', nm: 'second', reply: { to: ref(10), type: 'reply' } }),
      null,
    );
    const change = recordsOf([created(reply)], emptySyncState(), document.context);
    expect(change.records).toHaveLength(1);
    const [record] = change.records;
    expect(record!.key).toEqual(named('second'));
    expect(record!.rev).toEqual({ n: 1, session: 's' });
    expect(record!.data!.reply).toEqual({ to: named('note'), type: 'reply' });
    expect(record!.data).not.toHaveProperty('ref');
    expect(record!.data).not.toHaveProperty('popup');
    expect(change.keys).toEqual([{ ref: ref(13), key: named('second') }]);
  });

  it('gives an annotation made without a name a key name that stays in the records only', () => {
    const document = new Document();
    const square = document.add(annotation(20), null);
    const change = recordsOf([created(square)], emptySyncState(), document.context);
    expect(change.records[0]!.key).toEqual(named('minted-1'));
    expect(change.records[0]!.data!.nm).toBeNull();
  });

  it("sends a note's popup with its link and no open flag, and a note without its popup", () => {
    const document = thread();
    const change = recordsOf(
      [
        updated(document.held.get(annotationKey(ref(10)))!),
        updated(document.held.get(annotationKey(ref(11)))!),
      ],
      emptySyncState(),
      document.context,
    );
    const [note, popup] = change.records;
    expect(note!.data).not.toHaveProperty('popup');
    expect(note!.data).toHaveProperty('open', true);
    expect(popup!.data).toHaveProperty('parent', named('note'));
    expect(popup!.data).not.toHaveProperty('open');
  });

  it('keeps the open flag of a popup whose annotation is not a note', () => {
    const document = new Document();
    document.add(annotation(20, { popup: ref(21) }), named('square'));
    const popup = document.add(
      annotation(21, { subtype: 'popup', parent: ref(20), open: true }),
      null,
    );
    const change = recordsOf([created(popup)], emptySyncState(), document.context);
    expect(change.records[0]!.data).toHaveProperty('open', true);
  });

  it("sends the note too when a popup's update wrote the open flag they share", () => {
    const document = thread();
    const popup = document.held.get(annotationKey(ref(11)))!;
    const change = recordsOf(
      [updated(popup, [ref(11), ref(10)])],
      emptySyncState(),
      document.context,
    );
    expect(change.records.map((record) => encodeSyncKey(record.key))).toEqual([
      'named:3:popup',
      'named:3:note',
    ]);
    const alone = recordsOf([updated(popup)], emptySyncState(), document.context);
    expect(alone.records).toHaveLength(1);
  });

  it('sends one record for an annotation a change wrote twice: its last state', () => {
    const document = thread();
    const first = annotation(10, { subtype: 'text', nm: 'note', contents: 'first' });
    const last = annotation(10, { subtype: 'text', nm: 'note', contents: 'last' });
    const change = recordsOf([updated(first), updated(last)], emptySyncState(), document.context);
    expect(change.records).toHaveLength(1);
    expect(change.records[0]!.data!.contents).toBe('last');
  });

  it('sends a delete for the annotation it names, and lists what went with it, with its data', () => {
    const document = thread();
    document.drop(ref(10), ref(11), ref(12));
    const change = recordsOf(
      [deleted(ref(10), ref(12), ref(11))],
      emptySyncState(),
      document.context,
    );
    expect(change.records).toEqual([
      {
        type: 'annotation',
        key: named('note'),
        rev: { n: 1, session: 's' },
        owner: ANNS_OWNER,
        data: null,
        resources: {},
      },
    ]);
    expect(change.removed.map((removed) => removed.key)).toEqual([named('reply'), named('popup')]);
    expect(change.removed[0]!.data.reply).toEqual({ to: named('note'), type: 'reply' });
    expect(change.removed[1]!.data).not.toHaveProperty('open');
    expect(change.keys).toEqual([
      { ref: ref(10), key: null },
      { ref: ref(12), key: null },
      { ref: ref(11), key: null },
    ]);
    expect(change.unlinked).toEqual([]);
  });

  it('lists the annotation a deleted popup showed, whose place another popup may take', () => {
    const document = thread();
    document.drop(ref(11));
    const change = recordsOf([deleted(ref(11))], emptySyncState(), document.context);
    expect(change.unlinked).toEqual([named('note')]);
  });

  it('sends an undo of a delete as a record for the annotation it names, and lists what came back', () => {
    const document = thread();
    const items = [ref(10), ref(12), ref(11)].map(
      (item) => document.held.get(annotationKey(item))!,
    );
    const change = recordsOf([restored(...items)], emptySyncState(), document.context);
    expect(change.records.map((record) => record.key)).toEqual([named('note')]);
    expect(change.restored).toEqual([named('reply'), named('popup')]);
    expect(change.keys.map((assignment) => assignment.key)).toEqual([
      named('note'),
      named('reply'),
      named('popup'),
    ]);
  });

  it('sends a new name as one record under the same key, and nothing for its popup or its reply', () => {
    const document = thread();
    const renamed = annotation(10, {
      subtype: 'text',
      nm: 'renamed',
      popup: ref(11),
      open: true,
      ...ANNS,
    });
    document.add(renamed, named('note'));
    const change = recordsOf([updated(renamed)], emptySyncState(), document.context);
    expect(change.records.map((record) => encodeSyncKey(record.key))).toEqual(['named:3:note']);
    expect(change.records[0]!.data).toMatchObject({ nm: 'renamed', userId: 'ann' });
    expect(change.keys).toEqual([]);
  });

  it('keys an annotation made under a name whose key the device has by a minted name, keeping its /NM', () => {
    const text = 'named:3:taken';
    const rev = { n: 1, session: 'o' };
    const record: SyncRecord = {
      type: 'annotation',
      key: named('taken'),
      rev,
      data: null,
      resources: {},
    };
    const holding: SyncState[] = [
      { ...emptySyncState(), keys: new Map([[text, { rev, deleted: true }]]) },
      { ...emptySyncState(), waiting: new Map([[text, record]]) },
      { ...emptySyncState(), unconfirmed: new Map([[text, [{ record, author: {} as never }]]]) },
      { ...emptySyncState(), keptAside: new Map([[text, record]]) },
      { ...emptySyncState(), unanswered: new Map([[text, [{ opId: 'op', rev }]]]) },
    ];
    const fromFile = new Document();
    fromFile.fileKeys.add(text);
    const cases: Array<[SyncState, Document]> = [
      ...holding.map((state): [SyncState, Document] => [state, new Document()]),
      [emptySyncState(), fromFile],
    ];
    for (const [state, document] of cases) {
      const made = document.add(annotation(20, { nm: 'taken' }), null);
      const change = recordsOf([created(made)], state, document.context);
      expect(change.records.map((sent) => sent.key)).toEqual([named('minted-1')]);
      expect(change.records[0]!.data!.nm).toBe('taken');
    }
    // A key an earlier create in the same change was given.
    const document = new Document();
    const first = document.add(annotation(21, { nm: 'twice' }), null);
    const second = document.add(annotation(22, { nm: 'twice' }), null);
    const change = recordsOf([created(first), created(second)], emptySyncState(), document.context);
    expect(change.records.map((sent) => sent.key)).toEqual([named('twice'), named('minted-1')]);
  });

  it('keeps the key of an annotation whose name is removed', () => {
    const document = thread();
    const unnamed = annotation(10, { subtype: 'text', nm: null, popup: ref(11), open: true });
    document.add(unnamed, named('note'));
    const change = recordsOf([updated(unnamed)], emptySyncState(), document.context);
    expect(change.records.map((record) => record.key)).toEqual([named('note')]);
    expect(change.records[0]!.data!.nm).toBeNull();
  });

  it('keeps a base key when the annotation gets a name', () => {
    const document = new Document();
    const base: SyncKey = { kind: 'base', ref: ref(30) };
    const square = document.add(annotation(30, { nm: 'given' }), base);
    const change = recordsOf([updated(square)], emptySyncState(), document.context);
    expect(change.records.map((record) => record.key)).toEqual([base]);
  });

  it("sends a stamp's resources beside its data", () => {
    const document = new Document();
    const stamp = document.add(annotation(40, { subtype: 'stamp', nm: 'stamp' }), null);
    const change = recordsOf([created(stamp)], emptySyncState(), document.context);
    expect(change.records[0]!.resources).toEqual({ appearance: `sha256-${'a'.repeat(64)}` });
  });

  it('sends nothing for widgets, stacking order, or whole-document changes', () => {
    const document = new Document();
    const widget = document.add(annotation(50, { subtype: 'widget' }), null);
    const change = recordsOf(
      [
        created(widget),
        updated(widget),
        event('annotations.reordered', { order: [] }),
        event('pages.rotated', { pages: [page] }),
      ],
      emptySyncState(),
      document.context,
    );
    expect(change.records).toEqual([]);
    expect(change.keys).toEqual([]);
  });

  it('numbers each record one past the highest n the device has seen for its key', () => {
    const document = thread();
    const state: SyncState = {
      ...emptySyncState(),
      keys: new Map([['named:3:note', { rev: { n: 4, session: 'x' }, deleted: false }]]),
      unanswered: new Map([['named:3:note', [{ opId: 'op', rev: { n: 7, session: 's' } }]]]),
    };
    const note = document.held.get(annotationKey(ref(10)))!;
    expect(recordsOf([updated(note)], state, document.context).records[0]!.rev).toEqual({
      n: 8,
      session: 's',
    });
  });
});
