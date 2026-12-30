import type { DocumentEvent, PredictedOp } from '@embedpdf/core';
import { reload } from '@embedpdf/core';
import type { Annotation } from '@embedpdf/engine-core/runtime';
import { annotationKey, formWidget, toPageRef } from '@embedpdf/engine-core/runtime';
import { describe, expect, it, vi } from 'vitest';

import {
  copiesOf,
  createRecordPredictor,
  foldRecords,
  NO_RECORDS,
  predictRecords,
  type AnnotationRecords,
} from '../../src/sync/records';

/**
 * The confirmed layer: a pure fold over confirmed events from every origin,
 * page re-reads for events that describe annotations too coarsely, and the
 * appearance version that tells the page when to fetch its rasters again.
 */
const event = (partial: Record<string, unknown>): DocumentEvent =>
  ({
    origin: {
      kind: 'remote',
      sessionId: 'them',
      subject: null,
      at: new Date(0).toISOString(),
      serverSequence: 45,
    },
    meta: { changedRefs: [], shouldRefetch: null, weakRefsInvalidated: false },
    ...partial,
  }) as unknown as DocumentEvent;

const recordOn = (
  pageObjectNumber: number,
  annotObjectNumber: number,
  extra: Record<string, unknown> = {},
): Annotation =>
  ({
    ref: {
      kind: 'objectNumber',
      page: toPageRef(pageObjectNumber),
      objectNumber: annotObjectNumber,
    },
    page: toPageRef(pageObjectNumber),
    subtype: 'square',
    ...extra,
  }) as unknown as Annotation;

/** An annotation born inline in the file's `/Annots`: named by its place there, for life. */
const inlineOn = (pageObjectNumber: number, baseIndex: number): Annotation =>
  recordOn(pageObjectNumber, 0, {
    ref: { kind: 'baseIndex', page: toPageRef(pageObjectNumber), baseIndex },
  });

const recordsOf = (...dtos: Annotation[]): AnnotationRecords => ({
  byKey: Object.fromEntries(
    dtos.map((dto) => [annotationKey(dto.ref), { dto, pictureVersion: 0 }]),
  ),
  order: dtos.map((dto) => annotationKey(dto.ref)),
});

const applied = (records: AnnotationRecords, next: DocumentEvent): AnnotationRecords =>
  foldRecords(records, next) as AnnotationRecords;

describe('foldRecords', () => {
  it('adds created and updated records and removes deleted ones', () => {
    const one = recordOn(11, 1);
    let records = applied(
      NO_RECORDS,
      event({ type: 'annotations.created', page: one.page, annotation: one }),
    );
    expect(records.order).toEqual(['obj:1']);
    records = applied(
      records,
      event({
        type: 'annotations.deleted',
        page: one.page,
        deleted: [{ kind: 'objectNumber', objectNumber: 1 }],
      }),
    );
    expect(records).toEqual(NO_RECORDS);
  });

  it('drops the records of deleted pages', () => {
    const records = recordsOf(recordOn(11, 1), recordOn(12, 2));
    const next = applied(records, event({ type: 'pages.deleted', pages: [toPageRef(12)] }));
    expect(next.order).toEqual(['obj:1']);
  });

  it('re-reads inserted pages and the pages a redaction applied to', () => {
    expect(
      foldRecords(
        NO_RECORDS,
        event({ type: 'pages.inserted', insertedPages: [toPageRef(21), toPageRef(22)] }),
      ),
    ).toEqual(reload({ pages: [toPageRef(21), toPageRef(22)] }));
    expect(
      foldRecords(
        NO_RECORDS,
        event({
          type: 'redaction.applied',
          results: [
            { status: 'applied', page: toPageRef(11) },
            { status: 'skipped', page: toPageRef(12) },
          ],
        }),
      ),
    ).toEqual(reload({ pages: [toPageRef(11)] }));
  });

  it('re-reads the page an undo brought annotations back to: the event says what, not where', () => {
    const restored = event({
      type: 'annotations.restored',
      page: toPageRef(11),
      annotations: [recordOn(11, 7)],
    });
    expect(foldRecords(recordsOf(recordOn(11, 1)), restored)).toEqual(
      reload({ pages: [toPageRef(11)] }),
    );
  });

  it('re-reads the pages a flatten applied to', () => {
    const results = [
      { status: 'applied', page: toPageRef(11) },
      { status: 'unchanged', page: toPageRef(12) },
    ];
    expect(foldRecords(NO_RECORDS, event({ type: 'pages.flattened', results }))).toEqual(
      reload({ pages: [toPageRef(11)] }),
    );
    const page = toPageRef(12);
    expect(
      foldRecords(
        NO_RECORDS,
        event({ type: 'annotations.flattened', page, results: [{ status: 'applied' }] }),
      ),
    ).toEqual(reload({ pages: [page] }));
    const records = recordsOf(recordOn(12, 3));
    expect(
      foldRecords(
        records,
        event({ type: 'annotations.flattened', page, results: [{ status: 'unchanged' }] }),
      ),
    ).toBe(records);
  });

  it('leaves the records alone on form and signing events: widgets come with the form', () => {
    const records = recordsOf(recordOn(11, 1));
    const widgets = [formWidget(5, toPageRef(11))];
    for (const formEvent of [
      { type: 'forms.repaired', widgetsLinked: 1, appearancesBaked: 2 },
      { type: 'forms.created', field: { widgets } },
      { type: 'forms.valueSet', meta: { changedWidgets: widgets } },
      { type: 'signatures.completed', signature: { widget: widgets[0] } },
    ]) {
      expect(foldRecords(records, event(formEvent))).toBe(records);
    }
  });
});

