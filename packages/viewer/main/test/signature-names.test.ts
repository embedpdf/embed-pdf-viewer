/**
 * Who signed, in the viewer's signature inspector: the first row names the certificate that
 * signed, as "Signed by" when the signature is valid and as "Certificate holder" in every other
 * case, such as a signer the app does not trust or a file changed after signing; the name the
 * file states shows under it when it differs; and a document timestamp is named by its
 * authority, once, by the same rule. Each label is in the language the viewer speaks.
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

/** A one-page PDF with an empty signature field, `sig`. */
const SIGNATURE_FIELD = readFileSync(
  resolve(dist, '../../../engine/main/test/fixtures/unsigned_sigfield.pdf'),
).toString('base64');
/** A one-page PDF: the mark a signature is drawn with. */
const MARK = readFileSync(
  resolve(dist, '../../../engine/main/test/fixtures/signature_artwork.pdf'),
).toString('base64');

/**
 * The viewer over the signature fixture, signing with a key a throwaway certificate authority
 * issued to "Test signer". The app trusts that authority unless `?trust=none`, which leaves
 * `trust` out; `?documentTimestamp` adds a document timestamp after the signature, and
 * `?locale=` is the viewer's language. The app trusts the timestamp authority until the page
 * sets `window.distrustTimestamps`.
 */
const page = `<!doctype html><html><head><meta charset="utf-8">
<title>who signed</title>
<style>
  body { margin: 0; }
  #viewer { position: absolute; left: 0; top: 0; width: 1280px; height: 760px; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF, {
    createTestCertificateAuthority,
    createTestTimestampAuthority,
  } from '/embedpdf.js';
  const bytes = (base64) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const query = new URLSearchParams(location.search);
  const authority = await createTestCertificateAuthority();
  const signer = await authority.issueSigner({ commonName: 'Test signer' });
  const timestampAuthority = await createTestTimestampAuthority({
    commonName: 'Test Timestamp Authority',
  });
  const trusting = {
    timestampAuthority,
    revocation: authority.revocation,
    documentTimestamp: query.has('documentTimestamp'),
    trust: {
      anchors: async () => [authority.certificate],
      timestampAnchors: async () =>
        window.distrustTimestamps ? [] : [timestampAuthority.certificate],
    },
  };
  window.mark = { source: bytes('${MARK}') };
  window.element = EmbedPDF.init({
    target: '#viewer',
    src: bytes('${SIGNATURE_FIELD}'),
    theme: 'light',
    ...(query.get('locale') ? { locale: query.get('locale') } : {}),
    plugins: {
      signature: {
        signingKey: signer,
        ...(query.get('trust') === 'none' ? {} : trusting),
      },
    },
  });
</script>
</body></html>`;

declare global {
  interface Window {
    // The same shape the other viewer tests give it.
    element: HTMLElement & Record<string, unknown> & { viewer: any; config: any };
    mark: { source: Uint8Array };
    distrustTimestamps?: boolean;
  }
}

const FIELD = { kind: 'fqn', name: 'sig' } as const;

/** Sign the field, with `name` as the name the file states (the certificate's own without one). */
const sign = (tab: Page, name?: string): Promise<void> =>
  tab.evaluate(
    async ({ field, name }) => {
      const signature = window.element.viewer.get('signature');
      await signature.sign({ field, mark: window.mark, ...(name ? { signer: { name } } : {}) });
      await signature.validate();
    },
    { field: FIELD, name },
  );

/** Wait for the document timestamp the viewer adds after the signature, then check both again. */
const stamped = async (tab: Page): Promise<void> => {
  // The viewer hears of the timestamp's field as every session does, from the document's events.
  await tab.waitForFunction(
    () => window.element.viewer.get('signature').listSignatures().length === 2,
    null,
    { timeout: 20_000 },
  );
  await tab.evaluate(() => window.element.viewer.get('signature').validate());
};

/**
 * Open the signed file beside itself with one signed byte changed, in the name the file states,
 * and check its signatures.
 */
const openChanged = async (tab: Page): Promise<void> => {
  await tab.evaluate(async () => {
    const { documents } = window.element.viewer;
    const bytes: Uint8Array = await documents.download();
    const at = new TextDecoder('latin1').decode(bytes).indexOf('Ada Lovelace');
    if (at < 0) throw new Error('the signed file does not state the name as text');
    bytes[at] = 'B'.charCodeAt(0);
    await documents.open({ kind: 'bytes', id: 'changed', bytes }, { name: 'Changed' });
  });
  await waitForDocument(tab);
  await frames(tab);
  await tab.evaluate(() => window.element.viewer.get('signature').validate());
};

/** The verdict of the signature at `index`, from the last check. */
const verdictAt = (tab: Page, index: number) =>
  tab.evaluate((at) => {
    const signature = window.element.viewer.get('signature');
    return signature.getVerdict(signature.listSignatures()[at].field);
  }, index);

/** Open the inspector on the signature at `index`, once it shows a name row of `kind`. */
const inspect = async (tab: Page, index: number, kind: string): Promise<void> => {
  await tab.evaluate((at) => {
    const signature = window.element.viewer.get('signature');
    signature.requestInspection(signature.listSignatures()[at].field);
  }, index);
  await tab.waitForFunction(
    (wanted) => !!window.element.shadowRoot!.querySelector(`[data-signature-name="${wanted}"]`),
    kind,
    { timeout: 20_000 },
  );
};

