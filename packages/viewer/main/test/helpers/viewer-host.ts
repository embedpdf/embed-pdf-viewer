/**
 * What the browser tests that put the built snippet on a host page share: one
 * origin serving the artifact, the test's pages, a document and a font, under
 * the policy the docs publish; a Chromium (Playwright's own, or the local
 * Google Chrome); and the waits.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PAGE_NONCE, strictPages } from '@embedpdf/tooling-strict-policy';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, afterEach, expect } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * `features` with the ones that start off turned on, as page source: the whole viewer, for the
 * tests that open the Form, Redact or Measure tab, or take a snapshot.
 */
export const EVERY_FEATURE =
  "{ measurement: true, redaction: true, 'forms.building': true, snapshots: true, 'signatures.statusBar': true }";

/** The built artifact the tests load. */
export const dist = resolve(here, '..', '..', 'dist');
const samplePdf = resolve(here, '../../../../../examples/engine-runtime-demo/public/sample.pdf');
const fontFile = resolve(here, '..', '..', 'public', 'fonts', 'Roboto-Regular.ttf');

const TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
  '.pdf': 'application/pdf',
  '.ttf': 'font/ttf',
  '.html': 'text/html',
};

/**
 * Every page runs under the policy of docs/content/viewer/concepts/security.mdx, so each test
 * also checks that what it does in the viewer violates nothing.
 */
const policies: ReturnType<typeof strictPages>[] = [];
const expectNoViolations = () =>
  expect(
    policies.flatMap((policy) => policy.takeViolations()),
    'violations of the published policy',
  ).toEqual([]);
afterEach(expectNoViolations);
// A report can arrive after its test ended.
afterAll(expectNoViolations);

export interface ViewerHost {
  readonly origin: string;
  close(): Promise<void>;
}

export interface ServeOptions {
  /** What the pages need beside the published policy: sources, by directive. */
  sources?: Readonly<Record<string, string[]>>;
  /** Lets a page of any origin read the files, as a page in a sandboxed frame has to. */
  cors?: boolean;
}

/**
 * Serve `dist` at the root, `/sample.pdf`, `/fonts/brand.ttf` and each page by
 * its path: HTML given as a string, whose own inline styles and scripts the
 * policy allows, any other file as its bytes, typed by its extension. The files
 * are read once; a request only selects one of them.
 */