describe('appearance versions', () => {
  const square = recordOn(11, 1);
  const versionOf = (records: AnnotationRecords, key = 'obj:1') =>
    records.byKey[key]?.pictureVersion;

  it('a created record starts with a freshly baked appearance', () => {
    const records = applied(
      NO_RECORDS,
      event({ type: 'annotations.created', page: square.page, annotation: square }),
    );
    expect(versionOf(records)).toBe(1);
  });

  it('an update advances the version only when the engine re-baked the appearance', () => {
    const records = recordsOf(square);
    const updated = (changed: boolean) =>
      event({
        type: 'annotations.updated',
        page: square.page,
        annotation: square,
        appearance: { changed },
      });
    expect(versionOf(applied(records, updated(false)))).toBe(0);
    expect(versionOf(applied(records, updated(true)))).toBe(1);
  });

  it('a z-order change never changes an appearance', () => {
    const records = applied(
      recordsOf(square),
      event({ type: 'annotations.reordered', page: square.page, order: [square.ref] }),
    );
    expect(versionOf(records)).toBe(0);
  });
});

describe('annotations born inline in the file', () => {
  it('keep their name for life: an update leaves them in place, under the same key', () => {
    const inline = inlineOn(11, 3);
    const records = recordsOf(inline, recordOn(11, 7));
    const next = applied(
      records,
      event({
        type: 'annotations.updated',
        page: inline.page,
        annotation: { ...inline, contents: 'Changed' } as Annotation,
        appearance: { changed: true },
      }),
    );
    expect(next.order).toEqual(['base:11:3', 'obj:7']);
    expect(next.byKey['base:11:3']!.pictureVersion).toBe(1);
  });
});

