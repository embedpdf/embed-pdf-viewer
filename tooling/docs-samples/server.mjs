import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { FRAMEWORK_SOURCES, strictPages } from '@embedpdf/tooling-strict-policy';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const website = join(repo, 'website');
const samples = join(website, 'src', 'samples');
const viewerDist = join(repo, 'packages', 'viewer', 'main', 'dist');

/** Where the examples load their documents and the viewer's CDN script from. */
const DOCUMENTS = 'https://www.embedpdf.com/pdfs/';
const VIEWER_SCRIPT = 'https://cdn.jsdelivr.net/npm/@embedpdf/viewer@3/dist/';

const TYPES = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
};

/** Every example of the docs: `{ name, framework }`, a plain HTML page's framework `vanilla`. */
export function listSamples() {
  const manifest = join(website, 'public', 'demos', 'demos-manifest.json');
  if (!existsSync(manifest)) {
    throw new Error('no examples built: run `pnpm --filter @embedpdf/website build:demos` first');
  }
  return Object.entries(JSON.parse(readFileSync(manifest, 'utf8'))).flatMap(([name, frameworks]) =>
    Object.keys(frameworks).map((framework) => ({ name, framework })),
  );
}

/** The app around a framework's example: a page with the element it mounts in. */
const appPage = ({ name, framework }) => `<!doctype html>
<html><head><meta charset="utf-8"><title>${name}</title><link rel="icon" href="data:,">
<style>html, body { margin: 0; height: 100%; } #app { height: 100%; }</style></head>
<body><div id="app"></div><script type="module">
import { mount } from '/demos/${name}.${framework}.js';
mount(document.getElementById('app'));
</script></body></html>`;

/**
 * A plain HTML example, as a reader puts it in a page. A `style` attribute in it is the reader's
 * own inline style, so it moves to the page's stylesheet, as the docs say to do.
 */
function plainPage({ name }) {
  const rules = [];
  const body = readFileSync(join(samples, `${name}.vanilla.html`), 'utf8').replace(
    /\sstyle="([^"]*)"/g,
    (_, css) => ` data-style="${rules.push(css) - 1}"`,
  );
  const css = rules.map((rule, index) => `[data-style="${index}"] { ${rule} }`).join('\n');
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${name}</title><link rel="icon" href="data:,">
<style>html, body { margin: 0; height: 100%; }\n${css}</style></head>
<body>${body}</body></html>`;
}

/** The file under `root` that `path` names, or null: a request never leaves the directory. */
function fileUnder(root, path) {
  const file = resolve(root, `.${path}`);
  return file.startsWith(root) && existsSync(file) && statSync(file).isFile() ? file : null;
}

/**
 * Serves the examples of one framework under the policy, with what that framework adds. An
 * example's page is `/sample/<name>`. Everything it loads from our sites comes from this commit.
 */
export async function serveSamples(framework) {
  const names = new Set(listSamples().map(({ name }) => name));
  const strict = strictPages(FRAMEWORK_SOURCES[framework]);
  let origin = '';
  const local = (text) =>
    text.replaceAll(DOCUMENTS, `${origin}/pdfs/`).replaceAll(VIEWER_SCRIPT, `${origin}/viewer/`);

  const server = createServer((request, response) => {
    if (strict.hearReport(request, response)) return;
    const path = decodeURIComponent(new URL(request.url, origin).pathname);
    const send = (body, type) =>
      response.writeHead(200, { ...strict.headers, 'content-type': type }).end(body);

    const sample = { name: path.replace(/^\/sample\//, ''), framework };
    if (names.has(sample.name)) {
      const page = framework === 'vanilla' ? plainPage(sample) : appPage(sample);
      return send(strict.html(local(page)), 'text/html');
    }
    const file = path.startsWith('/viewer/')
      ? fileUnder(viewerDist, path.slice('/viewer'.length))
      : (fileUnder(join(website, 'public'), path) ??
        // A plain HTML example links the stylesheet beside it.
        fileUnder(samples, path.replace(/^\/sample/, '')));
    if (!file) return response.writeHead(404).end();
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    send(extname(file) === '.js' ? local(readFileSync(file, 'utf8')) : readFileSync(file), type);
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  origin = `http://127.0.0.1:${server.address().port}`;
  return {
    pageOf: (name) => `${origin}/sample/${name}`,
    takeViolations: strict.takeViolations,
    close: () => server.close(),
  };
}
