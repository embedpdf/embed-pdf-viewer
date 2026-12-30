/**
 * The document's signature fields in the signatures panel, pressed in a real browser: a press
 * goes to the field, on a page far from the one shown too. A signed one's details open beside
 * it, and an unsigned one is where the next mark goes. On a phone the panel is over the pages,
 * so it closes for a signed one; the mark for an unsigned one is picked in it. A signature that
 * shows nowhere opens its details where the reader is, and a press on the page itself moves
 * nothing.
 *
 * Runs against the built snippet (`pnpm build` first).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import type { Browser, Locator, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bytesSource, pdfOf } from './helpers/pdf-of';
import {
  dist,
  frames,
  launchChromium,
  serveViewer,
  waitForDocument,
  type ViewerHost,
} from './helpers/viewer-host';

/** Six pages. The fifth has the fields `approval` and `countersign`, and `unseen` with no size. */
const FIELDS_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [3 0 R 4 0 R 5 0 R] >> >>',
  '<< /Type /Pages /Kids [6 0 R 7 0 R 8 0 R 9 0 R 10 0 R 11 0 R] /Count 6 >>',
  '<< /Type /Annot /Subtype /Widget /FT /Sig /T (approval) /Rect [80 500 300 570] /P 10 0 R /F 4 >>',
  '<< /Type /Annot /Subtype /Widget /FT /Sig /T (countersign) /Rect [80 60 300 130] /P 10 0 R /F 4 >>',
  '<< /Type /Annot /Subtype /Widget /FT /Sig /T (unseen) /Rect [0 0 0 0] /P 10 0 R /F 132 >>',
  ...Array(4).fill('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'),
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [3 0 R 4 0 R 5 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
]);
/** A one-page PDF: the mark a signature is drawn with. */
const MARK = readFileSync(
  resolve(dist, '../../../engine/main/test/fixtures/signature_artwork.pdf'),
);

const VIEWER = { width: 1280, height: 760 };
const PHONE = { width: 390, height: 780 };
/** The viewer's toolbar, above the pages. */
const TOOLBAR_PX = 48;
const page = `<!doctype html><html><head><meta charset="utf-8">
<title>the signatures panel</title>
<style>
  body { margin: 0; }
  #viewer { width: 100vw; height: 100vh; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF, { createTestCertificateAuthority } from '/embedpdf.js';
  const authority = await createTestCertificateAuthority();
  const signer = await authority.issueSigner({ commonName: 'Test signer' });
  window.mark = { source: ${bytesSource(MARK)} };
  window.element = EmbedPDF.init({
    target: '#viewer',
    src: ${bytesSource(FIELDS_PDF)},
    theme: 'light',
    plugins: {
      signature: { signingKey: signer, trust: { anchors: async () => [authority.certificate] } },
    },
  });
</script>
</body></html>`;

declare global {
  interface Window {
    // The same shape the other viewer tests give it.
    element: HTMLElement & Record<string, unknown> & { viewer: any; config: any };
    mark: { source: Uint8Array };
  }
}

/** For the checks that wait on something: a busy machine is slow to get there. */
const PATIENT = { timeout: 15_000 };

/** A field's row in the panel: its name, then what it says about it. */
const row = (tab: Page, name: string) =>
  tab.locator('li > button', { has: tab.getByText(name, { exact: true }) });
/** A field's button on the page; only a page that is shown has one. */
const fieldOnPage = (tab: Page, name: string) => tab.locator(`button[aria-label="${name}"]`);
/** A signature's details: the card that names the signer. */
const details = (tab: Page) =>
  tab.locator('[data-placement], .absolute', { has: tab.locator('[data-signature-name]') }).last();

/** Where the pages stand: the camera, once two reads in a row find it in the same place. */
const restingView = async (tab: Page): Promise<string> => {
  const camera = () =>
    tab.evaluate(() => JSON.stringify(window.element.viewer.get('stage').getCamera()));
  let at = await camera();
  for (;;) {
    await tab.waitForTimeout(100);
    const now = await camera();
    if (now === at) return at;
    at = now;
  }
};

/** Whether all of an element is in the pages' part of the window, left of the panel. */
const showsWhole = async (tab: Page, element: Locator): Promise<boolean> => {
  const box = await element.boundingBox();
  const panel = await row(tab, 'approval').boundingBox();
  if (!box || !panel) return false;
  return (
    box.x >= 0 &&
    box.x + box.width <= panel.x &&
    box.y >= TOOLBAR_PX &&
    box.y + box.height <= VIEWER.height
  );
};