describe('a copy on its way', () => {
  const box = { x: 10, y: 20, width: 30, height: 40 };
  const square = (objectNumber: number) => recordOn(11, objectNumber, { rect: box, box });
  const copy = {
    type: 'annotations.copy',
    refs: [square(1).ref, square(2).ref],
    offset: { x: 5, y: 5 },
    objectNumbers: [8, 9],
  } as const;

  it('does not read the sources of copies already present', () => {
    const source = vi.fn(() => square(1));
    const records = recordsOf(square(1), square(2), square(8), square(9));
    Object.defineProperty(records.byKey['obj:1'], 'dto', { get: source });
    expect(predictRecords(records, copy)).toBe(records);
    expect(source).not.toHaveBeenCalled();
  });

  it('follows a copy op its caller changes and stages again: its sources, numbers and placement', () => {
    const predict = createRecordPredictor();
    const records = recordsOf(square(1), square(2));
    const op = {
      ...copy,
      refs: [...copy.refs],
      objectNumbers: [8, 9],
      page: toPageRef(11),
      offset: { x: 5, y: 5 },
    };
    const first = predict(records, [op]);
    expect(first.order).toEqual(['obj:1', 'obj:2', 'obj:8', 'obj:9']);

    op.objectNumbers[0] = 10;
    expect(predict(records, [op]).order).toEqual(['obj:1', 'obj:2', 'obj:10', 'obj:9']);
    op.offset.x = 25;
    expect(predict(records, [op]).byKey['obj:10']!.dto).toMatchObject({ box: { x: 35 } });
    op.page = toPageRef(12);
    expect(predict(records, [op]).byKey['obj:10']!.dto.page).toEqual(op.page);
    op.refs.pop();
    op.objectNumbers.pop();
    expect(predict(records, [op]).order).toEqual(['obj:1', 'obj:2', 'obj:10']);
    expect(first.byKey['obj:8']!.dto).toMatchObject({ page: toPageRef(11), box: { x: 15 } });
  });

  it('builds one new index and order for hundreds of copy ops and reuses unchanged copies', () => {
    const records = recordsOf(square(1), square(2));
    const ops = Array.from({ length: 376 }, (_, index) => ({
      ...copy,
      page: toPageRef(20 + index),
      refs: [square(1).ref],
      objectNumbers: [1000 + index],
    }));
    const plan = vi.fn(copiesOf);
    const predict = createRecordPredictor(plan);
    const shown = predict(records, ops);
    expect(shown.order).toEqual([
      ...records.order,
      ...ops.map((_, index) => `obj:${1000 + index}`),
    ]);
    expect(plan).toHaveBeenCalledTimes(ops.length);
    expect(new Set(plan.mock.calls.map(([input]) => input.byKey))).toEqual(
      new Set([records.byKey, shown.byKey]),
    );
    expect(new Set(plan.mock.calls.map(([input]) => input.order))).toEqual(
      new Set([records.order, shown.order]),
    );
    const changed = applied(records, event({ type: 'annotations.created', annotation: square(3) }));
    const again = predict(changed, ops);
    expect(plan).toHaveBeenCalledTimes(ops.length);
    for (const key of shown.order) expect(again.byKey[key]).toBe(shown.byKey[key]);
    expect(records).toEqual(recordsOf(square(1), square(2)));
    expect(changed.order).toEqual(['obj:1', 'obj:2', 'obj:3']);
  });

  it('matches sequential predictions through partial confirmation, changed sources and dependent copies', () => {
    const plan = vi.fn(copiesOf);
    const predict = createRecordPredictor(plan);
    const dependent = { ...copy, refs: [square(8).ref], objectNumbers: [10] };
    const ops = [copy, dependent];
    const records = recordsOf(square(1), square(2));
    const before = predict(records, ops);
    expect(before).toEqual(ops.reduce(predictRecords, records));
    expect(plan).toHaveBeenCalledTimes(2);

    // The second target lands first. Its sibling and the copy of that sibling stay put.
    const partial = applied(records, event({ type: 'annotations.created', annotation: square(9) }));
    const during = predict(partial, ops);
    expect(during).toEqual(ops.reduce(predictRecords, partial));
    expect(during.byKey['obj:10']).toBe(before.byKey['obj:10']);
    expect(plan).toHaveBeenCalledTimes(2);

    const changed = applied(
      partial,
      event({
        type: 'annotations.updated',
        annotation: { ...square(1), box: { ...box, x: 60 } },
        appearance: { changed: true },
      }),
    );
    const moved = predict(changed, ops);
    expect(moved).toEqual(ops.reduce(predictRecords, changed));
    expect(moved.byKey['obj:10']!.dto).toMatchObject({ box: { x: 70 } });
    expect(moved.byKey['obj:9']).toBe(partial.byKey['obj:9']);
    expect(plan).toHaveBeenCalledTimes(4);

    const confirmed = applied(
      changed,
      event({ type: 'annotations.created', annotation: square(8) }),
    );
    expect(predict(confirmed, ops)).toEqual(ops.reduce(predictRecords, confirmed));
    expect(plan).toHaveBeenCalledTimes(5);
    const mixed = [copy, { type: 'annotations.delete' as const, ref: square(8).ref }, dependent];
    expect(predict(records, mixed)).toEqual(mixed.reduce(predictRecords, records));
    expect(predict(recordsOf(square(2)), ops)).toEqual(recordsOf(square(2)));
  });

  it('shows each copy under the number it was given, with the annotation it copies', () => {
    const shown = predictRecords(recordsOf(square(1), square(2)), copy);
    expect(shown.order).toEqual(['obj:1', 'obj:2', 'obj:8', 'obj:9']);
    expect(shown.byKey['obj:8']).toMatchObject({
      pictureVersion: 0,
      copyOf: square(1).ref,
      dto: { subtype: 'square', box: { x: 15, y: 25, width: 30, height: 40 } },
    });
    expect(shown.byKey['obj:9']!.copyOf).toEqual(square(2).ref);
  });

  it('leaves a copy the engine confirmed as the engine wrote it', () => {
    const records = recordsOf(square(1), square(2));
    const written = { ...predictRecords(records, copy).byKey['obj:8']!.dto, nm: 'named' };
    const confirmed = applied(
      records,
      event({ type: 'annotations.created', page: written.page, annotation: written }),
    );
    const shown = predictRecords(confirmed, copy);
    expect(shown.byKey['obj:8']).toBe(confirmed.byKey['obj:8']);
    expect(shown.byKey['obj:8']!.copyOf).toBeUndefined();
    expect(shown.order).toEqual(['obj:1', 'obj:2', 'obj:8', 'obj:9']);
  });

  it('shows nothing for a copy the engine numbers itself, or of an annotation that is gone', () => {
    const records = recordsOf(square(1), square(2));
    const { objectNumbers: _numbers, ...unnumbered } = copy;
    expect(predictRecords(records, unnumbered)).toBe(records);
    expect(predictRecords(recordsOf(square(1)), copy).order).toEqual(['obj:1']);
  });
});

