/**
 * The `saveFile` and `printer` configs: an app saves the viewer's files, and prints, its own way.
 * Everything the viewer can save reaches the app's `saveFile`, from its command or its button, as
 * a named `File` with what it is and which document it comes from, and the browser downloads
 * nothing past it. A save that takes a while doesn't stop another file's, and one that fails is
 * reported once. Both change in place, and `null` gives saves back to the browser.
 *
 * Runs against the built snippet (`pnpm build` first).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  dist,
  frames,
  launchChromium,
  serveViewer,
  waitForDocument,
  type ViewerHost,
} from './helpers/viewer-host';

const fixture = (name: string) =>
  readFileSync(resolve(dist, '../../../engine/main/test/fixtures', name)).toString('base64');

const page = `<!doctype html><html><head><meta charset="utf-8">
<title>save file</title>
<style>
  body { margin: 0; }
  #viewer { position: absolute; left: 0; top: 0; width: 1280px; height: 760px; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF, { createTestSigner } from '/embedpdf.js';
  const bytes = (base64) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const signingKey = await createTestSigner({ commonName: 'Test signer' });
  window.mark = { source: bytes('${fixture('signature_artwork.pdf')}') };
  window.saved = [];
  window.printed = [];
  window.saveAs = (label) => async (file, { purpose, documentId }) => {
    await window.held;
    const start = new TextDecoder('latin1').decode(await file.slice(0, 4).arrayBuffer());
    window.saved.push([label, purpose, documentId, file.name, file.type, start].join(' | '));
  };
  window.printAs = (label) => ({
    stage: async (sheets, { name }) => {
      for await (const _sheet of sheets);
      return {
        print: async () => void window.printed.push(label + ' ' + name),
        destroy: () => {},
      };
    },
  });
  window.element = EmbedPDF.init({
    target: '#viewer',
    documents: [{ src: bytes('${fixture('unsigned_sigfield.pdf')}'), id: 'a', name: 'Contract' }],
    theme: 'light',
    features: { snapshots: true },
    plugins: { signature: { signingKey }, stamp: { standard: false } },
    saveFile: window.saveAs('app'),
    printer: window.printAs('app'),
  });
</script>
</body></html>`;

declare global {
  interface Window {
    // The same shape the other viewer tests give it.
    element: HTMLElement & Record<string, unknown> & { viewer: any; config: any };
    /** A one-page PDF: what a signature is drawn with. */
    mark: { source: Uint8Array };
    /** What `saveFile` got: `<label> | <purpose> | <document id> | <name> | <type> | <start>`. */
    saved: string[];
    /** What the printer printed, as `<label> <name>`. */
    printed: string[];
    /** While set, a save waits for it. */
    held?: Promise<void>;
    finishSaves?: () => void;
    saveAs(label: string): (file: File, context: any) => unknown;
    printAs(label: string): unknown;
  }
}