/** The inspector's name rows, each as its kind, its label and its name. */
const nameRows = (tab: Page): Promise<string[][]> =>
  tab.evaluate(() =>
    [...window.element.shadowRoot!.querySelectorAll('[data-signature-name]')].map((row) => [
      row.getAttribute('data-signature-name')!,
      ...[...row.children].map((cell) => cell.textContent ?? ''),
    ]),
  );

describe.skipIf(!existsSync(join(dist, 'embedpdf.js')))('who signed, in the viewer', () => {
  let host: ViewerHost;
  let browser: Browser;

  beforeAll(async () => {
    host = await serveViewer({ '/who-signed.html': page });
    browser = await launchChromium();
  });

  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  const open = async (query = ''): Promise<Page> => {
    const tab = await browser.newPage({ viewport: { width: 1280, height: 760 } });
    await tab.goto(`${host.origin}/who-signed.html${query}`);
    await waitForDocument(tab);
    await frames(tab);
    return tab;
  };

  it('the signer of a valid signature is who signed, with the name the file states under it', async () => {
    const tab = await open();
    await sign(tab, 'Ada Lovelace');
    const verdict = await tab.evaluate(
      (field) => window.element.viewer.get('signature').getVerdict(field),
      FIELD,
    );
    expect(verdict).toMatchObject({ summary: 'valid', signerName: 'Test signer' });
    expect(verdict.signature.signer.name).toBe('Ada Lovelace');

    await inspect(tab, 0, 'signed-by');
    expect(await nameRows(tab)).toEqual([
      ['signed-by', 'Signed by', 'Test signer'],
      ['stated-in-pdf', 'Name stated in PDF', 'Ada Lovelace'],
    ]);
    await tab.close();
  });

  it('a name the file states that is the certificate’s own shows once', async () => {
    const tab = await open();
    await sign(tab);
    await inspect(tab, 0, 'signed-by');
    expect(await nameRows(tab)).toEqual([['signed-by', 'Signed by', 'Test signer']]);
    await tab.close();
  });

  it('without trust the name is the certificate holder’s, in the viewer’s language', async () => {
    const english = await open('?trust=none');
    await sign(english, 'Ada Lovelace');
    await inspect(english, 0, 'certificate-holder');
    expect(await nameRows(english)).toEqual([
      ['certificate-holder', 'Certificate holder', 'Test signer'],
      ['stated-in-pdf', 'Name stated in PDF', 'Ada Lovelace'],
    ]);
    await english.close();

    const dutch = await open('?trust=none&locale=nl');
    await sign(dutch, 'Ada Lovelace');
    await inspect(dutch, 0, 'certificate-holder');
    expect(await nameRows(dutch)).toEqual([
      ['certificate-holder', 'Certificaathouder', 'Test signer'],
      ['stated-in-pdf', 'Naam vermeld in de PDF', 'Ada Lovelace'],
    ]);
    await dutch.close();
  });

  it('a file changed after signing names only the certificate holder, trusted as it is', async () => {
    const tab = await open();
    await sign(tab, 'Ada Lovelace');
    await openChanged(tab);
    expect(await verdictAt(tab, 0)).toMatchObject({
      integrity: 'invalid',
      trust: 'trusted',
      summary: 'invalid',
      signerName: 'Test signer',
    });

    await inspect(tab, 0, 'certificate-holder');
    expect(await nameRows(tab)).toEqual([
      ['certificate-holder', 'Certificate holder', 'Test signer'],
      ['stated-in-pdf', 'Name stated in PDF', 'Bda Lovelace'],
    ]);
    await tab.close();
  });

  it('a valid document timestamp is named by its authority, once', async () => {
    const tab = await open('?documentTimestamp');
    await sign(tab, 'Ada Lovelace');
    await stamped(tab);
    expect(await verdictAt(tab, 1)).toMatchObject({
      summary: 'valid',
      signerName: 'Test Timestamp Authority',
    });

    await inspect(tab, 1, 'timestamp-authority');
    expect(await nameRows(tab)).toEqual([
      ['timestamp-authority', 'Timestamp authority', 'Test Timestamp Authority'],
    ]);
    const text = await tab.evaluate(() => window.element.shadowRoot!.textContent ?? '');
    expect(text.split('Test Timestamp Authority')).toHaveLength(2);
    await tab.close();
  });

  it('a document timestamp whose authority is not trusted names only the certificate holder', async () => {
    const tab = await open('?documentTimestamp');
    await sign(tab, 'Ada Lovelace');
    await stamped(tab);
    // The same timestamp, read by an app that does not trust its authority.
    await tab.evaluate(async () => {
      window.distrustTimestamps = true;
      await window.element.viewer.get('signature').validate();
    });
    expect(await verdictAt(tab, 1)).toMatchObject({
      summary: 'valid-untrusted',
      signerName: 'Test Timestamp Authority',
    });

    await inspect(tab, 1, 'certificate-holder');
    expect(await nameRows(tab)).toEqual([
      ['certificate-holder', 'Certificate holder', 'Test Timestamp Authority'],
    ]);
    await tab.close();
  });

  it('a document timestamp that fails its check names only the certificate holder', async () => {
    const tab = await open('?documentTimestamp');
    await sign(tab, 'Ada Lovelace');
    await stamped(tab);
    // The timestamp seals the whole file, the changed byte among it.
    await openChanged(tab);
    expect(await verdictAt(tab, 1)).toMatchObject({
      integrity: 'invalid',
      trust: 'trusted',
      summary: 'invalid',
      signerName: 'Test Timestamp Authority',
    });

    await inspect(tab, 1, 'certificate-holder');
    expect(await nameRows(tab)).toEqual([
      ['certificate-holder', 'Certificate holder', 'Test Timestamp Authority'],
    ]);
    await tab.close();
  });
});