describe.skipIf(!existsSync(join(dist, 'embedpdf.js')))('a press in the signatures panel', () => {
  let host: ViewerHost;
  let browser: Browser;

  beforeAll(async () => {
    host = await serveViewer({ '/fields.html': page });
    browser = await launchChromium();
  });
  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  /** The document on its first page, `signed` signed, with the panel open. */
  const open = async (signed: string, viewport = VIEWER): Promise<Page> => {
    const tab = await browser.newPage({ viewport });
    await tab.goto(`${host.origin}/fields.html`);
    await waitForDocument(tab);
    await tab.evaluate(async (name) => {
      const { viewer } = window.element;
      const signature = viewer.get('signature');
      const mark = name === 'unseen' ? {} : { mark: window.mark };
      await signature.sign({ field: { kind: 'fqn', name }, ...mark });
      await signature.validate();
      viewer.get('shell').open('signatures');
    }, signed);
    await row(tab, 'approval').waitFor();
    await frames(tab);
    // The fields are four pages down.
    expect(await fieldOnPage(tab, 'approval').count()).toBe(0);
    return tab;
  };

  it('goes to a signed field and opens its details beside it', async () => {
    const tab = await open('approval');
    await row(tab, 'approval').click();
    await expect.poll(() => showsWhole(tab, fieldOnPage(tab, 'approval')), PATIENT).toBe(true);
    await restingView(tab);
    expect(await details(tab).textContent()).toContain('Test signer');
    expect(await showsWhole(tab, details(tab))).toBe(true);
    await tab.close();
  });

  it('goes to an unsigned field, where the next mark goes', async () => {
    const tab = await open('approval');
    await row(tab, 'countersign').click();
    await expect.poll(() => showsWhole(tab, fieldOnPage(tab, 'countersign')), PATIENT).toBe(true);
    expect(
      await tab.evaluate(() => {
        const signature = window.element.viewer.get('signature');
        return signature.getSignature(signature.getTarget())?.fieldName;
      }),
    ).toBe('countersign');
    await tab.close();
  });

  it('goes back to a field the reader scrolled away from', async () => {
    const tab = await open('approval');
    for (let press = 0; press < 2; press++) {
      await row(tab, 'approval').click();
      await expect.poll(() => showsWhole(tab, fieldOnPage(tab, 'approval')), PATIENT).toBe(true);
      await tab.evaluate(() =>
        window.element.viewer.get('stage').goToFirstPage({ behavior: 'instant' }),
      );
      await expect.poll(() => fieldOnPage(tab, 'approval').count(), PATIENT).toBe(0);
    }
    await tab.close();
  });

  it('stays where it is for a signature that shows nowhere, and opens its details', async () => {
    const tab = await open('unseen');
    const before = await restingView(tab);
    await row(tab, 'unseen').click();
    await details(tab).waitFor(PATIENT);
    expect(await showsWhole(tab, details(tab))).toBe(true);
    expect(await restingView(tab)).toBe(before);
    await tab.close();
  });

  it('on a phone, closes the panel for a signed field and keeps it for an unsigned one', async () => {
    const tab = await open('approval', PHONE);
    // The panel is over the pages, and the mark for an unsigned field is picked in it.
    await row(tab, 'countersign').click();
    await expect.poll(() => fieldOnPage(tab, 'countersign').count(), PATIENT).toBe(1);
    expect(await row(tab, 'countersign').isVisible()).toBe(true);

    await row(tab, 'approval').click();
    await row(tab, 'approval').waitFor({ state: 'detached', ...PATIENT });
    await details(tab).waitFor(PATIENT);
    await restingView(tab);
    const box = (await details(tab).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(TOOLBAR_PX);
    expect(box.y + box.height).toBeLessThanOrEqual(PHONE.height);
    await tab.close();
  });

  it('moves nothing when the signature itself is pressed on the page', async () => {
    const tab = await open('approval');
    await row(tab, 'approval').click();
    await expect.poll(() => showsWhole(tab, fieldOnPage(tab, 'approval')), PATIENT).toBe(true);
    await restingView(tab);
    // Away from where a press in the panel puts it.
    await tab.evaluate(() => {
      const { viewer } = window.element;
      viewer.get('shell').close('signature-inspector');
      viewer.get('stage').panBy(0, 120);
    });
    const before = await restingView(tab);
    await fieldOnPage(tab, 'approval').click();
    await details(tab).waitFor(PATIENT);
    expect(await restingView(tab)).toBe(before);
    await tab.close();
  });
});
