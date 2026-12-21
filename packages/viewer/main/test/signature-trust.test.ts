/**
 * Whom the app trusts, as the signature inspector shows it on the real engine. The headline says
 * how far the check got: a signer the sources answered for and none vouches for is "not
 * trusted", one nothing could check is "not checked". Under "Signer", in the viewer's language:
 * the answer, the source that vouches for a trusted signer, each source that couldn't answer,
 * and, on request, the certificates from the signer's to the one trusted. "Not revoked" shows
 * only when somebody was asked. A change of `trust` checks every signature again, and shows
 * "Validating…" until the new answers are in, never the old ones.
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
 * The viewer over the signature fixture. `?trust=` picks whom it trusts, from `window.trusts`:
 *
 * - `named`: the authority that issued "Test signer", under the name "Acme seal", and a
 *   timestamp authority. Every signature it seals is timestamped and gets its revocation answer
 *   right after: an answer speaks for the time a timestamp proves.
 * - `other`: only a stranger, so the sources answer and none vouches for "Test signer".
 * - `gap`: the stranger, and a list that couldn't load, "Partner list".
 * - `itself`: a certificate that signed itself, which also signs.
 * - `none`: no `trust`.
 * - `switchable`: as `named`, with a validator failure while `window.breakCheck` is set.
 * - `held`: as `named`, once the test calls `window.release()`.
 * - `lookup`: qualified signer with no stored answers. Consult the issuer during validation.
 * - `qualified`: as `named`, with a source that says the signer's certificate is qualified for
 *   signatures, its key in a qualified device, and the timestamp authority qualified.
 * - `unqualified`: as `named`, with a source that says the signer's certificate is qualified for
 *   signatures but its key isn't in a qualified device, and the timestamp authority isn't qualified.
 *
 * `?locale=` is the viewer's language.
 */
