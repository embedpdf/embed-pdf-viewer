/**
 * The `pickFile` config: an app gives the viewer its files its own way. Every place the viewer asks
 * for one reaches it, with what the file is for, which files make sense, the document it goes into
 * and the tool that asks, and no browser dialog opens past it. A file that comes too late is for
 * nothing, and one that fails says so where the user is. It changes in place, and `null` gives the
 * browser's file dialog back, which is what a viewer without one opens.
 *
 * Runs against the built snippet (`pnpm build` first).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { bytesSource, pdfOf } from './helpers/pdf-of';
import {
  dist,
  frames,
  launchChromium,
  serveViewer,
  waitForDocument,
  type ViewerHost,
} from './helpers/viewer-host';

const ONE_PAGE = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
]);

const page = `<!doctype html><html><head><meta charset="utf-8">
<title>pick file</title>
<style>
  body { margin: 0; }
  #viewer { position: absolute; left: 0; top: 0; width: 1280px; height: 760px; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF from '/embedpdf.js';
  const pdf = ${bytesSource(ONE_PAGE)};
  const canvas = Object.assign(document.createElement('canvas'), { width: 40, height: 20 });
  canvas.getContext('2d').fillRect(0, 0, 40, 20);
  const png = await new Promise((done) => canvas.toBlob(done, 'image/png'));
  const pdfFile = (name) => new File([pdf], name, { type: 'application/pdf' });
  window.files = {
    document: pdfFile('Second.pdf'),
    pages: pdfFile('More.pdf'),
    attachment: new File(['a,b'], 'costs.csv', { type: 'text/csv' }),
    stamp: new File([png], 'approved.png', { type: 'image/png' }),
    'stamp-library': pdfFile('Office.pdf'),
    signature: new File([png], 'ada.png', { type: 'image/png' }),
  };
  window.asked = [];
  window.pickAs = (label) => ({ kind, accept, documentId, tool }) => {
    const spot = tool && [tool.id, tool.page.objectNumber, Math.round(tool.point.x), Math.round(tool.point.y)];
    window.asked.push([label, kind, accept, documentId, spot].map((part) => String(part)).join(' | '));
    return window.late ?? window.files[kind];
  };
  window.element = EmbedPDF.init({
    target: '#viewer',
    documents: [
      { src: pdf, id: 'a', name: 'Contract' },
      { src: pdf, id: 'b', name: 'Appendix' },
    ],
    theme: 'light',
    plugins: { stamp: { standard: false } },
    ...(location.search === '?browser' ? {} : { pickFile: window.pickAs('app') }),
  });
</script>
</body></html>`;

declare global {
  interface Window {
    // The same shape the other viewer tests give it.
    element: HTMLElement & Record<string, unknown> & { viewer: any; config: any };
    /** What the app's `pickFile` answers, by kind. */
    files: Record<string, File>;
    /** While set, the app's `pickFile` answers this instead: a promise the test settles. */
    late?: Promise<File | null>;
    /** What `pickFile` got: `<label> | <kind> | <accept> | <document id> | <tool,page,x,y>`. */
    asked: string[];
    pickAs(label: string): (request: any) => unknown;
  }
}

/** Wait until `count` documents are open and ready. */
const waitForDocuments = (tab: Page, count: number) =>
  tab.waitForFunction((expected) => {
    const documents = window.element.viewer.documents.list();
    return (
      documents.length === expected && documents.every(({ status }: any) => status === 'ready')
    );
  }, count);

const PDF = '.pdf,application/pdf';
const PICTURE = 'image/png,image/jpeg,application/pdf';

