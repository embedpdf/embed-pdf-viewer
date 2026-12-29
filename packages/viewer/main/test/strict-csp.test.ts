/**
 * The viewer under the strict Content Security Policy that
 * docs/content/viewer/concepts/security.mdx publishes, Trusted Types enforced,
 * in the two ways its folder is served: from the page's own origin
 * (`worker-src 'self'`), and from a CDN (the CDN's origin added to
 * `script-src` and `connect-src`, and `worker-src blob:`). A page must render,
 * and not one `securitypolicyviolation` may fire. In both, a signature typed in
 * each default handwriting font is saved with its font: the fonts come as lazy
 * chunks of the viewer's folder and go to the engine as bytes, so the policy
 * needs no `font-src`. Then it prints, in each way the viewer prints.
 *
 * Runs against the built artifact (`pnpm build` first). Needs a Chromium:
 * Playwright's own (`npx playwright-core install chromium`, what CI's engine
 * job installs) or the machine's Google Chrome as the fallback (what CI's
 * packages job runs).
 */
import { createServer, type Server } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { policyText, publishedPolicy, type Policy } from '@embedpdf/tooling-strict-policy';
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, '..', 'dist');
const samplePdf = resolve(
  here,
  '..',
  '..',
  '..',
  '..',
  'examples',
  'engine-runtime-demo',
  'public',
  'sample.pdf',
);

const STRICT_POLICY = publishedPolicy();

/** The headers that enforce `policy`, with its violations reported to the page's server. */
const enforcing = (policy: Policy) => (origin: string) => ({
  'content-security-policy': policyText({ ...policy, 'report-uri': [origin + REPORT_PATH] }),
});

const TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
  '.css': 'text/css',
  '.pdf': 'application/pdf',
  '.html': 'text/html',
};

type Asset = { body: Buffer; contentType: string };

/** Every file under `root`, keyed by its URL path under `prefix`. Symlinks are not followed. */
function filesOf(root: string, prefix: string): Map<string, Asset> {
  const assets = new Map<string, Asset>();
  const walk = (directory: string, path: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) walk(file, `${path}/${entry.name}`);
      else if (entry.isFile()) {
        assets.set(`${path}/${entry.name}`, {
          body: readFileSync(file),
          contentType: TYPES[extname(file)] ?? 'application/octet-stream',
        });
      }
    }
  };
  walk(root, prefix);
  return assets;
}

/** Where a page's policy has the browser report what violated it. */
const REPORT_PATH = '/csp-report';

interface Site {
  server: Server;
  origin: string;
  /** What the browser reported, a violation inside a worker included: no page hears those. */
  reports: string[];
}

/**
 * A static server for in-memory assets: request URLs only select an entry, never a file. Its
 * headers are told the origin it got.
 */
function serve(
  assets: Map<string, Asset>,
  headersFor: (origin: string) => Record<string, string>,
): Promise<Site> {
  const reports: string[] = [];
  let origin = '';
  const server = createServer((request, response) => {
    const pathname = (request.url ?? '/').split('?')[0];
    if (pathname === REPORT_PATH) {
      let report = '';
      request.on('data', (chunk) => (report += chunk));
      request.on('end', () => {
        reports.push(report);
        response.writeHead(204).end();
      });
      return;
    }
    const asset = assets.get(pathname === '/' ? '/index.html' : pathname);
    if (!asset) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': asset.contentType, ...headersFor(origin) });
    response.end(asset.body);
  });
  return new Promise((ok) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
      ok({ server, origin, reports });
    });
  });
}

const text = (body: string, contentType: string): Asset => ({
  body: Buffer.from(body),
  contentType,
});

/**
 * The customer's page, as the policy allows it: no inline script, no inline style. Its script
 * imports the viewer from `viewerUrl` and opens the sample.
 */
function pageAssets(viewerUrl: string): Map<string, Asset> {
  return new Map([
    [
      '/index.html',
      text(
        '<!doctype html><title>strict CSP</title><link rel="icon" href="data:,">' +
          '<link rel="stylesheet" href="/page.css">' +
          '<div id="pdf-viewer"></div><script type="module" src="/main.js"></script>',
        'text/html',
      ),
    ],
    ['/page.css', text('#pdf-viewer { height: 520px; }', 'text/css')],
    [
      '/main.js',
      text(
        `import EmbedPDF from '${viewerUrl}';\n` +
          "EmbedPDF.init({ target: '#pdf-viewer', src: '/sample.pdf' });\n",
        'text/javascript',
      ),
    ],
    ['/sample.pdf', { body: readFileSync(samplePdf), contentType: 'application/pdf' }],
  ]);
}