describe.skipIf(!existsSync(join(dist, 'embedpdf.js')))('saveFile and printer', () => {
  let host: ViewerHost;
  let browser: Browser;
  let tab: Page;
  /** The names of the browser's own downloads. */
  let past: string[];
  /** What the page heard as an error nobody handled. */
  let unhandled: string[];

  beforeAll(async () => {
    host = await serveViewer({ '/save-file.html': page });
    browser = await launchChromium();
    tab = await browser.newPage({ viewport: { width: 1280, height: 760 } });
    past = [];
    tab.on('download', (download) => past.push(download.suggestedFilename()));
    unhandled = [];
    tab.on('pageerror', (error) => unhandled.push(error.message));
    await tab.goto(`${host.origin}/save-file.html`);
    await waitForDocument(tab);
    await frames(tab);
  });

  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  /** Run one of the viewer's commands, as its button does. */
  const run = (command: string) =>
    tab.evaluate((id) => {
      window.element.viewer.commands.execute(id).catch(() => {});
    }, command);
  const button = (name: string) => tab.getByRole('button', { name, exact: true });
  /** The one file the app got since the last time asked. */
  const saved = async () => {
    await tab.waitForFunction(() => window.saved.length > 0);
    return tab.evaluate(() => window.saved.splice(0));
  };

  it('gets the document, with its name and its changes', async () => {
    await run('document:download');
    expect(await saved()).toEqual([
      'app | document:download | a | Contract.pdf | application/pdf | %PDF',
    ]);
  });

  it('gets pages taken out, and a file attached to the document', async () => {
    await tab.evaluate(() => {
      const { viewer } = window.element;
      viewer.get('pageEdit').select([viewer.documents.getPage(0).ref]);
    });
    await run('page:extract');
    expect((await saved())[0]).toMatch(
      /^app \| page:extract \| a \| Contract.* \| application\/pdf \| %PDF$/,
    );

    await tab.evaluate(async () => {
      const attachment = window.element.viewer.get('attachment');
      await attachment.create([{ data: new File(['a,b'], 'costs.csv', { type: 'text/csv' }) }]);
      attachment.select(attachment.list());
    });
    await run('attachment:save');
    expect(await saved()).toEqual(['app | attachment:save | a | costs.csv | text/csv | a,b']);
  });

  it('gets a snapshot', async () => {
    await run('tool:snapshot');
    await tab.mouse.click(640, 400);
    await tab.waitForFunction(() => window.element.viewer.get('render').getSnapshot() !== null);
    await button('Save Image').click();
    expect((await saved())[0]).toMatch(
      /^app \| snapshot:save \| a \| Contract p1\.png \| image\/png \| .PNG$/,
    );
    await run('snapshot:clear');
  });

  it('gets a library of stamps, and a signature of the user’s: neither is a document’s', async () => {
    await tab.evaluate(async () => {
      const stamp = window.element.viewer.get('stamp');
      await stamp.importLibrary(window.mark.source, { name: 'Office' });
      const { library } = await stamp.createLibrary('Ada', { kind: 'signatures' });
      await stamp.createAsset({ libraryId: library.id, label: 'Ada', ...window.mark });
    });
    await run('panel:stamps');
    await button('Export library as PDF').click();
    expect(await saved()).toEqual(['app | stamp:export |  | Office.pdf | application/pdf | %PDF']);
    await run('panel:signatures');
    await button('Export as PDF').click();
    expect(await saved()).toEqual(['app | signature:export |  | Ada.pdf | application/pdf | %PDF']);
  });

  it('gets the version a signature covers', async () => {
    await tab.evaluate(async () => {
      const field = { kind: 'fqn', name: 'sig' };
      const signature = window.element.viewer.get('signature');
      await signature.sign({ field, mark: window.mark });
      signature.requestInspection(field);
    });
    await button('Download signed version').click();
    expect(await saved()).toEqual([
      'app | signature:revision | a | sig-signed.pdf | application/pdf | %PDF',
    ]);
  });

  it('keeps the viewer working while a save takes its time', async () => {
    await tab.evaluate(() => {
      window.held = new Promise((done) => {
        window.finishSaves = done;
      });
    });
    await run('document:download');
    await run('page:extract');
    await tab.waitForTimeout(200);
    await button('Zoom In').click();
    expect(await tab.evaluate(() => window.saved)).toEqual([]);
    await tab.evaluate(() => {
      window.finishSaves!();
      delete window.held;
    });
    await tab.waitForFunction(() => window.saved.length === 2);
    const purposes = (await saved()).map((line) => line.split(' | ')[1]);
    expect(purposes.sort()).toEqual(['document:download', 'page:extract']);
  });

  it('reports a save that fails once, from a menu too, and keeps the changes unsaved', async () => {
    await tab.evaluate(async () => {
      const { viewer } = window.element;
      await viewer.get('pageEdit').rotateBy([viewer.documents.getPage(0).ref], 90);
      viewer.commands.onExecutionFailed(({ error }: any) => {
        window.saved.push(error.message);
      });
      (window.element as any).saveFile = () => Promise.reject(new Error('offline'));
    });
    await run('panel:thumbnails');
    await tab.getByRole('listbox').getByRole('option').first().click({ button: 'right' });
    await tab.getByRole('menuitem', { name: 'Extract Pages' }).click();
    expect(await saved()).toEqual(['offline']);
    await tab.keyboard.press('ControlOrMeta+s');
    expect(await saved()).toEqual(['offline']);
    await frames(tab);
    expect(unhandled).toEqual([]);
    expect(await tab.evaluate(() => window.element.viewer.documents.get().hasUnsavedChanges)).toBe(
      true,
    );
    await tab.evaluate(() => void ((window.element as any).saveFile = window.saveAs('app')));
  });

  it('prints with the app’s printer, from the print dialog', async () => {
    await run('document:print');
    const print = tab.getByRole('dialog').getByRole('button', { name: 'Print', exact: true });
    await print.click();
    await tab.waitForFunction(() => window.printed.length > 0);
    expect(await tab.evaluate(() => window.printed.splice(0))).toEqual(['app Contract']);
  });

  it('ends a print with the printer it started with, and starts the next with the new one', async () => {
    const jobs = await tab.evaluate(async () => {
      const { documents } = window.element.viewer;
      (window.element as any).printer = window.printAs('first');
      const preparing = documents.preparePrint();
      (window.element as any).printer = window.printAs('second');
      const prepared = await preparing;
      await prepared.print();
      prepared.destroy();
      await documents.print();
      return window.printed.splice(0);
    });
    expect(jobs).toEqual(['first Contract', 'second Contract']);
  });

  it('changes in place, and new ones at each render are no change to the viewer', async () => {
    const changes = await tab.evaluate(async () => {
      const kernel = window.element.viewer[Symbol.for('@embedpdf/viewer/kernel')];
      let changed = 0;
      const stop = kernel.onSettingsChanged(() => (changed += 1));
      for (let render = 1; render <= 100; render += 1) {
        (window.element as any).saveFile = window.saveAs(`render ${render}`);
        (window.element as any).printer = window.printAs(`render ${render}`);
      }
      await new Promise((done) => setTimeout(done, 100));
      stop();
      return changed;
    });
    expect(changes).toBe(0);
    await run('document:download');
    expect((await saved())[0]).toMatch(/^render 100 \| document:download/);
    await tab.evaluate(() => window.element.viewer.documents.print());
    expect(await tab.evaluate(() => window.printed.splice(0))).toEqual(['render 100 Contract']);
    expect(past).toEqual([]);

    // Without one, a save is the browser's own download.
    await tab.evaluate(() => void ((window.element as any).saveFile = null));
    const download = tab.waitForEvent('download');
    await run('document:download');
    expect((await download).suggestedFilename()).toBe('Contract.pdf');
    expect(await tab.evaluate(() => window.saved)).toEqual([]);
  });
});
