/**
 * `memory` on a local engine: what its host keeps between jobs. The setting reaches the engine
 * host wherever it runs; here it is read off the host's own behaviour: with a budget of zero
 * bytes for parsed pages, a page is parsed again for its next picture.
 *
 * Mock-free: the real wasm runtime, with the page loads counted.
 */
import { describe, expect, test } from 'vitest';
import { createPdfRuntime, type PdfRuntimeModule } from '@embedpdf/engine-runtime';
import { LocalEngine } from '../src/index';
import { hostOptionsOf, type EngineHostSettings } from '../src/engine-options';
import { InlineTransport } from '../src/transport/InlineTransport';
import { pdf } from './helpers/miniPdf';

const stream = (body: string) => `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
const DOCUMENT = pdf({
  1: '<< /Type /Catalog /Pages 2 0 R >>',
  2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>',
  4: stream('0 g 20 150 40 30 re f'),
});

/** The runtime, counting the pages it parses. */
function counting(runtime: PdfRuntimeModule) {
  const counts = { loads: 0 };
  const fn = new Proxy(runtime.fn, {
    get(target, name, receiver) {
      const original = Reflect.get(target, name, receiver) as unknown;
      if (
        name === 'EPDFDoc_LoadPageByObjectNumberNormalized' ||
        name === 'EPDFDoc_StartLoadPageByObjectNumber'
      ) {
        return (...args: unknown[]) => {
          counts.loads++;
          return (original as (...values: unknown[]) => unknown)(...args);
        };
      }
      return original;
    },
  });
  return { runtime: Object.create(runtime, { fn: { value: fn } }) as PdfRuntimeModule, counts };
}

/** Two pictures of the one page, one after the other; how many times the page was parsed. */
async function pageLoadsFor(settings: EngineHostSettings | undefined): Promise<number> {
  const { runtime, counts } = counting(await createPdfRuntime({ prefer: 'wasm' }));
  const engine = LocalEngine.fromTransport({ transport: new InlineTransport(runtime, settings) });
  try {
    const doc = await engine.open({ kind: 'bytes', id: 'engine-memory', bytes: DOCUMENT.slice() });
    const { pages } = await doc.pages.list();
    const before = counts.loads;
    const viewport = { kind: 'scale', scale: 1 } as const;
    await doc.page(pages[0]!.ref).render.raw({ viewport });
    await doc.page(pages[0]!.ref).render.raw({ viewport });
    const loads = counts.loads - before;
    await doc.close();
    return loads;
  } finally {
    await engine.destroy();
  }
}

describe('engine memory settings', () => {
  test('a setting left out keeps the host default; one given becomes the host option', () => {
    expect(hostOptionsOf(undefined)).toEqual({});
    expect(hostOptionsOf({})).toEqual({});
    expect(hostOptionsOf({ memory: { parsedPagesBytes: 64 << 20 } })).toEqual({
      parsedPageBudgetBytes: 64 << 20,
    });
    expect(hostOptionsOf({ memory: { parsedPagesBytes: 0, decodedImagesBytes: 0 } })).toEqual({
      parsedPageBudgetBytes: 0,
      decodedImageBudgetBytes: 0,
    });
  });

  test('by default a page stays parsed between two pictures of it', async () => {
    expect(await pageLoadsFor(undefined)).toBe(1);
  });

  test('with no bytes for parsed pages, the page is parsed again for the second picture', async () => {
    expect(await pageLoadsFor({ memory: { parsedPagesBytes: 0 } })).toBe(2);
  });
});
