// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { browserPrinter, printSheetsStyle } from '../src/printer';

const sheet = (widthPt: number, heightPt: number) => ({
  image: new Blob(['png'], { type: 'image/png' }),
  widthPt,
  heightPt,
});

/**
 * Object URLs the test can count, made and revoked. A frame loads its URL, so a PDF's stands in
 * as a blank page (`about:blank#pdf-0`).
 */
function objectUrls(prefix = 'blob:sheet-') {
  const made: string[] = [];
  const revoked: string[] = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `${prefix}${made.length}`;
    made.push(url);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void revoked.push(url));
  return { made, revoked };
}

/** Pictures that decode at once, as a loaded image does. */
function decodedImages() {
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
}

/** The rules of every style sheet `owner` adopted, as text. */
const adoptedRules = (owner: Document) =>
  owner.adoptedStyleSheets
    .flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText))
    .join('\n');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.adoptedStyleSheets = [];
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('printSheetsStyle', () => {
  it('names one page per page size, and puts each sheet on the page of its size', () => {
    const { css, sizes } = printSheetsStyle([sheet(595, 842), sheet(842, 595), sheet(595, 842)]);
    expect(css).toContain('@page epdf-sheet-0 { size: 595pt 842pt; margin: 0; }');
    expect(css).toContain('.epdf-sheet-0 { page: epdf-sheet-0; width: 595pt; height: 842pt; }');
    expect(css).toContain('@page epdf-sheet-1 { size: 842pt 595pt; margin: 0; }');
    expect(css).not.toContain('epdf-sheet-2');
    expect(sizes).toEqual(['epdf-sheet-0', 'epdf-sheet-1', 'epdf-sheet-0']);
  });

  it('caps a sheet by the page it prints on, never by the screen', () => {
    const { css } = printSheetsStyle([sheet(595, 842)]);
    expect(css).toContain('max-width: 100%; max-height: 100%;');
    // Safari resolves viewport units against the screen while it prints: on a phone, a sheet
    // capped at 100vw would print at the phone's width.
    expect(css).not.toMatch(/\d(?:vw|vh|vmin|vmax)\b/);
  });
});

describe('browserPrinter on iOS', () => {
  const iPhone = () =>
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15',
      maxTouchPoints: 5,
    });

  it('prints the sheets from the page itself, named for the document, and cleans up', async () => {
    iPhone();
    const appSheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [appSheet];
    const { made, revoked } = objectUrls();
    decodedImages();
    document.title = 'My app';
    const titles: string[] = [];
    vi.spyOn(window, 'print').mockImplementation(() => {
      titles.push(document.title);
      window.dispatchEvent(new Event('afterprint'));
    });

    const staged = await browserPrinter().stage([sheet(595, 842), sheet(595, 842)], {
      name: 'Contract',
    });
    const root = document.body.querySelector('[data-epdf-print]');
    expect(
      Array.from(root?.querySelectorAll('.epdf-print-sheet') ?? []).map((element) => [
        element.className,
        element.querySelector('img')?.getAttribute('src'),
      ]),
    ).toEqual([
      ['epdf-print-sheet epdf-sheet-0', 'blob:sheet-0'],
      ['epdf-print-sheet epdf-sheet-0', 'blob:sheet-1'],
    ]);
    expect(adoptedRules(document)).toMatch(
      /body > :not\(\[data-epdf-print\]\) \{ display: none !important; \}/,
    );

    await staged.print();
    expect(titles).toEqual(['Contract']);
    expect(document.title).toBe('My app');

    staged.destroy();
    expect(document.body.querySelector('[data-epdf-print]')).toBeNull();
    expect(document.adoptedStyleSheets).toEqual([appSheet]);
    expect(revoked).toEqual(made);
  });

  it('a signal that fires while the pictures decode removes everything', async () => {
    iPhone();
    const { made, revoked } = objectUrls();
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockReturnValue(new Promise(() => {}));
    const cancel = new AbortController();
    const staging = browserPrinter().stage([sheet(595, 842)], {
      name: 'Contract',
      signal: cancel.signal,
    });
    cancel.abort(new Error('closed'));
    await expect(staging).rejects.toThrow('closed');
    expect(document.body.querySelector('[data-epdf-print]')).toBeNull();
    expect(document.adoptedStyleSheets).toEqual([]);
    expect(revoked).toEqual(made);
  });
});