const page = `<!doctype html><html><head><meta charset="utf-8">
<title>whom the app trusts</title>
<style>
  body { margin: 0; }
  #viewer { position: absolute; left: 0; top: 0; width: 1280px; height: 760px; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF, {
    combineTrust,
    createTestCertificateAuthority,
    createTestSigner,
    createTestTimestampAuthority,
    trustedCertificates,
  } from '/embedpdf.js';
  const bytes = (base64) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const query = new URLSearchParams(location.search);
  const authority = await createTestCertificateAuthority({ commonName: 'Acme Test Root' });
  const issued = await authority.issueSigner({
    commonName: 'Test signer',
    ...(query.has('unrevocable') ? { unrevocable: 'no-rev-avail' } : {}),
  });
  const own = await createTestSigner({ commonName: 'A seal of its own' });
  const stranger = await createTestCertificateAuthority({
    commonName: 'A stranger',
    url: 'http://stranger.example',
  });
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  window.release = () => release();
  const timestampAuthority = await createTestTimestampAuthority({ commonName: 'Acme clock' });
  const named = trustedCertificates([
    { certificate: authority.certificate, name: 'Acme seal' },
    { certificate: timestampAuthority.certificate, uses: ['timestamps'] },
  ]);
  const strangerOnly = trustedCertificates([{ certificate: stranger.certificate }]);
  window.trusts = {
    named,
    other: strangerOnly,
    gap: combineTrust(strangerOnly, {
      anchors: async () => [],
      trustAnchors: async () => ({
        anchors: [],
        missing: [
          {
            source: { kind: 'app', name: 'Partner list' },
            reason: 'not-loaded',
            detail: 'the list did not load',
          },
        ],
      }),
    }),
    itself: trustedCertificates([{ certificate: own.certificate }]),
    none: null,
    switchable: {
      anchors: async () => [],
      trustAnchors: async (request) => {
        const answer = await named.trustAnchors(request);
        if (!window.breakCheck) return answer;
        // A rejected source is a gap. Interrupt the validator itself after the source answers.
        return {
          ...answer,
          anchors: answer.anchors.map((anchor) => ({
            ...anchor,
            get uses() {
              window.checkInterrupted = true;
              throw new Error('validation interrupted');
            },
          })),
        };
      },
    },
    held: {
      anchors: async () => [],
      trustAnchors: async (request) => {
        window.newTrustRequested = true;
        await released;
        return named.trustAnchors(request);
      },
    },
  };
  // A source of qualified status that gives one answer for every certificate and authority: a
  // certificate qualified for signatures, its key in the device given, and an authority that is
  // qualified only with a qualified device.
  const qualifying = (device) => ({
    anchors: async () => [],
    qualification: async (request) => {
      if (request.use === 'timestamps') {
        const authority = device;
        return {
          use: 'timestamps',
          authority,
          problem: authority === 'qualified' ? null : 'not-listed',
          whenJudged: { at: request.at, authority },
          whenStamped: { at: request.stampedAt, authority },
          services: [],
          warnings: [],
          gaps: [],
        };
      }
      const kinds = { forSignatures: 'qualified', forSeals: 'not-qualified', forWebsites: 'not-qualified' };
      return {
        use: 'signatures',
        problem: null,
        certificate: {
          ...kinds,
          whenJudged: { at: request.at, ...kinds },
          whenIssued: { at: request.at, ...kinds },
          services: [],
        },
        device,
        warnings: [],
        gaps: [],
      };
    },
  });
  window.trusts.qualified = combineTrust(named, qualifying('qualified'));
  window.trusts.unqualified = combineTrust(named, qualifying('not-qualified'));
  window.trusts.lookup = window.trusts.qualified;
  const trust = query.get('trust') ?? 'named';
  const stamped = ['named', 'qualified', 'unqualified'].includes(trust);
  window.mark = { source: bytes('${MARK}') };
  window.element = EmbedPDF.init({
    target: '#viewer',
    src: bytes('${SIGNATURE_FIELD}'),
    theme: 'light',
    ...(query.get('locale') ? { locale: query.get('locale') } : {}),
    plugins: {
      signature: {
        signingKey: trust === 'itself' ? own : issued,
        ...(stamped ? { timestampAuthority, revocation: authority.revocation } : {}),
        trust: window.trusts[trust],
        ...(trust === 'lookup' ? { validationRevocation: authority.revocation } : {}),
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
    trusts: Record<string, unknown>;
    release: () => void;
    breakCheck?: boolean;
    checkInterrupted?: boolean;
    newTrustRequested?: boolean;
  }
}

const FIELD = { kind: 'fqn', name: 'sig' } as const;

/** Sign the field and check it. */
const sign = (tab: Page): Promise<void> =>
  tab.evaluate(async (field) => {
    const signature = window.element.viewer.get('signature');
    await signature.sign({ field, mark: window.mark });
    await signature.validate();
  }, FIELD);

/** What the inspector shows of a signature: its headline, its facts, and what is under the signer. */
interface Inspected {
  /** The headline's kind, or `null` while it says "Validating…". */
  headline: string | null;
  headlineText: string;
  /** Each fact row's label and answer: Document, Signature, Signer, Revocation, Changes since. */
  rows: Record<string, string>;
  source: string | null;
  gaps: string[];
  /** Whether "Show certificates" is offered. */
  certificates: boolean;
  /** The qualified signature's or seal's line, and the qualified timestamp's. */
  qualified: string | null;
  qualifiedTimestamp: string | null;
}

/** Open the inspector on the field, and read it once it has drawn. */
const inspect = async (tab: Page): Promise<Inspected> => {
  await tab.evaluate((field) => {
    const { viewer } = window.element;
    if (!window.element.shadowRoot!.querySelector('[data-signature-trust]')) {
      viewer.get('signature').requestInspection(field);
    }
  }, FIELD);
  await tab.waitForFunction(
    () => !!window.element.shadowRoot!.querySelector('[data-signature-trust]'),
    undefined,
    { timeout: 20_000 },
  );
  await frames(tab);
  return tab.evaluate(() => {
    const root = window.element.shadowRoot!;
    const signer = root.querySelector('[data-signature-trust]')!;
    const facts = signer.parentElement!;
    const headline = facts.previousElementSibling?.previousElementSibling as HTMLElement;
    const rows: Record<string, string> = {};
    for (const row of facts.children) {
      const [label, value] = row.children;
      if (row.tagName !== 'DIV' || !label || !value) continue;
      rows[label.textContent ?? ''] = (value.firstElementChild ?? value).textContent ?? '';
    }
    const certificates = !!facts.querySelector('button[aria-expanded]');
    return {
      headline: headline.getAttribute('data-epdf-signature-headline'),
      headlineText: headline.textContent ?? '',
      rows,
      source: root.querySelector('[data-signature-trust-source]')?.textContent ?? null,
      gaps: [...root.querySelectorAll('[data-signature-trust-gap]')].map(
        (gap) => gap.textContent ?? '',
      ),
      certificates,
      qualified: root.querySelector('[data-signature-qualified]')?.textContent ?? null,
      qualifiedTimestamp: root.querySelector('[data-timestamp-qualified]')?.textContent ?? null,
    };
  });
};

/** Press "Show certificates" and read the list, one name per certificate. */
const showCertificates = async (tab: Page): Promise<string[]> => {
  await tab.evaluate(() => {
    const facts =
      window.element.shadowRoot!.querySelector('[data-signature-trust]')!.parentElement!;
    facts.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!.click();
  });
  await tab.waitForFunction(
    () => !!window.element.shadowRoot!.querySelector('[data-signature-certificates]'),
    undefined,
    { timeout: 5_000 },
  );
  return tab.evaluate(() =>
    [...window.element.shadowRoot!.querySelectorAll('[data-signature-certificates] li')].map(
      (item) => item.textContent ?? '',
    ),
  );
};

/** The headline of the field's row in the signatures panel, as its kind and its words. */
const panelRow = async (tab: Page): Promise<{ kind: string | null; text: string }> => {
  await tab.evaluate(async () => {
    const listed = [...window.element.shadowRoot!.querySelectorAll('li button')].some((button) =>
      button.textContent?.startsWith('sig'),
    );
    if (!listed) await window.element.viewer.commands.execute('tool:signature');
  });
  await tab.waitForFunction(
    () =>
      [...window.element.shadowRoot!.querySelectorAll('li button')].some((button) =>
        button.textContent?.startsWith('sig'),
      ),
    undefined,
    { timeout: 20_000 },
  );
  await frames(tab);
  return tab.evaluate(() => {
    const button = [...window.element.shadowRoot!.querySelectorAll('li button')].find((each) =>
      each.textContent?.startsWith('sig'),
    )!;
    const label = button.lastElementChild!;
    return {
      kind: label.getAttribute('data-epdf-signature-headline'),
      text: label.textContent ?? '',
    };
  });
};

const revocationOf = (tab: Page): Promise<string> =>
  tab.evaluate(
    (field) => window.element.viewer.get('signature').getVerdict(field).revocation,
    FIELD,
  );

describe.skipIf(!existsSync(join(dist, 'embedpdf.js')))(
  'whom the app trusts, in the viewer',
  () => {
    let host: ViewerHost;
    let browser: Browser;

    beforeAll(async () => {
      host = await serveViewer({ '/trust.html': page });
      browser = await launchChromium();
    });

    afterAll(async () => {
      await browser?.close();
      await host?.close();
    });

    const open = async (query: string): Promise<Page> => {
      const tab = await browser.newPage({ viewport: { width: 1280, height: 760 } });
      await tab.goto(`${host.origin}/trust.html${query}`);
      await waitForDocument(tab);
      await frames(tab);
      await sign(tab);
      return tab;
    };

    it('checks revocation on request without enabling signing-time storage', async () => {
      const tab = await open('?trust=lookup');
      try {
        expect(await revocationOf(tab)).toBe('good');
        expect((await inspect(tab)).qualified).toBe('Qualified electronic signature');
        expect(
          await tab.evaluate(() => window.element.viewer.get('signature').canAddValidationInfo()),
        ).toBe(false);
        await tab.evaluate(async () => {
          const signature = window.element.viewer.get('signature');
          signature.updateSettings({ validationRevocation: null });
          await signature.validate();
        });
        expect(await revocationOf(tab)).toBe('unknown');
        expect((await inspect(tab)).qualified).toBeNull();
      } finally {
        await tab.close();
      }
    });

    it('a trusted signer: the source that vouches, the certificates, and who was asked', async () => {
      const tab = await open('?trust=named');
      const shown = await inspect(tab);
      expect(shown).toMatchObject({
        headline: 'valid',
        headlineText: 'Valid',
        rows: {
          Document: 'Intact',
          Signature: 'Valid',
          Signer: 'Trusted',
          Revocation: 'Not revoked',
        },
        source: 'Acme seal',
        gaps: [],
        certificates: true,
      });
      expect(await revocationOf(tab)).toBe('good');
      expect(await showCertificates(tab)).toEqual(['Test signer', 'Acme Test Root']);
      await tab.close();
    });

    it('a qualified electronic signature and timestamp say so; nothing else does', async () => {
      const tab = await open('?trust=qualified');
      expect(await inspect(tab)).toMatchObject({
        headline: 'valid',
        rows: { Signer: 'Trusted' },
        qualified: 'Qualified electronic signature',
        qualifiedTimestamp: 'Qualified timestamp',
      });
      await tab.close();

      for (const trust of ['named', 'unqualified']) {
        const plain = await open(`?trust=${trust}`);
        expect(await inspect(plain)).toMatchObject({
          headline: 'valid',
          qualified: null,
          qualifiedTimestamp: null,
        });
        await plain.close();
      }

      const german = await open('?trust=qualified&locale=de');
      expect(await inspect(german)).toMatchObject({
        qualified: 'Qualifizierte elektronische Signatur',
        qualifiedTimestamp: 'Qualifizierter Zeitstempel',
      });
      await german.close();
    });

    it('hides the revocation row when an issued signer needs no answer', async () => {
      const tab = await open('?trust=named&unrevocable');
      try {
        const shown = await inspect(tab);
        expect(shown.headline).toBe('valid');
        expect(shown.rows).not.toHaveProperty('Revocation');
      } finally {
        await tab.close();
      }
    });

    it('a certificate trusted as it is, which signed itself: nobody was asked, so no "Not revoked"', async () => {
      const tab = await open('?trust=itself');
      const shown = await inspect(tab);
      expect(shown).toMatchObject({
        headline: 'valid',
        rows: { Signer: 'Trusted' },
        source: 'A seal of its own',
        certificates: true,
      });
      // The verdict's answer is `good`: a path of one is never asked about.
      expect(await revocationOf(tab)).toBe('good');
      expect(shown.rows).not.toHaveProperty('Revocation');
      expect(await showCertificates(tab)).toEqual(['A seal of its own']);
      await tab.close();
    });

    it('a signer the sources answered for, and none vouches for: not trusted', async () => {
      const tab = await open('?trust=other');
      const shown = await inspect(tab);
      expect(shown).toMatchObject({
        headline: 'valid-untrusted',
        headlineText: 'Valid, signer not trusted',
        rows: { Document: 'Intact', Signature: 'Valid', Signer: 'Not trusted' },
        source: null,
        gaps: [],
        certificates: false,
      });
      expect(shown.rows).not.toHaveProperty('Revocation');
      expect(await panelRow(tab)).toEqual({
        kind: 'valid-untrusted',
        text: 'Valid, signer not trusted',
      });
      await tab.close();
    });

    it('a source that could not answer: not checked, and the source is named', async () => {
      const tab = await open('?trust=gap');
      expect(await inspect(tab)).toMatchObject({
        headline: 'valid-unchecked',
        headlineText: 'Valid, signer not checked',
        rows: { Signer: 'Not checked' },
        source: null,
        gaps: ['Partner list could not be used. The answer may change.'],
        certificates: false,
      });
      expect(await panelRow(tab)).toEqual({
        kind: 'valid-unchecked',
        text: 'Valid, signer not checked',
      });
      await tab.close();
    });

    it("no trust at all: not checked, in the viewer's language", async () => {
      const tab = await open('?trust=none&locale=de');
      expect(await inspect(tab)).toMatchObject({
        headline: 'valid-unchecked',
        headlineText: 'Gültig, Unterzeichner nicht geprüft',
        rows: { Dokument: 'Unverändert', Unterschrift: 'Gültig', Unterzeichner: 'Nicht geprüft' },
        gaps: [],
        certificates: false,
      });
      await tab.close();
    });

    it('keeps stale results hidden after validation fails and lets the user retry', async () => {
      const tab = await open('?trust=other');
      try {
        expect((await inspect(tab)).headline).toBe('valid-untrusted');
        await panelRow(tab);
        await tab.evaluate(() => {
          window.breakCheck = true;
          window.element.viewer
            .get('signature')
            .updateSettings({ trust: window.trusts.switchable });
        });
        await tab.waitForFunction(() =>
          window.element.viewer.get('signature').hasValidationFailed(),
        );
        expect(await inspect(tab)).toMatchObject({
          headline: null,
          headlineText: 'Validation failed',
          source: null,
          rows: { Signer: '—' },
        });
        expect(await panelRow(tab)).toEqual({ kind: null, text: 'Validation failed' });
        await tab.evaluate(() => {
          window.breakCheck = false;
          const root = window.element.shadowRoot!;
          const card = root.querySelector('[data-signature-trust]')!.parentElement!.parentElement!;
          [...card.querySelectorAll('button')]
            .find((button) => button.textContent === 'Try again')!
            .click();
        });
        await tab.waitForFunction(
          () => !window.element.viewer.get('signature').hasPendingVerdicts(),
        );
        expect(await inspect(tab)).toMatchObject({ headline: 'valid', source: 'Acme seal' });
        expect(await panelRow(tab)).toEqual({ kind: 'valid', text: 'Valid' });
      } finally {
        await tab.close();
      }
    });

    it('shows validation in progress after the first check failed and trust changed', async () => {
      const tab = await browser.newPage({ viewport: { width: 1280, height: 760 } });
      try {
        await tab.goto(host.origin + '/trust.html?trust=switchable');
        await waitForDocument(tab);
        await frames(tab);
        await tab.evaluate(() => {
          window.breakCheck = true;
        });
        await expect(sign(tab)).rejects.toThrow(/validation interrupted/);
        await tab.waitForFunction(() =>
          window.element.viewer.get('signature').hasValidationFailed(),
        );
        await panelRow(tab);
        await inspect(tab);
        await tab.waitForFunction(() =>
          window.element.shadowRoot!.textContent?.includes('Validation failed'),
        );
        await tab.evaluate(() =>
          window.element.viewer.get('signature').updateSettings({ trust: window.trusts.held }),
        );
        await tab.waitForFunction(() => window.newTrustRequested);
        expect.soft((await inspect(tab)).headlineText).toBe('Validating…');
        expect.soft((await panelRow(tab)).text).toBe('Validating…');
        await tab.evaluate(() => window.release());
        await tab.waitForFunction(
          () =>
            window.element.viewer.get('signature').getVerdict({ kind: 'fqn', name: 'sig' })
              ?.summary === 'valid',
        );
        expect((await inspect(tab)).headline).toBe('valid');
      } finally {
        await tab.close();
      }
    });

    it('hides the previous verdict when validation after a forbidden edit fails', async () => {
      const tab = await open('?trust=switchable');
      try {
        expect((await inspect(tab)).headline).toBe('valid');
        await panelRow(tab);
        await tab.evaluate(async () => {
          const viewer = window.element.viewer;
          window.breakCheck = true;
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
        });
        await tab.waitForFunction(() => window.checkInterrupted);
        await frames(tab);
        expect
          .soft(
            await tab.evaluate(() => window.element.viewer.get('signature').hasValidationFailed()),
          )
          .toBe(true);
        expect.soft((await inspect(tab)).headlineText).toBe('Validation failed');
        expect.soft((await panelRow(tab)).text).toBe('Validation failed');
        const retried = await tab.evaluate(async () => {
          window.breakCheck = false;
          const [result] = await window.element.viewer.get('signature').validate();
          return {
            summary: result.summary,
            persisted: result.persistedSummary,
            predicted: result.invalidationPredicted,
          };
        });
        expect(retried).toEqual({ summary: 'invalid', persisted: 'valid', predicted: true });
      } finally {
        await tab.close();
      }
    });

    it('a change of trust checks again, and shows nothing of the old answer until the new one is in', async () => {
      const tab = await open('?trust=other');
      expect((await inspect(tab)).headline).toBe('valid-untrusted');
      await panelRow(tab);

      await tab.evaluate(() =>
        window.element.viewer.get('signature').updateSettings({ trust: window.trusts.held }),
      );
      await frames(tab);
      const checking = await inspect(tab);
      expect(checking).toMatchObject({
        headline: null,
        headlineText: 'Validating…',
        rows: { Signer: '—' },
        source: null,
        certificates: false,
      });
      expect(await panelRow(tab)).toEqual({ kind: null, text: 'Validating…' });
      expect(
        await tab.evaluate(() => window.element.viewer.get('signature').hasPendingVerdicts()),
      ).toBe(true);

      await tab.evaluate(() => window.release());
      await tab.waitForFunction(
        () => !window.element.viewer.get('signature').hasPendingVerdicts(),
        undefined,
        { timeout: 20_000 },
      );
      await frames(tab);
      expect(await inspect(tab)).toMatchObject({
        headline: 'valid',
        rows: { Signer: 'Trusted' },
        source: 'Acme seal',
      });
      expect(await panelRow(tab)).toEqual({ kind: 'valid', text: 'Valid' });
      await tab.close();
    });
  },
);
