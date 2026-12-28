/**
 * The encoder-worker pool contract: which worker each source kind
 * constructs, and that the pool round-trip is actually used. Above all, the
 * literal source `'inline'` is a string, and must never be fetched as the URL
 * "/inline" (HTML → SyntaxError → permanent main-thread fallback).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageRaster } from '@embedpdf/engine-core/runtime';
import { EngineError } from '@embedpdf/engine-core/runtime';
import { BrowserImageEncoder } from '../src/render/BrowserImageEncoder';

const files = vi.hoisted(() => ({ encoder: null as string | null }));

// Stands in for the bundler: the file it emitted, or none a worker could start from.
vi.mock('../src/worker-files', async () => {
  const { allowWorkerUrl } = await import('../src/trusted-types');
  return {
    findEngineWorkerFile: () => null,
    findEncoderWorkerFile: () => {
      if (files.encoder !== null) allowWorkerUrl(files.encoder);
      return files.encoder;
    },
    prebundledDevWasm: async () => null,
  };
});

const BUNDLED_FILE = 'https://app.test/assets/encoder-worker-abc.js';

const constructed: string[] = [];
const workerTypes: (WorkerType | undefined)[] = [];
let respond = true;

class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  constructor(url: string | URL, options?: WorkerOptions) {
    constructed.push(String(url));
    workerTypes.push(options?.type);
  }
  postMessage(msg: { id: string }): void {
    if (!respond) return;
    setTimeout(() => {
      this.onmessage?.({ data: { id: msg.id, ok: true, bytes: new ArrayBuffer(4) } });
    }, 0);
  }
  terminate(): void {}
}

const raster: PageRaster = {
  width: 2,
  height: 2,
  stride: 8,
  color: 'rgba8',
  premultipliedAlpha: false,
  data: new ArrayBuffer(16),
};

const options = { format: 'webp' as const };

beforeEach(() => {
  constructed.length = 0;
  workerTypes.length = 0;
  respond = true;
  files.encoder = BUNDLED_FILE;
  (globalThis as Record<string, unknown>).Worker = FakeWorker;
  (globalThis as Record<string, unknown>).OffscreenCanvas = class {};
});

afterEach(() => {
  delete (globalThis as Record<string, unknown>).Worker;
  delete (globalThis as Record<string, unknown>).OffscreenCanvas;
});

describe('BrowserImageEncoder worker sourcing', () => {
  it('the default starts the bundled encoder-worker.js', async () => {
    const encoder = new BrowserImageEncoder();
    const result = await encoder.encode(raster, options, new AbortController().signal);
    expect(constructed.length).toBeGreaterThan(0);
    expect(constructed.every((url) => url === BUNDLED_FILE)).toBe(true);
    // …and the pool actually did the work (the fake pool round-tripped).
    expect(result.source.kind).toBe('bytes');
    encoder.destroy();
  });

  it('the default starts from a blob: URL where the bundled file is on another origin', async () => {
    files.encoder = null;
    const encoder = new BrowserImageEncoder();
    await encoder.encode(raster, options, new AbortController().signal);
    expect(constructed.length).toBeGreaterThan(0);
    expect(constructed.every((url) => url.startsWith('blob:'))).toBe(true);
    encoder.destroy();
  });

  it("an explicit 'inline' always starts from a blob: URL — never fetches '/inline'", async () => {
    const encoder = new BrowserImageEncoder({ worker: 'inline' });
    await encoder.encode(raster, options, new AbortController().signal);
    expect(constructed.length).toBeGreaterThan(0);
    for (const url of constructed) {
      expect(url.startsWith('blob:')).toBe(true);
      expect(url.includes('inline')).toBe(false);
    }
    encoder.destroy();
  });

  it('a URL string constructs workers from that URL', async () => {
    const encoder = new BrowserImageEncoder({ worker: '/workers/encoder-worker.js' });
    await encoder.encode(raster, options, new AbortController().signal);
    expect(constructed.length).toBeGreaterThan(0);
    expect(constructed.every((u) => u.endsWith('/workers/encoder-worker.js'))).toBe(true);
    encoder.destroy();
  });

  // A classic worker can't even parse a file a dev server appended `import.meta` code to
  // (`next dev` with Fast Refresh does), so a file is a module. Chromium starts no module
  // worker from a blob: URL in a sandboxed frame, so that one is classic.
  it.each([
    ['the bundled file', 'a module', undefined, BUNDLED_FILE, 'module'],
    ['a configured URL', 'a module', '/workers/encoder-worker.js', null, 'module'],
    ['a blob: URL', 'a classic', 'inline', null, undefined],
  ] as const)('starts %s as %s worker', async (_, _kind, worker, file, type) => {
    files.encoder = file;
    const encoder = new BrowserImageEncoder(worker === undefined ? {} : { worker });
    await encoder.encode(raster, options, new AbortController().signal);
    expect(workerTypes.length).toBeGreaterThan(0);
    expect(workerTypes.every((started) => started === type)).toBe(true);
    encoder.destroy();
  });

  it('worker: false never constructs a Worker (explicit main-thread opt-out)', async () => {
    const encoder = new BrowserImageEncoder({ worker: false });
    // Node has no canvas — the main-thread path throws RuntimeUnavailable,
    // which is exactly the proof that no pool was attempted first.
    await expect(
      encoder.encode(raster, options, new AbortController().signal),
    ).rejects.toBeInstanceOf(EngineError);
    expect(constructed).toHaveLength(0);
    encoder.destroy();
  });

  it('a factory source is used verbatim', async () => {
    let made = 0;
    const encoder = new BrowserImageEncoder({
      worker: () => {
        made += 1;
        return new FakeWorker('factory://') as unknown as Worker;
      },
    });
    await encoder.encode(raster, options, new AbortController().signal);
    expect(made).toBeGreaterThan(0);
    encoder.destroy();
  });
});

describe('BrowserImageEncoder on the main thread', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['succeeds', 'is aborted', 'fails'])(
    'releases the canvas and preserves the caller’s pixels when encoding %s',
    async (outcome) => {
      const controller = new AbortController();
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({ putImageData: vi.fn() }),
        toBlob(callback: BlobCallback) {
          if (outcome === 'is aborted') controller.abort();
          callback(outcome === 'fails' ? null : new Blob(['encoded']));
        },
      };
      vi.stubGlobal('document', { createElement: () => canvas });
      vi.stubGlobal('ImageData', class {});

      const encoder = new BrowserImageEncoder({ worker: false });
      const input = { ...raster, data: raster.data.slice(0) };
      const result = encoder.encode(input, options, controller.signal);
      if (outcome === 'fails') {
        await expect(result).rejects.toThrow('canvas.toBlob returned null');
      } else if (outcome === 'is aborted') {
        await expect(result).rejects.toThrow('image encoding aborted');
      } else {
        await expect(result).resolves.toMatchObject({ source: { kind: 'bytes' } });
      }
      expect(canvas).toMatchObject({ width: 0, height: 0 });
      expect(new Uint8Array(input.data)).toEqual(new Uint8Array(raster.data));
    },
  );
});