describe('browserPrinter on a desktop browser', () => {
  it('prints the sheets from a hidden frame of their own', async () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Macintosh) Chrome/146',
      maxTouchPoints: 0,
    });
    const { made, revoked } = objectUrls();
    decodedImages();
    const staging = browserPrinter().stage([sheet(595, 842)], { name: 'Contract <draft>' });
    const frame = document.body.querySelector('iframe');
    expect(frame).not.toBeNull();
    // Nothing of the job is markup: its name and sheets go in as text and elements.
    expect(frame!.hasAttribute('srcdoc')).toBe(false);
    frame!.dispatchEvent(new Event('load'));
    const staged = await staging;
    const frameDocument = frame!.contentDocument!;
    expect(frameDocument.title).toBe('Contract <draft>');
    expect(frameDocument.querySelector('.epdf-sheet-0 img')?.getAttribute('src')).toBe(
      'blob:sheet-0',
    );
    expect(adoptedRules(frameDocument)).toContain('.epdf-sheet-0');
    expect(document.adoptedStyleSheets).toEqual([]);

    // happy-dom's frame window has no print(): the test gives it one.
    const view = frame!.contentWindow!;
    const print = vi.fn(() => void view.dispatchEvent(new Event('afterprint')));
    Object.assign(view, { print, focus: () => {} });
    await staged.print();
    expect(print).toHaveBeenCalledTimes(1);

    staged.destroy();
    expect(document.body.querySelector('iframe')).toBeNull();
    expect(revoked).toEqual(made);
  });
});

describe('browserPrinter and taps', () => {
  it('needs a tap to print in Safari, on iOS and the Mac, and nowhere else', () => {
    const browser = (userAgent: string, vendor: string, maxTouchPoints = 0) =>
      vi.stubGlobal('navigator', { userAgent, vendor, maxTouchPoints, pdfViewerEnabled: true });
    browser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15', '', 5);
    expect(browserPrinter().needsTap).toBe(true);
    // Safari on the Mac opens its print dialog without a tap, but with blank pages.
    browser('Mozilla/5.0 (Macintosh) Version/26.0 Safari/605.1.15', 'Apple Computer, Inc.');
    expect(browserPrinter().needsTap).toBe(true);
    browser('Mozilla/5.0 (Macintosh) Chrome/146', 'Google Inc.');
    expect(browserPrinter().needsTap).toBe(false);
    browser('Mozilla/5.0 (Macintosh; rv:140.0) Gecko/20100101 Firefox/140.0', '');
    expect(browserPrinter().needsTap).toBe(false);
  });
});