// Two loopback ports stand in for two origins; Chrome's local-network-access
// check would deny that cross-origin fetch (it prompts a real user), which
// is a harness artifact, not a property of the artifact under test.
const LAUNCH = { args: ['--disable-features=LocalNetworkAccessChecks'] };

/** The full browser, never Playwright's headless shell: that one has no PDF viewer to print with. */
async function launch(): Promise<Browser> {
  try {
    return await chromium.launch({ ...LAUNCH, channel: 'chromium' });
  } catch {
    return chromium.launch({ ...LAUNCH, channel: 'chrome' });
  }
}

/** True once the chrome shows the page count and a page picture has loaded. */
function pageRendered(): boolean {
  const root = document.querySelector('embedpdf-viewer')?.shadowRoot;
  if (!root || !/1 \/ \d+/.test(root.textContent ?? '')) return false;
  return [...root.querySelectorAll('img')].some(
    (image) => image.src.startsWith('blob:') && image.complete && image.naturalWidth > 0,
  );
}

/** The default handwriting fonts, by their labels, and the name each embeds as. */
const SIGNATURE_FONTS = [
  { label: 'Allura', embedded: 'Allura' },
  { label: 'Great Vibes', embedded: 'GreatVibes' },
  { label: 'Caveat', embedded: 'Caveat' },
];

/**
 * Types a signature in each default handwriting font and saves it, as a person does in the
 * signature maker, and reports, per font, whether the saved library embeds the font.
 */
async function typeSignatures(page: Page): Promise<Record<string, boolean>> {
  const embedded: Record<string, boolean> = {};
  for (const font of SIGNATURE_FONTS) {
    const person = `Ada ${font.embedded}`;
    await page.evaluate(() =>
      (document.querySelector('embedpdf-viewer') as unknown as { viewer: any }).viewer
        .get('shell')
        .open('signature-maker', { exclusive: 'modal' }),
    );
    const dialog = page.locator('embedpdf-viewer [role="dialog"]');
    await dialog.waitFor({ timeout: 10_000 });
    await dialog.getByRole('button', { name: 'Type' }).first().click();
    await dialog.locator('input').first().fill(person);
    await dialog.locator('select').first().selectOption({ label: font.label });
    await dialog.getByPlaceholder('Type your name').first().fill(person);
    await dialog
      .getByRole('button', { name: 'Save' })
      .click({ timeout: 15_000 })
      .catch(async () => {
        // Save waits for a name and a mark; say which of them the dialog has.
        const fields = await dialog.evaluate((element) => ({
          inputs: [...element.querySelectorAll('input')].map((input) => input.value),
          selects: [...element.querySelectorAll('select')].map((select) => select.value),
        }));
        throw new Error(
          `Save stayed disabled for ${font.label}, the dialog holding ${JSON.stringify(fields)}`,
        );
      });
    const library = await page.waitForFunction(
      (name) =>
        (document.querySelector('embedpdf-viewer') as unknown as { viewer: any }).viewer
          .get('stamp')
          .listLibraries({ kind: 'signatures' })
          .find(
            (each: { name: string; assetIds: string[] }) =>
              each.name === name && each.assetIds.length > 0,
          )?.id ?? null,
      person,
      { timeout: 20_000 },
    );
    embedded[font.label] = await page.evaluate(
      async ({ id, name }) => {
        const viewer = (document.querySelector('embedpdf-viewer') as unknown as { viewer: any })
          .viewer;
        const bytes: Uint8Array = await viewer.get('stamp').exportLibrary(id);
        const text = new TextDecoder('latin1').decode(bytes);
        return (
          new RegExp(`/FontName\\s*/[A-Z]{6}\\+${name}`).test(text) && text.includes('/FontFile2')
        );
      },
      { id: await library.jsonValue(), name: font.embedded },
    );
  }
  return embedded;
}

/** Prepares a print of the document's first two pages, and says what it prints as. */
const preparePrint = (page: Page): Promise<unknown> =>
  page.evaluate(async () => {
    const { documents } = (document.querySelector('embedpdf-viewer') as unknown as { viewer: any })
      .viewer;
    const prepared = await documents.preparePrint(documents.getActiveId(), {
      pages: [documents.getPage(0).ref, documents.getPage(1).ref],
    });
    return prepared.quality;
  });

