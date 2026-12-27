import { afterEach, describe, expect, it, vi } from 'vitest';

import { copyImage, copySelection } from '../src/clipboard';
import { saveFile } from '../src/file-picker';
import { browserPlatform } from '../src/platform';
import { standardCommandsBrowser } from '../src/standard-commands-platform';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The downloads a page starts: each anchor that was clicked, and the blob behind its address. */
function downloads() {
  const anchors: Array<{ href: string; download: string; click(): void }> = [];
  vi.stubGlobal('document', {
    body: { appendChild: () => undefined },
    createElement: () => {
      const anchor = {
        href: '',
        download: '',
        style: {},
        click: vi.fn(),
        remove: () => undefined,
      };
      anchors.push(anchor);
      return anchor;
    },
  });
  const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pdf');
  return { anchors, blob: (index: number) => created.mock.calls[index]![0] as Blob };
}

describe('standardCommandsBrowser', () => {
  it('copies with the shared clipboard bindings', () => {
    expect(standardCommandsBrowser.copySelection).toBe(copySelection);
    expect(standardCommandsBrowser.copyImage).toBe(copyImage);
  });

  it('hands the bytes over as a download of their content type', () => {
    const { anchors, blob } = downloads();
    standardCommandsBrowser.saveFile(
      new Uint8Array([37, 80, 68, 70]),
      'report.pdf',
      'application/pdf',
    );
    expect(blob(0).type).toBe('application/pdf');
    expect(anchors[0]!.download).toBe('report.pdf');
    expect(anchors[0]!.click).toHaveBeenCalled();
  });
});

describe('saveFile()', () => {
  const file = new File(['%PDF'], 'Contract.pdf', { type: 'application/pdf' });

  it('downloads a File under its own name', () => {
    const { anchors, blob } = downloads();
    saveFile(file);
    browserPlatform().saveFile(file);
    expect(anchors.map((anchor) => anchor.download)).toEqual(['Contract.pdf', 'Contract.pdf']);
    expect(blob(0)).toBe(file);
  });

  it('downloads bytes, or a File, under the name given', () => {
    const { anchors } = downloads();
    saveFile(new Uint8Array([1]), 'notes.txt', 'text/plain');
    saveFile(file, 'Copy.pdf');
    expect(anchors.map((anchor) => anchor.download)).toEqual(['notes.txt', 'Copy.pdf']);
  });

  it('may be a viewer’s `saveFile` as it is: what the file is doesn’t become its name', () => {
    const { anchors } = downloads();
    const given: (file: File, context: { purpose: string }) => unknown = saveFile;
    given(file, { purpose: 'document:download' });
    expect(anchors[0]!.download).toBe('Contract.pdf');
  });
});