export async function serveViewer(
  pages: Readonly<Record<string, string | Buffer>>,
  { sources, cors = false }: ServeOptions = {},
): Promise<ViewerHost> {
  const strict = strictPages(sources);
  policies.push(strict);
  const headers = { ...strict.headers, ...(cors && { 'access-control-allow-origin': '*' }) };
  const assets = new Map<string, { body: Buffer | string; type: string }>();
  const walk = (directory: string, prefix: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) walk(file, `${prefix}/${entry.name}`);
      else if (entry.isFile()) {
        const type = TYPES[extname(file)] ?? 'application/octet-stream';
        assets.set(`${prefix}/${entry.name}`, { body: readFileSync(file), type });
      }
    }
  };
  walk(dist, '');
  assets.set('/sample.pdf', { body: readFileSync(samplePdf), type: TYPES['.pdf']! });
  assets.set('/fonts/brand.ttf', { body: readFileSync(fontFile), type: TYPES['.ttf']! });
  for (const [path, body] of Object.entries(pages)) {
    assets.set(path, {
      body: typeof body === 'string' ? strict.html(body) : body,
      type: TYPES[extname(path)] ?? TYPES['.html']!,
    });
  }
  const server: Server = createServer((request, response) => {
    if (strict.hearReport(request, response)) return;
    const asset = assets.get((request.url ?? '/').split('?')[0]!);
    if (!asset) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { ...headers, 'content-type': asset.type });
    response.end(asset.body);
  });
  const origin = await new Promise<string>((ok) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      ok(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`);
    });
  });
  return { origin, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

export async function launchChromium(): Promise<Browser> {
  try {
    return await chromium.launch();
  } catch {
    return chromium.launch({ channel: 'chrome' });
  }
}

/** A page or one of its frames: what the waits need of either. */
type Shown = Pick<Page, 'evaluate' | 'waitForFunction'>;

/**
 * Wait until the viewer shows the opened document: its pages are counted, where the page number
 * reads them (a document of one page has no page number to show), and the chrome has drawn them.
 */
export async function waitForDocument(page: Shown): Promise<void> {
  await page.waitForFunction(
    () => {
      const element = document.querySelector('embedpdf-viewer') as
        | (Element & { viewer?: { get(name: 'stage'): { getPageCount(): number } } | null })
        | null;
      try {
        return (element?.viewer?.get('stage').getPageCount() ?? 0) > 0;
      } catch {
        // While the document loads, the Stage isn't there to ask.
        return false;
      }
    },
    null,
    { timeout: 60_000 },
  );
  await frames(page);
}

/** Set the page's own stylesheet `id` to `css`, in place of what it held. */
export function setPageStyle(page: Page, id: string, css: string): Promise<void> {
  return page.evaluate(
    ({ id, css, nonce }) => {
      let style = document.getElementById(id) as HTMLStyleElement | null;
      if (!style) {
        style = document.createElement('style');
        style.id = id;
        style.nonce = nonce;
        document.head.append(style);
      }
      style.textContent = css;
    },
    { id, css, nonce: PAGE_NONCE },
  );
}

/** Let the viewer render and run its effects: two frames. */
export function frames(page: Shown): Promise<unknown> {
  return page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
}

/** The cursor the viewer shows at a point. */
const cursorAt = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([x, y]) => {
      const element = document
        .querySelector('embedpdf-viewer')!
        .shadowRoot!.elementFromPoint(x!, y!);
      return element && getComputedStyle(element).cursor;
    },
    [x, y],
  );

/** Drag across the line of text at `y`, from `from` to `to`, once the page's text is there to select. */
export async function selectText(page: Page, y: number, from: number, to: number): Promise<void> {
  // Over text the pointer is an I-beam. The viewer looks when it moves, so it keeps moving.
  await expect
    .poll(
      async () => {
        await page.mouse.move(from - 1, y);
        await page.mouse.move(from, y);
        return cursorAt(page, from, y);
      },
      { message: 'the pointer over the text' },
    )
    .toBe('text');
  await page.mouse.down();
  await page.mouse.move((from + to) / 2, y, { steps: 5 });
  await page.mouse.move(to, y, { steps: 5 });
  await page.mouse.up();
  await frames(page);
}

/**
 * How far apart a coasting scroll's wheels are, by their own time: a little over a frame, so each
 * one tells the Stage a speed.
 */
const WHEEL_SECONDS = 0.02;

/**
 * Wheels down at a point, `WHEEL_SECONDS` apart by the time each says it happened, however late
 * this machine delivers them. The Stage reads a scroll's speed from those times.
 */
export async function evenlyTimed(
  page: Page,
  at: { x: number; y: number },
  deltas: number[],
): Promise<void> {
  const devtools = await page.context().newCDPSession(page);
  const startSeconds = Date.now() / 1000;
  for (const [wheel, deltaY] of deltas.entries()) {
    await devtools.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      ...at,
      deltaX: 0,
      deltaY,
      timestamp: startSeconds + wheel * WHEEL_SECONDS,
    });
  }
}

/**
 * Wait out a slide or a fade: the time one takes, then until none is still running in the viewer
 * (a busy machine starts one late). Endless animations, a spinner's, don't count.
 */
export async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(350);
  await page.waitForFunction(() =>
    document
      .querySelector('embedpdf-viewer')!
      .shadowRoot!.getAnimations()
      .every(
        (animation) =>
          animation.playState !== 'running' ||
          animation.effect?.getComputedTiming().endTime === Infinity,
      ),
  );
}
