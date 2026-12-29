import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  installFilePickerProvider,
  pickFile,
  pickImageFile,
  pickRequestedFile,
} from '../src/file-picker';
import { browserPlatform } from '../src/platform';
import { fakeElement } from './helpers/fake-element';

/** A document whose file inputs "pick" `file` when clicked (or cancel, for `null`). */
function fileDialog(file: object | null) {
  const inputs: Array<{ accept: string }> = [];
  vi.stubGlobal('window', fakeElement());
  vi.stubGlobal('document', {
    body: { appendChild: () => undefined },
    createElement: () => {
      const input = fakeElement({
        accept: '',
        multiple: false,
        type: '',
        style: {},
        files: file ? [file] : [],
        remove: () => undefined,
        click: () => input.dispatch(file ? 'change' : 'cancel'),
      });
      inputs.push(input);
      return input;
    },
  });
  return inputs;
}

afterEach(() => vi.unstubAllGlobals());

describe('pickRequestedFile', () => {
  it('opens the dialog with the request’s filter and hands the file over as the data', async () => {
    const file = { name: 'stamp.png' };
    const inputs = fileDialog(file);
    await expect(pickRequestedFile({ accept: 'image/png' })).resolves.toEqual({ data: file });
    expect(inputs[0]!.accept).toBe('image/png');
  });

  it('takes any file without a filter, and answers null for a dismissed dialog', async () => {
    const inputs = fileDialog(null);
    await expect(pickRequestedFile({})).resolves.toBeNull();
    expect(inputs[0]!.accept).toBe('*/*');
  });
});

describe('the dialog’s filter', () => {
  it('is any file for pickFile(), and what `accept` says when it says something', async () => {
    const inputs = fileDialog(null);
    await pickFile();
    await pickFile({ accept: null });
    await pickFile({ accept: '.pdf,application/pdf' });
    expect(inputs.map((input) => input.accept)).toEqual(['*/*', '*/*', '.pdf,application/pdf']);
  });

  it('comes from the request an app’s `pickFile` got, passed on as it is', async () => {
    const file = { name: 'stamp.png' };
    const inputs = fileDialog(file);
    const request = { kind: 'stamp', accept: 'image/png', documentId: 'a', tool: null };
    expect(await pickFile(request)).toBe(file);
    expect(await browserPlatform().pickFile(request)).toBe(file);
    expect(inputs.map((input) => input.accept)).toEqual(['image/png', 'image/png']);
  });

  it('is pictures and PDFs for pickImageFile(), unless `accept` says otherwise', async () => {
    const inputs = fileDialog(null);
    await pickImageFile();
    await pickImageFile({ accept: 'image/png' });
    expect(inputs.map((input) => input.accept)).toEqual([
      'image/png,image/jpeg,application/pdf',
      'image/png',
    ]);
  });
});

describe('pickFile', () => {
  /** A file dialog the test closes by hand: `input` is its file input once it's open. */
  function openDialog() {
    const window = fakeElement();
    const dialog = { input: null as ReturnType<typeof fakeElement> | null, window };
    vi.stubGlobal('window', window);
    vi.stubGlobal('document', {
      body: { appendChild: () => undefined },
      createElement: () => {
        const input = fakeElement({
          accept: '',
          multiple: false,
          type: '',
          style: {},
          files: [] as object[],
          remove: () => undefined,
          click: () => undefined,
        });
        dialog.input = input;
        return input;
      },
    });
    return dialog;
  }

  afterEach(() => vi.useRealTimers());

  it('keeps a file picked after the window has its focus back', async () => {
    vi.useFakeTimers();
    const dialog = openDialog();
    const picked = pickFile({ accept: '.pdf' });
    // The dialog closes, the window has its focus back, and the picked file comes a moment later.
    dialog.window.dispatch('focus');
    await vi.advanceTimersByTimeAsync(1000);
    const file = { name: 'contract.pdf' };
    Object.assign(dialog.input!, { files: [file] });
    dialog.input!.dispatch('change');
    await expect(picked).resolves.toBe(file);
  });

  it('answers null once the dialog is cancelled, however long it was open', async () => {
    vi.useFakeTimers();
    const dialog = openDialog();
    const picked = pickFile();
    dialog.window.dispatch('focus');
    await vi.advanceTimersByTimeAsync(60_000);
    dialog.input!.dispatch('cancel');
    await expect(picked).resolves.toBeNull();
  });
});

describe('installFilePickerProvider', () => {
  /** A document's port: the provider it holds now. */
  function port() {
    const annotation = {
      provider: null as string | null,
      setFilePickerProvider: vi.fn((provider: string | null) => {
        annotation.provider = provider;
        return () => {
          if (annotation.provider === provider) annotation.provider = null;
        };
      }),
    };
    return annotation;
  }

  it('installs the provider until the removal it returns', () => {
    const annotation = port();
    const onRepeat = vi.fn();
    const remove = installFilePickerProvider(annotation, 'dialog', onRepeat);
    expect(annotation.provider).toBe('dialog');
    remove();
    expect(annotation.provider).toBeNull();
    expect(onRepeat).not.toHaveBeenCalled();
  });

  it('tells of a second install on the same document while the first is there', () => {
    const annotation = port();
    const other = port();
    const onRepeat = vi.fn();
    const first = installFilePickerProvider(annotation, 'dialog', onRepeat);
    installFilePickerProvider(other, 'dialog', onRepeat);
    expect(onRepeat).not.toHaveBeenCalled();

    const second = installFilePickerProvider(annotation, 'library', onRepeat);
    expect(onRepeat).toHaveBeenCalledTimes(1);
    expect(annotation.provider).toBe('library');
    second();
    first();
    // Both gone: the next install is the only one again.
    installFilePickerProvider(annotation, null, onRepeat);
    expect(onRepeat).toHaveBeenCalledTimes(1);
  });
});
