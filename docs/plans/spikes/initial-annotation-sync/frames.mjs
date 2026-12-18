import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve, extname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(process.env.VIEWER ?? 'packages/viewer/main');
const dist = resolve(root, 'dist');
const { chromium } = await import(
  pathToFileURL(join(root, 'node_modules/playwright-core/index.mjs')).href
);
const fixture = readFileSync(process.env.FIXTURE ?? 'fixture.json', 'utf8');
// Serve only this generated fixture and the built viewer on a temporary loopback port.
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/fixture.json')
    return res.writeHead(200, { 'content-type': 'application/json' }).end(fixture);
  if (path === '/favicon.ico') return res.writeHead(204).end();
  if (path === '/')
    return res.writeHead(200, { 'Content-Type': 'text/html' })
      .end(`<!doctype html><meta charset="utf-8"><style>body{margin:0}#viewer{width:1000px;height:850px}</style>
 <div id="viewer"></div>
 <script type="module">
import EmbedPDF, { clientSync } from '/embedpdf.js';
const { pdf, writes, author } = await (await fetch('/fixture.json')).json();
const mode = new URL(location.href).searchParams.get('mode');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
window.events = [];
const trace = (s) => window.events.push([s, Math.round(performance.now())]);
EmbedPDF.init({
  target: '#viewer',
  theme: 'light',
  identity: { userId: 'ben' },
  scope: ['*'],
  documents: [{ id: 'review', src: new Uint8Array(pdf) }],
  sync: clientSync(async ({ sync }) => {
    trace('connect');

    await sleep(580);
    const inputs =
      mode === 'together'
        ? [{ base: writes[0].base, records: writes.flatMap((c) => c.records), resources: {} }]
        : writes;
    for (const input of inputs) {
      const res = await sync.apply(input, { author });
      if (res.dropped.length) throw Error('dropped');
      trace('applied');
      if (input !== inputs.at(-1)) await sleep(175);
    }
    trace('done');
    window.done = true;
  }),
});
 </script>`);
  const file = resolve(dist, '.' + path);
  if (!file.startsWith(dist + sep) || !existsSync(file) || !statSync(file).isFile())
    return res.writeHead(404).end();
  const ext = extname(file);
  const data = readFileSync(file);
  res
    .writeHead(200, {
      'content-type':
        {
          '.js': 'text/javascript',
          '.wasm': 'application/wasm',
          '.css': 'text/css',
          '.ttf': 'font/ttf',
          '.woff2': 'font/woff2',
        }[ext] || 'application/octet-stream',
    })
    .end(data);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome' });
  for (const mode of ['each', 'together']) {
    const tab = await browser.newPage({ viewport: { width: 1000, height: 850 } });
    tab.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 240)));
    tab.on('console', (m) => {
      if (m.type() === 'error') console.log(m.text().slice(0, 200));
    });
    const cdp = await tab.context().newCDPSession(tab);
    const frames = [];
    cdp.on('Page.screencastFrame', async ({ data, sessionId, metadata }) => {
      frames.push({ data, ts: metadata.timestamp });
      await cdp.send('Page.screencastFrameAck', { sessionId });
    });
    await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
    await tab.goto('http://127.0.0.1:' + server.address().port + '/?mode=' + mode);
    await tab.waitForFunction(() => window.done, null, { timeout: 15000 });
    // Allow the last image time to appear in this baseline capture.
    await tab.waitForTimeout(1000);
    await cdp.send('Page.stopScreencast');
    const out = await tab.evaluate(async (frames) => {
      const canvas = document.createElement('canvas'),
        ctx = canvas.getContext('2d', { willReadFrequently: true });
      canvas.width = 1000;
      canvas.height = 850;
      const seen = [];
      for (const { data, ts } of frames) {
        const image = new Image();
        image.src = 'data:image/png;base64,' + data;
        await image.decode();
        ctx.drawImage(image, 0, 0, 1000, 850);
        const raw = ctx.getImageData(0, 0, 1000, 850).data;
        let page = 0,
          transient = 0,
          x = 0,
          kept = 0;
        for (let i = 0; i < raw.length; i += 16) {
          const r = raw[i],
            g = raw[i + 1],
            b = raw[i + 2];
          if (r < 35 && g > 222 && b < 35) page++;
          if (r > 222 && b > 222 && g < 35) {
            transient++;
            x += (i / 4) % 1000;
          }
          if (r > 235 && g > 65 && g < 105 && b < 26) kept++;
        }
        // Keep only transitions. An old square at two different x coordinates records a move.
        const state = [
          page > 250 ? 'pdf' : '-',
          transient > 250 ? 'old@' + Math.round(x / transient) : '-',
          kept > 250 ? 'kept' : '-',
        ].join(' ');
        if (state !== seen.at(-1)?.[0])
          seen.push([state, Math.round(ts * 1000 - performance.timeOrigin)]);
      }
      return { events: window.events, seen };
    }, frames);
    console.log(mode, frames.length, JSON.stringify(out));
    if (
      !process.argv.includes('--baseline') &&
      out.seen.some(([state]) => state.includes('old@'))
    ) {
      throw new Error('A frame showed the deleted annotation while opening.');
    }
    if (!out.seen.some(([state]) => state === 'pdf - kept')) {
      throw new Error('No frame with the surviving annotation. Inspect the viewer output.');
    }
    await tab.close();
  }
} finally {
  await browser?.close();
  server.close();
}