describe('a list of pending ops', () => {
  const box = { x: 10, y: 20, width: 30, height: 40 };
  const square = (objectNumber: number, page = 11) =>
    recordOn(page, objectNumber, { rect: box, box });
  const copyOf = (objectNumber: number): PredictedOp => ({
    type: 'annotations.copy',
    refs: [square(1).ref],
    objectNumbers: [objectNumber],
  });

  it('is worked out over one new index, whatever its ops are', () => {
    const records = recordsOf(square(1), square(2), square(3));
    const others: readonly PredictedOp[] = [
      {
        type: 'annotations.create',
        page: toPageRef(11),
        objectNumber: 20,
        data: { subtype: 'square', box },
      },
      {
        type: 'annotations.update',
        ref: square(2).ref,
        patch: { subtype: 'square', contents: 'Changed' },
      },
      { type: 'annotations.delete', ref: square(3).ref },
      { type: 'annotations.reorder', page: toPageRef(11), refs: [square(2).ref], position: 'end' },
      { type: 'annotations.restore', annotation: square(4), index: 0 },
    ];
    // A copy after each of the others is given the index that one left.
    const ops = [copyOf(100), ...others.flatMap((op, index) => [op, copyOf(101 + index)])];
    const plan = vi.fn(copiesOf);
    const shown = createRecordPredictor(plan)(records, ops);
    expect(new Set(plan.mock.calls.map(([input]) => input.byKey))).toEqual(
      new Set([records.byKey, shown.byKey]),
    );
    expect(plan.mock.calls.slice(1).every(([input]) => input.byKey === shown.byKey)).toBe(true);
    expect(shown.order).toEqual([
      'obj:4',
      'obj:1',
      'obj:100',
      'obj:20',
      'obj:101',
      'obj:102',
      'obj:103',
      'obj:2',
      'obj:104',
      'obj:105',
    ]);
    expect(records).toEqual(recordsOf(square(1), square(2), square(3)));
  });

  it('shows what its ops show one by one, over records that change, and writes to none it was given', () => {
    /** A small seeded generator (mulberry32), so a failure replays exactly. */
    const random = (seed: number) => {
      let state = seed >>> 0;
      return (count: number): number => {
        state = (state + 0x6d2b79f5) >>> 0;
        let mixed = state;
        mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
        mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
        return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * count);
      };
    };
    // A write to a frozen index or order throws.
    const frozen = (records: AnnotationRecords): AnnotationRecords => {
      Object.freeze(records.byKey);
      Object.freeze(records.order);
      return Object.freeze(records);
    };
    for (let seed = 1; seed <= 300; seed += 1) {
      const below = random(seed);
      const pages = new Map([1, 2, 3, 4].map((number) => [number, 11 + below(2)]));
      const known = () => [...pages.keys()][below(pages.size)]!;
      const at = (number: number) => square(number, pages.get(number)!);
      const added = (page: number): number => {
        const number = 100 + pages.size;
        pages.set(number, page);
        return number;
      };
      const opOf = (): PredictedOp => {
        const { ref, page } = at(known());
        switch (below(7)) {
          case 0:
          case 1:
            return {
              type: 'annotations.copy',
              refs: [ref],
              objectNumbers: [added(page.objectNumber)],
            };
          case 2:
            return {
              type: 'annotations.create',
              page,
              objectNumber: added(page.objectNumber),
              data: { subtype: 'square', box },
            };
          case 3:
            return {
              type: 'annotations.update',
              ref,
              patch: { subtype: 'square', contents: `${below(100)}` },
            };
          case 4:
            return { type: 'annotations.delete', ref };
          case 5:
            return {
              type: 'annotations.reorder',
              page,
              refs: [ref],
              position: below(2) ? 'start' : 'end',
            };
          default:
            return { type: 'annotations.restore', annotation: at(known()), index: below(3) };
        }
      };
      let records = frozen(recordsOf(at(1), at(2), at(3), at(4)));
      const ops = Array.from({ length: 3 + below(8) }, opOf);
      const predict = createRecordPredictor();
      for (let step = 0; step < 5; step += 1) {
        const shown = frozen(predict(records, ops));
        expect(shown, `seed ${seed}, step ${step}`).toEqual(ops.reduce(predictRecords, records));
        const annotation = at(known());
        const confirmed = [
          { type: 'annotations.created', annotation },
          { type: 'annotations.updated', annotation, appearance: { changed: true } },
          { type: 'annotations.deleted', page: annotation.page, deleted: [annotation.ref] },
        ];
        records = frozen(applied(records, event(confirmed[below(3)]!)));
      }
    }
  });
});