/** What the print's frame holds: its address's scheme, and the size of each sheet as styled. */
const printFrame = (page: Page) =>
  page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('body > iframe')!;
    // A sheet is never wider than the page it prints on, and here the frame is that page.
    Object.assign(frame.style, { width: '3000px', height: '3000px' });
    const sheets = frame.contentDocument?.querySelectorAll('.epdf-print-sheet') ?? [];
    return {
      scheme: frame.src.split(':')[0],
      sheets: [...sheets].map((sheet) => {
        const { width, height } = sheet.getBoundingClientRect();
        return { width: Math.round(width), height: Math.round(height) };
      }),
    };
  });

/**
 * Opens `url`, waits until a page has rendered (or, for the harness's own check, until a
 * violation is reported), does what `act` does there, waits a moment more for late work (the
 * thumbnails, the encoder workers), and reports what happened.
 */
async function openViewer<Acted = undefined>(
  browser: Browser,
  url: string,
  until: 'rendered' | 'violation' = 'rendered',
  act?: (page: Page) => Promise<Acted>,
  options: BrowserContextOptions & { prepare?: (page: Page) => Promise<unknown> } = {},
) {
  const { prepare, ...contextOptions } = options;
  const page = await browser.newPage(contextOptions);
  await prepare?.(page);
  const violations: string[] = [];
  const errors: string[] = [];
  const failures: string[] = [];
  const requests: string[] = [];
  const workers: string[] = [];
  // Everything the page and its workers log, for the report when something fails.
  const logs: string[] = [];
  await page.exposeFunction('reportViolation', (violation: string) => violations.push(violation));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const report = (window as unknown as { reportViolation: (violation: string) => void })
        .reportViolation;
      report(
        `${event.effectiveDirective} blocked ${event.blockedURI || '(inline)'} at ` +
          `${event.sourceFile}:${event.lineNumber} ${event.sample}`,
      );
    });
  });
  page.on('console', (message) => {
    // The browser also logs each violation.
    if (/Content Security Policy|Trusted ?Type/i.test(message.text()))
      violations.push(message.text());
    if (message.type() === 'error') errors.push(message.text());
    logs.push(`[${message.type()}] ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('requestfailed', (request) =>
    failures.push(`${request.url()}: ${request.failure()?.errorText}`),
  );
  page.on('request', (request) => requests.push(request.url()));
  page.on('worker', (worker) => {
    workers.push(worker.url());
    worker.on('console', (message) => logs.push(`[worker ${message.type()}] ${message.text()}`));
  });

  /** What the page showed and said: the end of every failure's message. */
  const report = async () => {
    const shadowText = await page.evaluate(
      () => document.querySelector('embedpdf-viewer')?.shadowRoot?.textContent?.slice(0, 400) ?? '',
    );
    return [
      `browser: ${page.context().browser()?.version()}`,
      `shadow text: ${shadowText}`,
      `violations: ${violations.join('\n  ')}`,
      `errors: ${errors.join('\n  ')}`,
      `failures: ${failures.join('\n  ')}`,
      `console: ${logs.join('\n  ')}`,
    ]
      .map((line) => `\n ${line}`)
      .join('');
  };

  await page.goto(url);
  const deadline = Date.now() + 60_000;
  const done = async () =>
    until === 'violation' ? violations.length > 0 : await page.evaluate(pageRendered);
  while (!(await done())) {
    if (Date.now() > deadline) {
      throw new Error(
        `${until === 'violation' ? 'no violation reported' : 'no page rendered'}.${await report()}`,
      );
    }
    await page.waitForTimeout(100);
  }
  let acted: Acted | undefined;
  try {
    acted = act ? await act(page) : undefined;
  } catch (error) {
    throw new Error(`${(error as Error).message}${await report()}`);
  }
  await page.waitForTimeout(1500);
  await page.close();
  return { violations, errors, failures, requests, workers, acted };
}

describe('the viewer under the strict policy', () => {
  const servers: Server[] = [];
  let browser: Browser;

  beforeAll(async () => {
    expect(existsSync(join(dist, 'embedpdf.js')), 'run `pnpm build` first').toBe(true);
    browser = await launch();
  });
  afterAll(async () => {
    await browser?.close();
    for (const server of servers) server.close();
  });

  it("ships the engine's worker files in the folder, next to embedpdf.wasm", () => {
    for (const file of ['embedpdf.wasm', 'embedpdf-worker.js', 'encoder-worker.js']) {
      expect(existsSync(join(dist, file)), file).toBe(true);
    }
  });

  // The harness's own check: a policy the viewer can't run under is reported, not missed.
  it.each([
    ['refuses every worker', { 'worker-src': ["'none'"] }, /worker-src/],
    ['names another Trusted Types policy', { 'trusted-types': ['other'] }, /trusted-types/],
  ])('hears the violation of a policy that %s', async (_name, change, directive) => {
    const assets = pageAssets('/embedpdf/embedpdf.js');
    for (const [path, asset] of filesOf(dist, '/embedpdf')) assets.set(path, asset);
    const policy = { ...STRICT_POLICY, ...change };
    const site = await serve(assets, enforcing(policy));
    servers.push(site.server);

    const result = await openViewer(browser, `${site.origin}/`, 'violation');

    expect(result.violations.join('\n')).toMatch(directive);
  });

  it('hears a violation inside the worker, even one the worker catches', async () => {
    const assets = pageAssets('/embedpdf/embedpdf.js');
    for (const [path, asset] of filesOf(dist, '/embedpdf')) assets.set(path, asset);
    const worker = assets.get('/embedpdf/embedpdf-worker.js')!;
    const body = Buffer.concat([worker.body, Buffer.from("\n;try{new Function('')}catch{}")]);
    assets.set('/embedpdf/embedpdf-worker.js', { ...worker, body });
    const site = await serve(assets, enforcing(STRICT_POLICY));
    servers.push(site.server);

    await openViewer(browser, `${site.origin}/`);

    expect(site.reports.join('\n')).toMatch(/require-trusted-types-for/);
  });

  it("renders from the page's own origin with worker-src 'self', types a signature in each default font, and nothing violates the policy", async () => {
    const assets = pageAssets('/embedpdf/embedpdf.js');
    for (const [path, asset] of filesOf(dist, '/embedpdf')) assets.set(path, asset);
    const site = await serve(assets, enforcing(STRICT_POLICY));
    servers.push(site.server);

    const result = await openViewer(browser, `${site.origin}/`, 'rendered', typeSignatures);

    expect([...result.violations, ...site.reports]).toEqual([]);
    expect(result.acted).toEqual({ Allura: true, 'Great Vibes': true, Caveat: true });
    expect(
      result.requests.filter((request) => /\/chunks\/(allura|great-vibes|caveat)-/.test(request)),
    ).toHaveLength(3);
    expect(result.workers).toContain(`${site.origin}/embedpdf/embedpdf-worker.js`);
    expect(result.workers.every((worker) => worker.startsWith(`${site.origin}/embedpdf/`))).toBe(
      true,
    );
    expect(
      result.requests.filter(
        (request) => !request.startsWith(site.origin) && !request.startsWith('blob:'),
      ),
    ).toEqual([]);
    expect(result.failures).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  it('renders from a CDN with the CDN variant (worker-src blob:), types a signature in each default font, and nothing violates the policy', async () => {
    // What a public CDN sends: the folder, with CORS, and no policy of its own.
    const cdn = await serve(filesOf(dist, ''), () => ({ 'access-control-allow-origin': '*' }));
    servers.push(cdn.server);
    const policy = {
      ...STRICT_POLICY,
      'script-src': ["'self'", cdn.origin, "'wasm-unsafe-eval'"],
      'worker-src': ['blob:'],
      'connect-src': ["'self'", cdn.origin],
    };
    const site = await serve(pageAssets(`${cdn.origin}/embedpdf.js`), enforcing(policy));
    servers.push(site.server);

    const result = await openViewer(browser, `${site.origin}/`, 'rendered', typeSignatures);

    expect([...result.violations, ...site.reports]).toEqual([]);
    expect(result.acted).toEqual({ Allura: true, 'Great Vibes': true, Caveat: true });
    expect(
      result.requests.filter((request) =>
        new RegExp(`^${cdn.origin}/chunks/(allura|great-vibes|caveat)-`).test(request),
      ),
    ).toHaveLength(3);
    expect(result.workers.length).toBeGreaterThan(0);
    expect(result.workers.every((worker) => worker.startsWith('blob:'))).toBe(true);
    const foreign = result.requests.filter(
      (request) =>
        !request.startsWith(site.origin) &&
        !request.startsWith(cdn.origin) &&
        !request.startsWith('blob:'),
    );
    expect(foreign).toEqual([]);
    expect(result.failures).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  describe('printing', () => {
    const LETTER = { width: 816, height: 1056 };
    const noPdfViewer = (page: Page) =>
      page.addInitScript(() =>
        Object.defineProperty(navigator, 'pdfViewerEnabled', { value: false }),
      );

    /**
     * Chrome tells a page of a refused frame twice, in either order: the violation, and the `load`
     * of the error page it shows there. Here the page hears `last` only after the other one.
     */
    const hearLast = (page: Page, last: 'load' | 'securitypolicyviolation') =>
      page.addInitScript((last) => {
        const first = last === 'load' ? 'securitypolicyviolation' : 'load';
        const ofFrame = (event: Event) =>
          event instanceof SecurityPolicyViolationEvent
            ? event.effectiveDirective === 'frame-src'
            : event.target instanceof HTMLIFrameElement;
        let heardFirst = false;
        let tellHeld = () => {};
        // The window hears a violation before the document does, but no `load`.
        window.addEventListener('securitypolicyviolation', hear, true);
        document.addEventListener('load', hear, true);
        function hear(event: Event) {
          if (heardFirst || !ofFrame(event)) return;
          if (event.type === first) {
            heardFirst = true;
            setTimeout(() => tellHeld());
            return;
          }
          event.stopImmediatePropagation();
          const { target } = event;
          const again =
            event instanceof SecurityPolicyViolationEvent
              ? new SecurityPolicyViolationEvent(event.type, event)
              : new Event(event.type);
          tellHeld = () => void target!.dispatchEvent(again);
        }
      }, last);

    async function hostPage(policy: Policy): Promise<Site> {
      const assets = pageAssets('/embedpdf/embedpdf.js');
      for (const [path, asset] of filesOf(dist, '/embedpdf')) assets.set(path, asset);
      const site = await serve(assets, enforcing(policy));
      servers.push(site.server);
      return site;
    }

    it("prints the PDF itself, from the browser's own PDF viewer, and nothing violates the policy", async () => {
      const site = await hostPage(STRICT_POLICY);
      const result = await openViewer(browser, `${site.origin}/`, 'rendered', async (page) => ({
        quality: await preparePrint(page),
        frame: await printFrame(page),
      }));

      expect([...result.violations, ...site.reports]).toEqual([]);
      expect(result.acted).toEqual({
        quality: { kind: 'pdf' },
        frame: { scheme: 'blob', sheets: [] },
      });
      expect(result.errors).toEqual([]);
    });

    it('prints pictures from a frame, each sheet the size of its page, where the browser has no PDF viewer, and nothing violates the policy', async () => {
      const site = await hostPage(STRICT_POLICY);
      const result = await openViewer(
        browser,
        `${site.origin}/`,
        'rendered',
        async (page) => ({ quality: await preparePrint(page), frame: await printFrame(page) }),
        { prepare: noPdfViewer },
      );

      expect([...result.violations, ...site.reports]).toEqual([]);
      expect(result.acted).toEqual({
        quality: { kind: 'images', dpi: 300 },
        frame: { scheme: '', sheets: [LETTER, LETTER] },
      });
      expect(result.errors).toEqual([]);
    });

    it('prints pictures from the page itself on an iPhone, one sheet of paper each, and nothing violates the policy', async () => {
      const site = await hostPage(STRICT_POLICY);
      const result = await openViewer(
        browser,
        `${site.origin}/`,
        'rendered',
        async (page) => {
          const quality = await preparePrint(page);
          const paper = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
          return { quality, papers: paper.match(/\/MediaBox \[[^\]]*\]/g) };
        },
        {
          userAgent:
            'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 ' +
            '(KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1',
        },
      );

      expect([...result.violations, ...site.reports]).toEqual([]);
      expect(result.acted).toEqual({
        quality: { kind: 'images', dpi: 300 },
        papers: ['/MediaBox [0 0 612 792]', '/MediaBox [0 0 612 792]'],
      });
      expect(result.errors).toEqual([]);
    });

    it.each([
      ["before the frame's load", 'load'],
      ["after the frame's load", 'securitypolicyviolation'],
    ] as const)(
      "prints pictures when the policy refuses the PDF's frame, told %s",
      async (_when, last) => {
        const { 'frame-src': _, ...withoutFrames } = STRICT_POLICY;
        const site = await hostPage(withoutFrames);
        const result = await openViewer(
          browser,
          `${site.origin}/`,
          'rendered',
          async (page) => {
            const printed = { quality: await preparePrint(page), frame: await printFrame(page) };
            // The browser reports the refusal in its own time.
            await expect.poll(() => site.reports.length, { message: 'reports' }).toBeGreaterThan(0);
            return printed;
          },
          { prepare: (page) => hearLast(page, last) },
        );

        expect(result.acted).toEqual({
          quality: { kind: 'images', dpi: 300 },
          frame: { scheme: '', sheets: [LETTER, LETTER] },
        });
        const reported = site.reports.map((report) => JSON.parse(report)['csp-report']);
        expect(reported.map((report) => report['effective-directive'])).toEqual(['frame-src']);
      },
    );
  });
});
