/**
 * What the signature panels say about a signature while the document has unsaved edits. "Valid,
 * invalid once saved" is for a signature that holds in the file as it was opened and that an
 * unsaved edit would break. A signature that is invalid in the opened file reads invalid, in
 * red, with or without unsaved edits: a changed signed byte, a forbidden change already saved in
 * the file, a withdrawn certificate. The inspector and the signatures panel say the same.
 *
 * The inspector's first name row follows both answers too. It reads "Signed by" only while the
 * signature is valid in the opened file and in the file a save would write, and "Certificate
 * holder" in every other case, so it never says more than the headline above it.
 *
 * The line above the page says the same for the whole document, and says when something the
 * signature allows follows it. It names who certified a certified document, opens the
 * signatures panel and keeps the save warning visible while a caller checks the opened file.
 *
 * Runs against the built snippet (`pnpm build` first).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { createLocalEngine } from '@embedpdf/engine';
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
import { certificateFromDer } from '../../../core/signature/src/cms/parse';
import {
  createTestCertificateAuthority,
  sign as signOnEngine,
} from '../../../core/signature/src/index';
import { revocationAddresses } from '../../../core/signature/src/revocation/addresses';

/** A one-page PDF with an empty signature field, `sig`. */
const SIGNATURE_FIELD_BYTES = readFileSync(
  resolve(dist, '../../../engine/main/test/fixtures/unsigned_sigfield.pdf'),
);
const SIGNATURE_FIELD = SIGNATURE_FIELD_BYTES.toString('base64');
/** A one-page PDF: the mark a signature is drawn with. */
const MARK = readFileSync(
  resolve(dist, '../../../engine/main/test/fixtures/signature_artwork.pdf'),
).toString('base64');

/**
 * The viewer over the signature fixture, signing with a key a throwaway certificate authority
 * issued to "Test signer". The app trusts that authority unless `?trust=none`. With
 * `?withdrawn` or `?checkable` it opens {@link withdrawnFixture} or {@link checkableFixture}
 * instead, and trusts the authority that signed that one. The fixture opts into the status bar unless `?defaults` is set.
 */
