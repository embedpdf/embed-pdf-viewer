/**
 * The addresses a PDF's link or URI action may open: the web, mail and phone numbers. Every other
 * scheme, `javascript:` and `file:` above all, is refused, and so is an address relative to the
 * document, which read against the page around the viewer would open the app's own pages. A refused
 * address opens nothing, from a link's anchor and from an action alike, and never reaches an app's
 * own `openUri`. The browser's platform also shows a PDF's messages.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDefaultActionsUiAdapter, latestActionsUiHandlers } from '../src/actions-ui';
import { openExternalUri, sanitizeExternalUri } from '../src/external-uri';
import { browserPlatform } from '../src/platform';

const OPENS = [
  'http://example.com/a',
  'https://example.com/a',
  'HTTPS://EXAMPLE.COM/a',
  'mailto:someone@example.com',
  'tel:+15551234567',
  '//example.com/scheme-relative',
  'www.example.com',
];

const OPENS_NOTHING = [
  'javascript:alert(1)',
  ' JavaScript:alert(1)',
  'java\tscript:alert(1)',
  'file:///etc/passwd',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1)',
  'blob:https://example.com/0f2a',
  'intent://scan#Intent;scheme=zxing;end',
  'acrobat:open',
  '',
  // Relative to the document: never read against the host page.
  'account/delete?id=1',
  '/admin',
  '../settings',
  './help',
  'page2.html',
  '?tab=billing',
  '#top',
];

afterEach(() => vi.unstubAllGlobals());

describe('sanitizeExternalUri', () => {
  it('lets http, https, mailto and tel through', () => {
    for (const uri of OPENS) expect(sanitizeExternalUri(uri), uri).not.toBeNull();
  });

  it('refuses every other scheme, and an address relative to the document', () => {
    for (const uri of OPENS_NOTHING) expect(sanitizeExternalUri(uri), uri).toBeNull();
  });

  it('opens an address without a scheme on https, as an address bar does', () => {
    expect(sanitizeExternalUri('//example.com/a')).toBe('https://example.com/a');
    expect(sanitizeExternalUri('www.example.com')).toBe('https://www.example.com');
    expect(sanitizeExternalUri(' WWW.example.com/a?b=1 ')).toBe('https://WWW.example.com/a?b=1');
    expect(sanitizeExternalUri('https://example.com/a')).toBe('https://example.com/a');
  });
});

describe('opening an address', () => {
  it('opens an allowed one in a new tab, without the page as its opener', () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    for (const uri of OPENS) expect(openExternalUri(uri), uri).toBe(true);
    expect(open).toHaveBeenCalledTimes(OPENS.length);
    for (const call of open.mock.calls)
      expect(call.slice(1)).toEqual(['_blank', 'noopener,noreferrer']);
  });

  it('opens nothing for a refused one, from a link or from a URI action', () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    const adapter = createDefaultActionsUiAdapter();
    for (const uri of OPENS_NOTHING) {
      expect(openExternalUri(uri), uri).toBe(false);
      adapter.openUri(uri, { isMap: false, origin: 'user' });
    }
    expect(open).not.toHaveBeenCalled();
  });
});

describe("the browser's platform", () => {
  it('says the address to open for each allowed one, and none for the rest', () => {
    const platform = browserPlatform();
    for (const uri of OPENS) expect(platform.addressOf(uri), uri).toBe(sanitizeExternalUri(uri));
    for (const uri of OPENS_NOTHING) expect(platform.addressOf(uri), uri).toBeNull();
  });

  it('opens an address in a new tab, without the page as its opener', () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    browserPlatform().openUri('https://example.com/a');
    expect(open.mock.calls).toEqual([['https://example.com/a', '_blank', 'noopener,noreferrer']]);
  });

  it("shows a message with the browser's alert, as it is when the message comes", () => {
    const platform = browserPlatform();
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    platform.alert('Fill in your name.');
    expect(alert.mock.calls).toEqual([['Fill in your name.']]);
  });
});

describe('the handlers an app gives a hook', () => {
  it('are the ones it has at each call, and none it leaves out', () => {
    let given: Parameters<typeof latestActionsUiHandlers>[0] extends () => infer T ? T : never;
    const handlers = latestActionsUiHandlers(() => given);
    expect(handlers.openUri).toBeUndefined();

    const first = vi.fn();
    given = { openUri: first };
    handlers.openUri?.('https://a.test', { isMap: false, origin: 'user' });
    expect(first).toHaveBeenCalledWith('https://a.test', { isMap: false, origin: 'user' });
    expect(handlers.alert).toBeUndefined();

    given = { alert: vi.fn() };
    expect(handlers.openUri).toBeUndefined();
    expect(handlers.alert).toBeDefined();
  });

  it('are called on the object the app gave', () => {
    const app = {
      opened: [] as string[],
      openUri(uri: string) {
        this.opened.push(uri);
      },
    };
    latestActionsUiHandlers(() => app).openUri?.('https://a.test', {
      isMap: false,
      origin: 'user',
    });
    expect(app.opened).toEqual(['https://a.test']);
  });
});

describe("an app's own openUri", () => {
  const link = { isMap: false, origin: 'user' } as const;

  it('gets an allowed address as the viewer itself would open it, and opens it in its place', () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    const openUri = vi.fn();
    const adapter = createDefaultActionsUiAdapter({ overrides: { openUri } });
    for (const uri of OPENS) adapter.openUri(uri, link);
    expect(openUri.mock.calls).toEqual(OPENS.map((uri) => [sanitizeExternalUri(uri), link]));
    expect(open).not.toHaveBeenCalled();
  });

  it('never gets a refused address, and the viewer does not open it either', () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    const openUri = vi.fn();
    // Handlers given at once, and handlers read at every effect, as the framework bindings give them.
    for (const overrides of [{ openUri }, () => ({ openUri })]) {
      const adapter = createDefaultActionsUiAdapter({ overrides });
      for (const uri of OPENS_NOTHING) adapter.openUri(uri, link);
    }
    expect(openUri).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });
});