describe.skipIf(!existsSync(join(dist, 'embedpdf.js')))('pickFile', () => {
  let host: ViewerHost;
  let browser: Browser;
  let tab: Page;
  /** The `accept` of each file dialog of the browser's own that opened. */
  let dialogs: (string | null)[];
  /** What the page heard as an error nobody handled. */
  let unhandled: string[];

  beforeAll(async () => {
    host = await serveViewer({ '/pick-file.html': page });
    browser = await launchChromium();
  });

  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  const open = async (query = '') => {
    await tab?.close();
    tab = await browser.newPage({ viewport: { width: 1280, height: 760 } });
    dialogs = [];
    unhandled = [];
    tab.on('filechooser', async (chooser) => {
      dialogs.push(await chooser.element().getAttribute('accept'));
    });
    tab.on('pageerror', (error) => unhandled.push(error.message));
    await tab.goto(`${host.origin}/pick-file.html${query}`);
    await waitForDocument(tab);
    await waitForDocuments(tab, 2);
    await tab.evaluate(() => window.element.viewer.documents.setActive('a'));
    await frames(tab);
  };

  /** Run one of the viewer's commands, as its button does. */
  const run = (command: string) =>
    tab.evaluate((id) => {
      window.element.viewer.commands.execute(id).catch(() => {});
    }, command);
  const button = (name: string) => tab.getByRole('button', { name, exact: true });
  /** What the app was asked since the last time. */
  const asked = async () => {
    await tab.waitForFunction(() => window.asked.length > 0);
    return tab.evaluate(() => window.asked.splice(0));
  };
  /** The subtypes of the document's annotations. */
  const annotations = (id = 'a') =>
    tab.evaluate(
      (documentId) =>
        window.element.viewer
          .forDocument(documentId)
          .get('annotation')
          .list()
          .map(({ subtype }: any) => subtype),
      id,
    );
  /** Click the page in view with a tool, `y` pixels down the window: a spot of its own for each. */
  const clickPageWith = async (tool: string, y = 200) => {
    await tab.evaluate((id) => {
      window.element.viewer.get('interaction').activateTool(id);
    }, tool);
    await frames(tab);
    await tab.mouse.click(640, y);
  };
  const openMaker = async () => {
    await tab.evaluate(() =>
      window.element.viewer.get('shell').open('signature-maker', { exclusive: 'modal' }),
    );
    const dialog = tab.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Upload', exact: true }).first().click();
    return dialog;
  };
  const uploadHint = 'Choose a PNG, JPEG, or one-page PDF';
  const giveLate = () =>
    tab.evaluate(() => {
      window.late = new Promise((resolve) => {
        (window as any).arrive = (kind: string | null) => {
          delete window.late;
          resolve(kind === null ? null : window.files[kind]!);
        };
      });
    });
  const arrive = (kind: string | null) =>
    tab.evaluate((given) => (window as any).arrive(given), kind);

  describe('of the app', () => {
    beforeEach(async () => open());

    it('gives a document to open, which goes into none', async () => {
      await tab.locator('embedpdf-viewer').click({ position: { x: 640, y: 400 } });
      await tab.keyboard.press('ControlOrMeta+o');
      expect(await asked()).toEqual([`app | document | ${PDF} | null | null`]);
      await waitForDocuments(tab, 3);
      expect(
        await tab.evaluate(() =>
          window.element.viewer.documents.list().map(({ name }: any) => name),
        ),
      ).toEqual(['Contract', 'Appendix', 'Second']);
      expect(dialogs).toEqual([]);
    });

    it('gives pages and an attachment to the document that shows', async () => {
      await run('page:insert-file');
      expect(await asked()).toEqual([`app | pages | ${PDF} | a | null`]);
      await tab.waitForFunction(() => window.element.viewer.documents.get('a').pageCount === 2);

      await tab.evaluate(() => window.element.viewer.documents.setActive('b'));
      await frames(tab);
      await run('attachment:add');
      expect(await asked()).toEqual(['app | attachment | null | b | null']);
      await tab.waitForFunction(
        () => window.element.viewer.forDocument('b').get('attachment').list().length === 1,
      );
      expect(dialogs).toEqual([]);
    });

    it('gives the stamp, image and attachment tools their file, with the tool and the spot', async () => {
      const kinds: [string, string][] = [
        ['stamp', `stamp | ${PICTURE}`],
        ['image', 'stamp | image/png,image/jpeg'],
        ['attachment', 'attachment | null'],
      ];
      const placed: string[] = [];
      for (const [tool, expected] of kinds) {
        await clickPageWith(tool, 200 + placed.length * 150);
        const [request] = await asked();
        expect(request).toMatch(
          new RegExp(
            `^app \\| ${expected.replace(/[|/.]/g, '\\$&')} \\| a \\| ${tool},3,\\d+,\\d+$`,
          ),
        );
        placed.push(tool === 'attachment' ? 'file-attachment' : 'stamp');
        await tab.waitForFunction(
          (count) =>
            window.element.viewer.forDocument('a').get('annotation').list().length === count,
          placed.length,
        );
        expect(await annotations()).toEqual(placed);
      }
      expect(await annotations('b')).toEqual([]);
      expect(dialogs).toEqual([]);
    });

    it('gives the Stamps panel a library, which goes into no document', async () => {
      await run('panel:stamps');
      await button('Import PDF…').click();
      expect(await asked()).toEqual([`app | stamp-library | ${PDF} | null | null`]);
      await tab.waitForFunction(() =>
        window.element.viewer
          .get('stamp')
          .listLibraries()
          .some(({ name }: any) => name === 'Office'),
      );
      expect(dialogs).toEqual([]);
    });

    it('gives the signature maker a picture, also from the keyboard', async () => {
      const dialog = await openMaker();
      const upload = dialog.getByRole('button', { name: uploadHint, exact: true }).first();
      await upload.focus();
      await tab.keyboard.press('Enter');
      expect(await asked()).toEqual([`app | signature | ${PICTURE} | null | null`]);
      await dialog.getByRole('button', { name: 'ada.png', exact: true }).waitFor();
      await dialog.locator('input').first().fill('Ada');
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await tab.waitForFunction(
        () => window.element.viewer.get('stamp').listLibraries({ kind: 'signatures' }).length === 1,
      );
      expect(dialogs).toEqual([]);
    });

    it('is for nothing when it comes after the user moved on', async () => {
      await giveLate();
      await clickPageWith('stamp');
      await asked();
      await tab.evaluate(() => window.element.viewer.get('interaction').activateTool('pointer'));
      await arrive('stamp');
      await frames(tab);
      expect(await annotations()).toEqual([]);

      const dialog = await openMaker();
      await giveLate();
      await dialog.getByRole('button', { name: uploadHint, exact: true }).first().click();
      await asked();
      await dialog.getByRole('button', { name: 'Draw', exact: true }).first().click();
      await arrive('signature');
      await frames(tab);
      await dialog.locator('input').first().fill('Ada');
      expect(await dialog.getByRole('button', { name: 'Save', exact: true }).isDisabled()).toBe(
        true,
      );
      expect(unhandled).toEqual([]);
    });

    it('goes to the document that was clicked, also when another one shows by then', async () => {
      for (const [tool, subtype] of [
        ['stamp', 'stamp'],
        ['attachment', 'file-attachment'],
      ] as const) {
        await open();
        await giveLate();
        await clickPageWith(tool);
        await asked();
        await tab.evaluate(() => window.element.viewer.documents.setActive('b'));
        await frames(tab);
        await arrive(tool);
        await tab.waitForFunction(
          () => window.element.viewer.forDocument('a').get('annotation').list().length === 1,
        );
        expect(await annotations('a')).toEqual([subtype]);
        expect(await annotations('b')).toEqual([]);
        expect(unhandled).toEqual([]);
      }
    });

    it('is for nothing when its document was closed', async () => {
      await giveLate();
      await clickPageWith('stamp');
      await asked();
      await tab.evaluate(() => window.element.viewer.documents.close('a'));
      await waitForDocuments(tab, 1);
      await arrive('stamp');
      await frames(tab);
      expect(await annotations('b')).toEqual([]);
      expect(unhandled).toEqual([]);
    });

    it('keeps the newest picture in the signature maker, and none after Clear', async () => {
      const dialog = await openMaker();
      const mark = (name: string) => dialog.getByRole('button', { name, exact: true }).first();
      await giveLate();
      await mark(uploadHint).click();
      await asked();
      const older = await tab.evaluateHandle(() => {
        const { arrive } = window as any;
        delete window.late;
        return arrive;
      });

      // The user picks none the second time, and one the third.
      await tab.evaluate(() => (window.late = Promise.resolve(null)));
      await mark(uploadHint).click();
      await asked();
      await tab.evaluate(() => delete window.late);
      await mark(uploadHint).click();
      await mark('ada.png').waitFor();
      await older.evaluate((give) => give('stamp'));
      await frames(tab);
      expect(await mark('ada.png').count()).toBe(1);

      await dialog.locator('input').first().fill('Ada');
      await giveLate();
      await mark('ada.png').click();
      await mark('Clear').click();
      await arrive('stamp');
      await frames(tab);
      expect(await mark(uploadHint).count()).toBe(1);
      expect(await mark('Save').isDisabled()).toBe(true);
      expect(unhandled).toEqual([]);
    });

    it('takes a picture the user picked before they picked none', async () => {
      const dialog = await openMaker();
      const mark = (name: string) => dialog.getByRole('button', { name, exact: true }).first();
      await giveLate();
      await mark(uploadHint).click();
      const older = await tab.evaluateHandle(() => (window as any).arrive);
      await tab.evaluate(() => (window.late = Promise.resolve(null)));
      await mark(uploadHint).click();
      await frames(tab);
      await older.evaluate((give) => give('signature'));
      await mark('ada.png').waitFor();
    });

    it('turns picking off with a function that answers null', async () => {
      await tab.evaluate(() => {
        (window.element as any).pickFile = (request: any) => {
          window.pickAs('off')(request);
          return null;
        };
      });
      await clickPageWith('stamp');
      await run('document:open');
      await run('attachment:add');
      await tab.waitForFunction(() => window.asked.length === 3);
      await frames(tab);
      expect(await annotations()).toEqual([]);
      expect(await tab.evaluate(() => window.element.viewer.documents.getCount())).toBe(2);
      expect(dialogs).toEqual([]);
      expect(unhandled).toEqual([]);
    });

    it('says when picking failed: the panel in its own words, a command to whoever listens', async () => {
      await tab.evaluate(() => {
        window.element.viewer.commands.onExecutionFailed(({ error }: any) => {
          window.asked.push(error.message);
        });
        (window.element as any).pickFile = () => Promise.reject(new Error('the drive is offline'));
      });
      await run('attachment:add');
      expect(await asked()).toEqual(['the drive is offline']);
      await run('panel:stamps');
      await button('Import PDF…').click();
      await tab.getByText('That PDF could not be imported as a stamp library.').waitFor();

      // Closing an app's dialog says so with an `AbortError`: nothing failed.
      await tab.evaluate(() => {
        (window.element as any).pickFile = () =>
          Promise.reject(new DOMException('Closed.', 'AbortError'));
      });
      await button('Import PDF…').click();
      await frames(tab);
      expect(
        await tab.getByText('That PDF could not be imported as a stamp library.').count(),
      ).toBe(0);
      expect(unhandled).toEqual([]);
    });

    it('changes in place, and new ones at each render are no change to the viewer', async () => {
      const changes = await tab.evaluate(async () => {
        const kernel = window.element.viewer[Symbol.for('@embedpdf/viewer/kernel')];
        let changed = 0;
        const stop = kernel.onSettingsChanged(() => (changed += 1));
        for (let render = 1; render <= 100; render += 1)
          (window.element as any).pickFile = window.pickAs(`render ${render}`);
        await new Promise((done) => setTimeout(done, 100));
        stop();
        return changed;
      });
      expect(changes).toBe(0);
      await run('attachment:add');
      expect(await asked()).toEqual(['render 100 | attachment | null | a | null']);

      // Without one, the browser's own dialog asks.
      await tab.evaluate(() => void ((window.element as any).pickFile = null));
      const chooser = tab.waitForEvent('filechooser');
      await clickPageWith('image');
      expect(await (await chooser).element().getAttribute('accept')).toBe('image/png,image/jpeg');
      expect(await tab.evaluate(() => window.asked)).toEqual([]);
    });
  });

  describe('of the browser, in a viewer without one', () => {
    beforeEach(async () => open('?browser'));

    it('is the file dialog: the tools, the Stamps panel and the signature maker', async () => {
      const picked = async (ask: () => Promise<unknown>, file: string) => {
        const [chooser] = await Promise.all([tab.waitForEvent('filechooser'), ask()]);
        expect(chooser.isMultiple()).toBe(false);
        const { name, mimeType, body } = await tab.evaluate(async (kind) => {
          const given = window.files[kind]!;
          const bytes = Array.from(new Uint8Array(await given.arrayBuffer()));
          return { name: given.name, mimeType: given.type, body: bytes };
        }, file);
        await chooser.setFiles({ name, mimeType, buffer: Buffer.from(body) });
      };

      await picked(() => clickPageWith('stamp'), 'stamp');
      await tab.waitForFunction(
        () => window.element.viewer.forDocument('a').get('annotation').list().length === 1,
      );
      await picked(() => clickPageWith('attachment', 400), 'attachment');
      await tab.waitForFunction(
        () => window.element.viewer.forDocument('a').get('annotation').list().length === 2,
      );
      expect(await annotations()).toEqual(['stamp', 'file-attachment']);

      await run('panel:stamps');
      await picked(() => button('Import PDF…').click(), 'stamp-library');
      await tab.waitForFunction(
        () => window.element.viewer.get('stamp').listLibraries().length > 0,
      );

      const dialog = await openMaker();
      await picked(
        () => dialog.getByRole('button', { name: uploadHint, exact: true }).first().click(),
        'signature',
      );
      await dialog.getByRole('button', { name: 'ada.png', exact: true }).waitFor();
      expect(dialogs).toEqual([PICTURE, '*/*', PDF, PICTURE]);
      expect(unhandled).toEqual([]);
    });
  });
});