const page = `<!doctype html><html><head><meta charset="utf-8">
<title>unsaved edits and signatures</title>
<style>
  body { margin: 0; }
  #viewer { position: absolute; left: 0; top: 0; width: 1280px; height: 760px; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF, { createTestCertificateAuthority } from '/embedpdf.js';
  const bytes = (base64) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const query = new URLSearchParams(location.search);
  const authority = await createTestCertificateAuthority();
  const signer = await authority.issueSigner({ commonName: 'Test signer' });
  const made = ['withdrawn', 'checkable'].find((name) => query.has(name));
  const trusted = made
    ? new Uint8Array(await (await fetch('/' + made + '.cer')).arrayBuffer())
    : authority.certificate;
  window.mark = { source: bytes('${MARK}') };
  window.element = EmbedPDF.init({
    target: '#viewer',
    src: made ? '/' + made + '.pdf' : bytes('${SIGNATURE_FIELD}'),
    theme: 'light',
    ...(query.has('defaults') ? {} : { features: { 'signatures.statusBar': true } }),
    ...(query.has('noPanel') ? { disable: ['panel:signatures'] } : {}),
    plugins: {
      signature: {
        signingKey: signer,
        allowCertify: query.has('certify'),
        ...(query.get('trust') === 'none' ? {} : { trust: { anchors: async () => [trusted] } }),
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
  }
}

const FIELD = { kind: 'fqn', name: 'sig' } as const;
/** The name the file states for the signer: text inside the signed bytes. */
const STATED_NAME = 'Ada Lovelace';
const HOUR = 3_600_000;

/**
 * The fixture, signed with a certificate its authority withdrew an hour ago, and holding the
 * authority's list that says so; and the authority's certificate. The viewer stores no such
 * answer by itself, so the file is made on the engine.
 */
async function withdrawnFixture(): Promise<{ pdf: Buffer; authority: Buffer }> {
  const engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
  try {
    const authority = await createTestCertificateAuthority();
    const signer = await authority.issueSigner({ commonName: 'Test signer' });
    const doc = await engine.open(
      { kind: 'bytes', id: 'withdrawn', bytes: new Uint8Array(SIGNATURE_FIELD_BYTES) },
      { scope: ['*'] },
    );
    try {
      await signOnEngine(doc, { field: FIELD, key: signer });
      authority.revoke(signer, { at: new Date(Date.now() - HOUR) });
      const url = revocationAddresses(certificateFromDer(signer.certificate)).crl[0]!;
      await doc.signatures!.addValidationInfo({
        crls: [await authority.revocation.fetch({ kind: 'crl', url })],
      });
      return {
        pdf: Buffer.from(await doc.download()),
        authority: Buffer.from(authority.certificate),
      };
    } finally {
      await doc.close();
    }
  } finally {
    await engine.destroy();
  }
}

/**
 * The fixture, signed, and then given the certificate it is checked with, twice: what an app
 * that keeps signatures checkable for years adds to a file, and nothing else.
 */
async function checkableFixture(): Promise<{ pdf: Buffer; authority: Buffer }> {
  const engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
  try {
    const authority = await createTestCertificateAuthority();
    const signer = await authority.issueSigner({ commonName: 'Test signer' });
    let bytes = new Uint8Array(SIGNATURE_FIELD_BYTES);
    for (const step of ['sign', authority.certificate, signer.certificate] as const) {
      const doc = await engine.open({ kind: 'bytes', id: 'checkable', bytes }, { scope: ['*'] });
      try {
        if (step === 'sign') await signOnEngine(doc, { field: FIELD, key: signer });
        else await doc.signatures!.addValidationInfo({ certificates: [step] });
        bytes = new Uint8Array(await doc.download());
      } finally {
        await doc.close();
      }
    }
    return { pdf: Buffer.from(bytes), authority: Buffer.from(authority.certificate) };
  } finally {
    await engine.destroy();
  }
}

const BREAK_NOTICE = 'This change will invalidate sig when the document is saved.';

/** Sign the field and check it; with `certify`, the signature certifies the document. */
const sign = (tab: Page, certify = false): Promise<void> =>
  tab.evaluate(
    async ({ field, name, certify }) => {
      const signature = window.element.viewer.get('signature');
      await signature.sign({
        field,
        mark: window.mark,
        signer: { name },
        ...(certify ? { certify: { permission: 2 } } : {}),
      });
      await signature.validate();
    },
    { field: FIELD, name: STATED_NAME, certify },
  );

/** An unsaved edit an approval signature permits: a comment. Then check again. */
const addComment = (tab: Page): Promise<void> =>
  tab.evaluate(async () => {
    const { viewer } = window.element;
    await viewer.get('annotation').create(0, {
      subtype: 'text',
      rect: { x: 40, y: 40, width: 20, height: 20 },
      contents: 'Looks good to us.',
    });
    await viewer.get('signature').validate();
  });

/** An unsaved edit an approval signature forbids: a new form field. Then check again. */
const addField = (tab: Page): Promise<void> =>
  tab.evaluate(async () => {
    const { viewer } = window.element;
    await viewer.get('form').create({
      kind: 'text',
      name: 'purchase_order',
      widgets: [
        {
          page: viewer.documents.getPage(0).ref,
          rect: { x: 40, y: 80, width: 120, height: 20 },
        },
      ],
    });
    await viewer.get('signature').validate();
  });

/** An unsaved edit that takes the forbidden field back out of the file. Then check again. */
const removeField = (tab: Page): Promise<void> =>
  tab.evaluate(async () => {
    const { viewer } = window.element;
    const form = viewer.get('form');
    const field = form.list().find((each: { name: string }) => each.name === 'purchase_order');
    await form.delete(field.ref);
    await viewer.get('signature').validate();
  });

/**
 * Open what a download of the document gives, beside it, as a file of its own: every edit so
 * far is saved in it. With `changeSignedByte`, one signed byte differs, in the name the file
 * states. Then check its signature.
 */
const reopen = async (tab: Page, changeSignedByte = false): Promise<void> => {
  await tab.evaluate(
    async ({ name, change }) => {
      const { documents } = window.element.viewer;
      const bytes: Uint8Array = await documents.download();
      if (change) {
        const at = new TextDecoder('latin1').decode(bytes).indexOf(name);
        if (at < 0) throw new Error('the signed file does not state the name as text');
        bytes[at] = 'B'.charCodeAt(0);
      }
      await documents.open({ kind: 'bytes', id: 'reopened', bytes }, { name: 'Reopened' });
    },
    { name: STATED_NAME, change: changeSignedByte },
  );
  await waitForDocument(tab);
  await frames(tab);
  await tab.evaluate(() => window.element.viewer.get('signature').validate());
};

/** The facts of the field's verdict that decide the headline. */
const factsOf = (tab: Page) =>
  tab.evaluate((field) => {
    const verdict = window.element.viewer.get('signature').getVerdict(field);
    return {
      summary: verdict.summary,
      persistedSummary: verdict.persistedSummary,
      invalidationPredicted: verdict.invalidationPredicted,
      integrity: verdict.integrity,
      revocation: verdict.revocation,
      modifications: verdict.modifications.verdict,
      basis: verdict.modifications.basis,
    };
  }, FIELD);

/** A headline as a panel shows it: which one it is, its words, and the color class it has. */
interface Headline {
  kind: string;
  text: string;
  tone: string;
}

/** Where each panel puts its headline: the inspector leads with it, the signatures panel ends a row with it. */
const HEADLINE_IN = {
  inspector: 'p[data-epdf-signature-headline]',
  panel: 'li span[data-epdf-signature-headline]',
} as const;

const headlineIn = (tab: Page, panel: keyof typeof HEADLINE_IN): Promise<Headline | null> =>
  tab.evaluate((selector) => {
    const shown = window.element.shadowRoot!.querySelector(selector);
    if (!shown) return null;
    const tone = [...shown.classList].find((name) => /^text-(green|amber|red)-/.test(name));
    return {
      kind: shown.getAttribute('data-epdf-signature-headline')!,
      text: shown.textContent ?? '',
      tone: tone ?? 'muted',
    };
  }, HEADLINE_IN[panel]);

/** Open the inspector on the field and the signatures panel, and read the headline of each. */
const headlines = async (tab: Page): Promise<{ inspector: Headline; panel: Headline }> => {
  await tab.evaluate(
    async ({ field, selectors }) => {
      const { viewer } = window.element;
      const shown = (selector: string) => !!window.element.shadowRoot!.querySelector(selector);
      if (!shown(selectors.panel)) await viewer.commands.execute('tool:signature');
      if (!shown(selectors.inspector)) viewer.get('signature').requestInspection(field);
    },
    { field: FIELD, selectors: HEADLINE_IN },
  );
  await tab.waitForFunction(
    (selectors) =>
      Object.values(selectors).every(
        (selector) => !!window.element.shadowRoot!.querySelector(selector),
      ),
    HEADLINE_IN,
    { timeout: 20_000 },
  );
  await frames(tab);
  return {
    inspector: (await headlineIn(tab, 'inspector'))!,
    panel: (await headlineIn(tab, 'panel'))!,
  };
};

/** The line above the page: which headline it shows, and its words in order; `null` when it's not there. */
const bar = async (tab: Page): Promise<{ kind: string; words: string[] } | null> => {
  await frames(tab);
  return tab.evaluate(() => {
    const line = window.element.shadowRoot!.querySelector('[data-epdf-document-verdict]');
    if (!line) return null;
    const words = line.querySelector(':scope > span');
    return {
      kind: line.getAttribute('data-epdf-document-verdict')!,
      words: [...(words?.children ?? [])].map((part) => part.textContent ?? ''),
    };
  });
};

/** The line's words for each headline, as the tests reach them. */
const LINE = {
  valid: { kind: 'valid', words: ['Signed, all signatures are valid'] },
  validChanged: {
    kind: 'valid',
    words: ['Signed, all signatures are valid', 'Changed after the last signature, as allowed'],
  },
  validUnchecked: {
    kind: 'valid-unchecked',
    words: ['Signed, at least one signer is not checked'],
  },
  invalid: { kind: 'invalid', words: ['At least one signature is invalid'] },
  invalidOnceSaved: {
    kind: 'invalid-once-saved',
    words: ['Signed and valid, invalid once saved'],
  },
} as const;

const viewerText = (tab: Page): Promise<string> =>
  tab.evaluate(() => window.element.shadowRoot!.textContent ?? '');

/**
 * The inspector's first name row, as its kind, its label and the name: whose certificate
 * signed. Read it after {@link headlines}, which opens the inspector.
 */
const nameRow = (tab: Page): Promise<string[] | null> =>
  tab.evaluate(() => {
    const row = window.element.shadowRoot!.querySelector('[data-signature-name]');
    if (!row) return null;
    const cells = [...row.children].map((cell) => cell.textContent ?? '');
    return [row.getAttribute('data-signature-name')!, ...cells];
  });

/** The first name row when the signature vouches for the certificate's name, and when it doesn't. */
const SIGNED_BY = ['signed-by', 'Signed by', 'Test signer'];
const CERTIFICATE_HOLDER = ['certificate-holder', 'Certificate holder', 'Test signer'];

/** Each headline as both panels show it. */
const SHOWN = {
  valid: { kind: 'valid', text: 'Valid', tone: 'text-green-600' },
  validUnchecked: {
    kind: 'valid-unchecked',
    text: 'Valid, signer not checked',
    tone: 'text-amber-600',
  },
  invalid: { kind: 'invalid', text: 'Invalid — modified after signing', tone: 'text-red-600' },
  invalidOnceSaved: {
    kind: 'invalid-once-saved',
    text: 'Valid, invalid once saved',
    tone: 'text-amber-600',
  },
} as const;
const inBoth = (headline: Headline) => ({ inspector: headline, panel: headline });

describe.skipIf(!existsSync(join(dist, 'embedpdf.js')))(
  'unsaved edits and the signature panels',
  () => {
    let host: ViewerHost;
    let browser: Browser;

    beforeAll(async () => {
      const withdrawn = await withdrawnFixture();
      const checkable = await checkableFixture();
      host = await serveViewer({
        '/unsaved-edits.html': page,
        '/withdrawn.pdf': withdrawn.pdf,
        '/withdrawn.cer': withdrawn.authority,
        '/checkable.pdf': checkable.pdf,
        '/checkable.cer': checkable.authority,
      });
      browser = await launchChromium();
    });

    afterAll(async () => {
      await browser?.close();
      await host?.close();
    });

    const open = async (query = ''): Promise<Page> => {
      const tab = await browser.newPage({ viewport: { width: 1280, height: 760 } });
      await tab.goto(`${host.origin}/unsaved-edits.html${query}`);
      await waitForDocument(tab);
      await frames(tab);
      return tab;
    };

    it('a valid signature and an unsaved edit it forbids: valid, invalid once saved', async () => {
      const tab = await open();
      // Nothing signed: no line above the page.
      expect(await bar(tab)).toBeNull();
      await sign(tab);
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.valid));
      expect(await nameRow(tab)).toEqual(SIGNED_BY);
      expect(await bar(tab)).toEqual(LINE.valid);

      // A comment is allowed: the signature stays valid.
      await addComment(tab);
      expect(await factsOf(tab)).toMatchObject({
        summary: 'valid',
        persistedSummary: 'valid',
        invalidationPredicted: false,
        basis: 'working-copy',
      });
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.valid));
      expect(await nameRow(tab)).toEqual(SIGNED_BY);
      // The comment follows the signature, which allows it.
      expect(await bar(tab)).toEqual(LINE.validChanged);

      await addField(tab);
      expect(await factsOf(tab)).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'valid',
        invalidationPredicted: true,
        integrity: 'valid',
        modifications: 'forbidden',
        basis: 'working-copy',
      });
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.invalidOnceSaved));
      expect(await bar(tab)).toEqual(LINE.invalidOnceSaved);
      // The file a save would write is not valid: the name is the certificate holder's again.
      expect(await nameRow(tab)).toEqual(CERTIFICATE_HOLDER);
      // The panel says which signature the edit breaks, as Acrobat warns.
      expect(await viewerText(tab)).toContain(BREAK_NOTICE);
      await tab.close();
    });

    it('a signer the app could not check: the same headline once an unsaved edit breaks it', async () => {
      const tab = await open('?trust=none');
      await sign(tab);
      // With no `trust`, nothing checked the signer.
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.validUnchecked));
      expect(await bar(tab)).toEqual(LINE.validUnchecked);
      expect(await nameRow(tab)).toEqual(CERTIFICATE_HOLDER);

      await addField(tab);
      expect(await factsOf(tab)).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'valid-untrusted',
        invalidationPredicted: true,
      });
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.invalidOnceSaved));
      expect(await nameRow(tab)).toEqual(CERTIFICATE_HOLDER);
      expect(await viewerText(tab)).toContain(BREAK_NOTICE);
      await tab.close();
    });

    it('a changed signed byte: invalid, also after an unsaved edit the signature permits', async () => {
      const tab = await open();
      await sign(tab);
      await reopen(tab, true);
      expect(await factsOf(tab)).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        integrity: 'invalid',
        basis: 'persisted',
      });
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.invalid));
      expect(await nameRow(tab)).toEqual(CERTIFICATE_HOLDER);

      await addComment(tab);
      expect(await factsOf(tab)).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        integrity: 'invalid',
        modifications: 'permitted',
        basis: 'working-copy',
      });
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.invalid));
      expect(await viewerText(tab)).not.toContain(BREAK_NOTICE);

      // An edit the signature forbids changes nothing either: the file was invalid before it.
      await addField(tab);
      expect(await factsOf(tab)).toMatchObject({
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        modifications: 'forbidden',
      });
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.invalid));
      expect(await viewerText(tab)).not.toContain(BREAK_NOTICE);
      await tab.close();
    });

    it('a forbidden change saved in the file: invalid, also after an unsaved edit', async () => {
      const tab = await open();
      await sign(tab);
      await addField(tab);
      // The download saves the new field: the file itself now holds the forbidden change.
      await reopen(tab);
      expect(await factsOf(tab)).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        integrity: 'valid',
        modifications: 'forbidden',
        basis: 'persisted',
      });
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.invalid));
      expect(await nameRow(tab)).toEqual(CERTIFICATE_HOLDER);
      // Saved, the document is invalid in the file.
      expect(await bar(tab)).toEqual(LINE.invalid);

      await addComment(tab);
      expect(await factsOf(tab)).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        modifications: 'forbidden',
        basis: 'working-copy',
      });
      expect(await bar(tab)).toEqual(LINE.invalid);
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.invalid));
      expect(await viewerText(tab)).not.toContain(BREAK_NOTICE);
      await tab.close();
    });

    it('a forbidden change saved in the file, taken back and not saved: still invalid, and not "Signed by"', async () => {
      const tab = await open();
      await sign(tab);
      await addField(tab);
      await reopen(tab);
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.invalid));
      expect(await nameRow(tab)).toEqual(CERTIFICATE_HOLDER);

      // A save would write a file whose signature holds again. The file on disk doesn't, and
      // the panels never read better than it.
      await removeField(tab);
      expect(await factsOf(tab)).toMatchObject({
        summary: 'valid',
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        integrity: 'valid',
        basis: 'working-copy',
      });
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.invalid));
      expect(await bar(tab)).toEqual(LINE.invalid);
      // `summary` alone is `valid` here. The name needs the loaded file's answer as well, or it
      // would read "Signed by" under an "Invalid" headline.
      expect(await nameRow(tab)).toEqual(CERTIFICATE_HOLDER);
      expect(await viewerText(tab)).not.toContain(BREAK_NOTICE);
      await tab.close();
    });

    it('a withdrawn certificate: invalid, also after an unsaved edit', async () => {
      const tab = await open('?withdrawn');
      await tab.evaluate(() => window.element.viewer.get('signature').validate());
      expect(await factsOf(tab)).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        integrity: 'valid',
        revocation: 'revoked',
        basis: 'persisted',
      });
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.invalid));
      expect(await nameRow(tab)).toEqual(CERTIFICATE_HOLDER);

      await addComment(tab);
      expect(await factsOf(tab)).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        revocation: 'revoked',
        modifications: 'permitted',
        basis: 'working-copy',
      });
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.invalid));
      expect(await viewerText(tab)).not.toContain(BREAK_NOTICE);
      await tab.close();
    });

    it('data to check the signature with is no change of the document, and a comment after it is', async () => {
      const tab = await open('?checkable');
      await tab.evaluate(() => window.element.viewer.get('signature').validate());
      expect(await factsOf(tab)).toMatchObject({ summary: 'valid', modifications: 'unchanged' });
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.valid));
      expect(await bar(tab)).toEqual(LINE.valid);
      expect(await viewerText(tab)).toContain('Changes sinceNone');

      await addComment(tab);
      expect(await factsOf(tab)).toMatchObject({ summary: 'valid', modifications: 'permitted' });
      expect(await bar(tab)).toEqual(LINE.validChanged);
      await tab.close();
    });

    it('the line above the page names who certified, and opens the signatures panel', async () => {
      const tab = await open('?certify');
      await sign(tab, true);
      expect(await bar(tab)).toEqual({
        kind: 'valid',
        words: ['Certified by Test signer', 'Signed, all signatures are valid'],
      });
      const panelOpen = () =>
        tab.evaluate(() => window.element.viewer.get('shell').isOpen('signatures'));
      expect(await panelOpen()).toBe(false);
      await tab.evaluate(() => {
        const line = window.element.shadowRoot!.querySelector('[data-epdf-document-verdict]')!;
        const button = [...line.querySelectorAll('button')].find(
          (each) => each.textContent === 'Signatures',
        );
        button!.click();
      });
      await frames(tab);
      expect(await panelOpen()).toBe(true);
      await tab.close();
    });

    it('the status bar hides the old result immediately after an edit', async () => {
      const tab = await open();
      await sign(tab);
      expect(await bar(tab)).toEqual(LINE.valid);
      // An edit hides the verdict at once; the check waits for edits to pause.
      await tab.evaluate(() =>
        window.element.viewer.get('annotation').create(0, {
          subtype: 'text',
          rect: { x: 40, y: 40, width: 20, height: 20 },
          contents: 'Looks good to us.',
        }),
      );
      expect(await bar(tab)).toEqual({ kind: 'checking', words: ['Validating…'] });
      await tab.waitForFunction(
        () =>
          window.element
            .shadowRoot!.querySelector('[data-epdf-document-verdict]')
            ?.getAttribute('data-epdf-document-verdict') === 'valid',
        undefined,
        { timeout: 20_000 },
      );
      expect(await bar(tab)).toEqual(LINE.validChanged);
      await tab.close();
    });

    it('shows the bar only on request and leaves validation and the panel available', async () => {
      const tab = await open('?defaults');
      await sign(tab);
      expect(await bar(tab)).toBeNull();
      expect(await factsOf(tab)).toMatchObject({ summary: 'valid' });
      await tab.evaluate(() => {
        window.element.features = { signatures: true, 'signatures.checking': true };
      });
      expect(await bar(tab)).toBeNull();
      await tab.evaluate(() => {
        window.element.features = { 'signatures.checking': false, 'signatures.statusBar': true };
      });
      expect(await bar(tab)).toEqual(LINE.valid);
      await tab.evaluate(() => {
        window.element.features = {};
      });
      expect(await bar(tab)).toBeNull();
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.valid));
      await tab.close();
    });

    it('keeps the save warning when the app separately checks the opened file', async () => {
      const tab = await open();
      await sign(tab);
      await addField(tab);
      expect(await bar(tab)).toEqual(LINE.invalidOnceSaved);
      const saved = await tab.evaluate(async () => {
        const signature = window.element.viewer.get('signature');
        return (await signature.validate({ until: 'persisted' }))[0].summary;
      });
      expect(saved).toBe('valid');
      expect(await bar(tab)).toEqual(LINE.invalidOnceSaved);
      // Downloading clears the dirty flag but leaves the same document open.
      await tab.evaluate(async () => {
        const { viewer } = window.element;
        await viewer.documents.download();
        await viewer.get('signature').validate({ until: 'persisted' });
      });
      expect(await bar(tab)).toEqual(LINE.invalidOnceSaved);
      expect(await headlines(tab)).toEqual(inBoth(SHOWN.invalidOnceSaved));
      await reopen(tab);
      expect(await bar(tab)).toEqual(LINE.invalid);
      await tab.close();
    });

    it('keeps the verdict without an unusable button when the panel is disabled', async () => {
      const tab = await open('?noPanel');
      await sign(tab);
      expect(await bar(tab)).toEqual(LINE.valid);
      expect(
        await tab.evaluate(
          () =>
            window.element.shadowRoot!.querySelector('[data-epdf-document-verdict] button') !==
            null,
        ),
      ).toBe(false);
      await tab.close();
    });

    it('fits the complete warning and panel button in a narrow viewer', async () => {
      const tab = await open();
      await sign(tab);
      await addField(tab);
      for (const [locale, width] of [
        ['en', 320],
        ['de', 375],
        ['ar', 320],
      ] as const) {
        await tab.setViewportSize({ width, height: 760 });
        await tab.evaluate(
          async ({ locale, width }) => {
            document.getElementById('viewer')!.style.width = width + 'px';
            await window.element.viewer.get('i18n').setLocale(locale);
            await document.fonts.ready;
          },
          { locale, width },
        );
        await frames(tab);
        const line = tab
          .locator('[data-epdf-document-verdict="invalid-once-saved"]:visible')
          .first();
        await line.waitFor({ timeout: 5000 });
        const fits = await line.evaluate((element) => {
          const button = element.querySelector('button');
          const words = element.querySelector(':scope > span');
          if (!button || !words) return false;
          const bounds = element.closest('[data-bar]')!.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(words);
          return [button.getBoundingClientRect(), ...range.getClientRects()].every(
            (rect) =>
              rect.left >= Math.max(bounds.left, 0) - 1 &&
              rect.right <= Math.min(bounds.right, innerWidth) + 1 &&
              rect.top >= bounds.top - 1 &&
              rect.bottom <= bounds.bottom + 1,
          );
        });
        expect(fits, locale).toBe(true);
      }
      await tab.close();
    });
  },
);
