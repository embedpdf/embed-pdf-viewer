import { annotationKey, toPageRef } from '@embedpdf/engine-core/runtime';
import type { Annotation } from '@embedpdf/engine-core/runtime';
import { describe, expect, it } from 'vitest';

import { createRecordsMirror, NO_RECORDS } from '../../src/sync/records';

const annotation = (page: number, objectNumber: number): Annotation =>
  ({
    ref: { kind: 'objectNumber', page: toPageRef(page), objectNumber },
    page: toPageRef(page),
    subtype: 'square',
  }) as unknown as Annotation;

async function reread(before: Annotation[], after: Annotation[], pages: number[]) {
  let current = before;
  let options: any;
  const doc = {
    security: { allows: () => true },
    annotations: {
      list: async (request?: { pages?: { objectNumber: number }[] }) => ({
        annotations: request?.pages
          ? current.filter((item) =>
              request.pages!.some((page) => page.objectNumber === item.page.objectNumber),
            )
          : current,
        auditHead: 0,
      }),
    },
  };
  const ctx: any = {
    doc,
    document: () => ({
      pages: [toPageRef(11), toPageRef(12), toPageRef(13)].map((ref) => ({ ref })),
    }),
    mirror: (config: any) => {
      options = config;
      return { get: () => initial };
    },
  };
  let initial: any = NO_RECORDS;
  createRecordsMirror(ctx, { recordsChanged: { emit() {} } } as any);
  const signal = new AbortController().signal;
  initial = (await options.load(doc, signal)).value;
  current = after;
  const merge = await options.loadPages(doc, pages.map(toPageRef), signal);
  return merge(initial).order as string[];
}

const keys = (items: Annotation[]) => items.map((item) => annotationKey(item.ref));

describe('annotation order after reading pages again', () => {
  const a = annotation(11, 1);
  const b = annotation(11, 2);
  const c = annotation(11, 3);
  const x = annotation(12, 4);
  const y = annotation(13, 5);

  it.each([
    ['first', [b, c, x, y]],
    ['middle', [a, c, x, y]],
    ['last', [a, b, x, y]],
  ])('restores the %s annotation of a page to its engine position', async (_name, remaining) => {
    expect(await reread(remaining as Annotation[], [a, b, c, x, y], [11])).toEqual(
      keys([a, b, c, x, y]),
    );
  });

  it('uses the engine order when several pages are read together', async () => {
    const d = annotation(12, 6);
    expect(await reread([b, c, x, y], [a, b, c, d, x, y], [11, 12])).toEqual(
      keys([a, b, c, d, x, y]),
    );
  });
});