describe('browserPrinter and PDFs', () => {
  const desktop = (pdfViewerEnabled: boolean, userAgent = 'Mozilla/5.0 (Macintosh) Chrome/146') =>
    vi.stubGlobal('navigator', { userAgent, maxTouchPoints: 0, pdfViewerEnabled });

  it('prints PDFs only where the browser has its own PDF viewer, and not on phones or tablets', () => {
    desktop(true);
    expect(browserPrinter().stagePdf).toBeTypeOf('function');
    // Chrome set to download PDFs has no viewer: it would download the copy instead.
    desktop(false);
    expect(browserPrinter().stagePdf).toBeUndefined();
    // iOS reports a viewer, but prints a framed PDF as a picture of its first page.
    desktop(true, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15');
    expect(browserPrinter().stagePdf).toBeUndefined();
    desktop(true, 'Mozilla/5.0 (Linux; Android 15) Chrome/146 Mobile');
    expect(browserPrinter().stagePdf).toBeUndefined();
  });

  /**
   * The browser loads the frame staged last, and says so: with the PDF in it, or with what the page
   * then finds in it, a window and a document (null when they are out of the page's reach).
   */
  function loadFrame(holds?: { window: object; document: { URL: string } | null }) {
    const frames = document.body.querySelectorAll('iframe');
    const frame = frames[frames.length - 1]!;
    const print = vi.fn();
    const held = holds ?? { window: { print, focus: () => {} }, document: { URL: frame.src } };
    Object.defineProperty(frame, 'contentWindow', { value: held.window });
    Object.defineProperty(frame, 'contentDocument', { value: held.document });
    frame.dispatchEvent(new Event('load'));
    return { frame, print };
  }

  /** Stage a PDF: the frame it loads in, and the staged print once the frame loaded. */
  async function stagePdf(printer: ReturnType<typeof browserPrinter>, name: string) {
    const staging = printer.stagePdf!(new Uint8Array([0x25, 0x50, 0x44, 0x46]), { name });
    const { frame, print } = loadFrame();
    return { frame, staged: await staging, print };
  }

  it('prints a PDF from a frame of its own, and keeps the frame until the next PDF', async () => {
    desktop(true);
    const { made, revoked } = objectUrls('about:blank#pdf-');
    const printer = browserPrinter();
    const first = await stagePdf(printer, 'Contract');
    expect(first.frame.getAttribute('src')).toBe('about:blank#pdf-0');
    expect(first.frame.title).toBe('Contract');

    await first.staged.print();
    expect(first.print).toHaveBeenCalledTimes(1);
    // The viewer prints after print() returned: the frame stays after the print is disposed.
    first.staged.destroy();
    expect(first.frame.isConnected).toBe(true);
    expect(revoked).toEqual([]);

    // Also a PDF of another printer: an app may make one at every render.
    const second = await stagePdf(browserPrinter(), 'Contract');
    expect(first.frame.isConnected).toBe(false);
    expect(revoked).toEqual(['about:blank#pdf-0']);
    // Never printed: gone at once.
    second.staged.destroy();
    expect(second.frame.isConnected).toBe(false);
    expect(revoked).toEqual(made);
  });

  /** What the browser fires when the page's policy refuses `blockedURI`. */
  const violation = (effectiveDirective: string, blockedURI: string) =>
    document.dispatchEvent(
      Object.assign(new Event('securitypolicyviolation'), { effectiveDirective, blockedURI }),
    );

  it("a PDF frame the page's policy refuses rejects at once, and is removed", async () => {
    desktop(true);
    const { made, revoked } = objectUrls('about:blank#pdf-');
    const staging = browserPrinter().stagePdf!(new Uint8Array(4), { name: 'Contract' });
    violation('frame-src', 'blob');
    await expect(staging).rejects.toThrow('allows no blob: frame');
    expect(document.body.querySelector('iframe')).toBeNull();
    expect(revoked).toEqual(made);
  });

  /** A window the page may not look into: what a browser gives for a frame of another origin. */
  const outOfReach = (reachable: object = {}) =>
    new Proxy(reachable, {
      get(target, key) {
        if (key in target) return Reflect.get(target, key);
        throw new DOMException(`Blocked access to "${String(key)}"`, 'SecurityError');
      },
    });

  it.each([
    ['an error page, as in Chrome', { window: outOfReach(), document: null }],
    [
      'the empty page it began as, as in Safari',
      { window: { print: () => {} }, document: { URL: 'about:blank' } },
    ],
  ])(
    'a refused frame that loads %s rejects, before the browser tells of the refusal',
    async (_shown, holds) => {
      desktop(true);
      const { made, revoked } = objectUrls('about:blank#pdf-');
      const staging = browserPrinter().stagePdf!(new Uint8Array(4), { name: 'Contract' });
      loadFrame(holds);
      violation('frame-src', 'blob');
      await expect(staging).rejects.toThrow('did not load the PDF');
      expect(document.body.querySelector('iframe')).toBeNull();
      expect(revoked).toEqual(made);
    },
  );

  it('stages a PDF whose document the page may not read, only print, as in Firefox', async () => {
    desktop(true);
    objectUrls('about:blank#pdf-');
    const staging = browserPrinter().stagePdf!(new Uint8Array(4), { name: 'Contract' });
    const print = vi.fn();
    loadFrame({ window: outOfReach({ print, focus: () => {} }), document: null });
    await (await staging).print();
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("the app's own violations don't stop a PDF from being staged", async () => {
    desktop(true);
    objectUrls('about:blank#pdf-');
    const staging = browserPrinter().stagePdf!(new Uint8Array(4), { name: 'Contract' });
    violation('img-src', 'blob');
    violation('frame-src', 'https://ads.example');
    loadFrame();
    await expect(staging).resolves.toBeDefined();
  });

  it('a print the browser refuses rejects, so the kernel can print pictures instead', async () => {
    desktop(true);
    objectUrls('about:blank#pdf-');
    const { staged, print } = await stagePdf(browserPrinter(), 'Contract');
    print.mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    await expect(staged.print()).rejects.toThrow('blocked');
  });
});
