// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Kernel } from '@embedpdf/core';
import { pageTransform } from '@embedpdf/core-geometry';
import { createTestSigner } from '@embedpdf/core-signature';
import { createLocalEngine } from '@embedpdf/engine';
import { actionsPlugin } from '@embedpdf/plugin-actions';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import { formPlugin, FormToken, toFieldRef } from '@embedpdf/plugin-form';
import { historyPlugin } from '@embedpdf/plugin-history';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { signaturePlugin, SignatureToken } from '@embedpdf/plugin-signature';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { createQuickJsSandbox } from '../../../core/js-sandbox/src/index';
import { FormLayer } from '../src/form';
import { makePageContext, PageProvider, useKernel, Viewer } from '../src/runtime';
import type { PageContextValue } from '../src/runtime';

const here = dirname(fileURLToPath(import.meta.url));
const packages = resolve(here, '..', '..', '..');
const fixtures = resolve(packages, 'engine', 'main', 'test', 'fixtures');
const wasm = resolve(packages, 'engine', 'runtime', 'npm', 'wasm32', 'lib', 'embedpdf.wasm');

/** The loan is returned in December 2026: a rule of the form that reads no other field and no date. */
const IN_DECEMBER = {
  validate: {
    type: 'javascript' as const,
    script:
      'if (event.value && !/^2026-12-/.test(String(event.value))) {' +
      ' app.alert("Return in December"); event.rc = false; }',
  },
};

/** A 30 by 10 PNG of three bands: the mark the signer drew. */
const MARK_PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAB4AAAAKCAIAAAAsFXl4AAAAGklEQVR42mP4z8CABzFQIj1q9KjRo0aTIg0AQXcq5OunV0AAAAAASUVORK5CYII=',
  ),
  (char) => char.charCodeAt(0),
);

const RETURN = toFieldRef('return');
const later = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * The form's script realm, started only once the test opens it. A write of a value waits for
 * the realm to be checked in, so until then the form shows the value and has not judged it:
 * the moment a text box may be left with its own text read back as its field's value.
 */
function heldScripts() {
  let open!: () => void;
  const opened = new Promise<void>((done) => (open = done));
  return {
    sandboxFactory: async () => {
      await opened;
      return createQuickJsSandbox();
    },
    open,
  };
}

/**
 * The React `<FormLayer>` on a real kernel and engine, with the signature plugin in `finish`
 * mode: a loan whose return date the form's own rule checks, holding 5 December, and a
 * signature field with a mark in it. One signer, about to finish.
 */
async function mountLoan() {
  const wasmBinary = new Uint8Array(await readFile(wasm));
  const engine = await createLocalEngine({ runtime: { prefer: 'wasm', wasmBinary } });
  // The form as its sender left it, written with the engine: no script has run for it yet.
  const author = await engine.open(
    {
      kind: 'bytes',
      id: 'author',
      bytes: new Uint8Array(await readFile(resolve(fixtures, 'hello_world.pdf'))),
    },
    { scope: ['*'] },
  );
  const first = (await author.pages.list()).pages[0]!.ref;
  const at = (y: number, height = 20) => ({
    widgets: [{ page: first, rect: { x: 72, y, width: 160, height } }],
  });
  await author.forms.create({ kind: 'text', name: 'return', actions: IN_DECEMBER, ...at(100) });
  await author.forms.create({ kind: 'signature', name: 'sig', ...at(160, 50) });
  await author.forms.setValue(RETURN, { value: '2026-12-05' });
  const bytes = await author.download();
  await author.close();

  const signer = await createTestSigner({ commonName: 'Dana Smith' });
  const scripts = heldScripts();
  let kernel: Kernel | null = null;
  let setPage!: (page: PageContextValue) => void;
  function Grab() {
    const current = useKernel();
    useEffect(() => {
      kernel = current;
    }, [current]);
    return null;
  }
  function Page() {
    const [page, set] = useState<PageContextValue | null>(null);
    setPage = set;
    return page ? (
      <PageProvider value={page}>
        <FormLayer />
      </PageProvider>
    ) : null;
  }
  const view = render(
    <Viewer
      engine={engine}
      plugins={[
        interactionPlugin(),
        actionsPlugin({ javascript: { enabled: true, sandboxFactory: scripts.sandboxFactory } }),
        annotationPlugin(),
        formPlugin(),
        historyPlugin(),
        signaturePlugin({ mode: 'finish', signingKey: signer }),
      ]}
      initialDocuments={[{ source: { kind: 'bytes', id: 'loan', bytes } }]}
    >
      <Grab />
      <Page />
    </Viewer>,
  );
  await waitFor(() => expect(kernel?.tryCapability(FormToken, undefined)).toBeTruthy(), {
    timeout: 20_000,
  });
  const form = kernel!.capability(FormToken);
  const signature = kernel!.capability(SignatureToken);
  await form.refresh();
  await signature.refresh();
  await signature.placeMark({ source: MARK_PNG }, { field: toFieldRef('sig') });
  const page = kernel!.documents.getPage(0, 'loan')!.ref;
  act(() =>
    setPage(
      makePageContext(
        'loan',
        'test-view',
        page,
        0,
        { top: 0, right: 0, bottom: 0, left: 0 },
        pageTransform({
          pageSize: { width: 612, height: 792 },
          rotation: 0,
          scale: 1,
          baseScale: 1,
          dpr: 1,
        }),
        () => new DOMRect(0, 0, 612, 792),
      ),
    ),
  );
  const box = (await waitFor(() => screen.getByLabelText('return'))) as HTMLInputElement;
  /** Type into the box as a person does: the cursor in it, then the text. */
  const type = (text: string) => {
    act(() => box.focus());
    fireEvent.change(box, { target: { value: text } });
  };
  /**
   * Wait until the form shows `text` for the field, which it does from the first step of a
   * write, and until React has handed that to the box.
   */
  const shownAs = async (text: string) => {
    await waitFor(() => expect(form.getValue(RETURN)).toEqual({ value: text }));
    await act(() => later(20));
  };
  /** A field's value in the bytes a signature covers, read on their own. */
  const sealedReturn = async (signed: Parameters<typeof signature.readRevision>[0]) => {
    const revision = await engine.open(
      {
        kind: 'bytes',
        id: `revision-${Math.random()}`,
        bytes: await signature.readRevision(signed),
      },
      { scope: ['*'] },
    );
    try {
      const field = await revision.forms.get(RETURN);
      return 'value' in field ? field.value : null;
    } finally {
      await revision.close();
    }
  };
  /** What a Finish attempt says is invalid, or its status when it says nothing is. */
  const finish = async (): Promise<string | string[]> => {
    let result!: Awaited<ReturnType<typeof signature.finish>>;
    await act(async () => {
      result = await signature.finish();
    });
    return result.status === 'incomplete'
      ? result.invalid.map(({ field }) => field.name)
      : result.status;
  };
  return {
    kernel: kernel!,
    form,
    signature,
    scripts,
    box,
    type,
    shownAs,
    sealedReturn,
    finish,
    close: async () => {
      if (signature.listSignatures().length > 0) {
        await act(async () => {
          await signature.validate().catch(() => undefined);
        });
      }
      view.unmount();
      await engine.destroy();
    },
  };
}

describe('<FormLayer>: a text box left while its text is being checked', () => {
  afterEach(cleanup);

  it(
    'keeps an edit the form then refuses, when a download was writing it: Finish signs nothing until the signer corrects it',
    { timeout: 60_000 },
    async () => {
      const loan = await mountLoan();
      const { kernel, form, signature, scripts, box } = loan;
      try {
        // The signer changes the date to one the rule refuses, and a download starts with the
        // cursor still in the box: it writes what is typed, and the form shows it.
        loan.type('2026-11-01');
        const saving = kernel.documents.download('loan');
        await loan.shownAs('2026-11-01');
        // The box is left while the rule has not answered.
        act(() => box.blur());
        scripts.open();
        await act(async () => {
          await saving;
        });
        // The form refused the text, and the field holds what it held.
        await waitFor(() => expect(form.getValue(RETURN)).toEqual({ value: '2026-12-05' }));

        // Both Finish attempts say so, and nothing is signed.
        expect(await loan.finish()).toEqual(['return']);
        expect(await loan.finish()).toEqual(['return']);
        expect(signature.listSignatures()).toEqual([]);

        // The signer corrects the date, and that is what gets signed.
        loan.type('2026-12-10');
        act(() => box.blur());
        await waitFor(() => expect(form.getValue(RETURN)).toEqual({ value: '2026-12-10' }));
        expect(await loan.finish()).toBe('signed');
        const [signed] = signature.listSignatures();
        expect(await loan.sealedReturn(signed!.field)).toBe('2026-12-10');
      } finally {
        await loan.close();
      }
    },
  );

  it(
    'keeps an edit the form then refuses, when Finish itself was writing it: a second Finish signs nothing until the signer gives the edit up',
    { timeout: 60_000 },
    async () => {
      const loan = await mountLoan();
      const { form, signature, scripts, box } = loan;
      try {
        // Finish is pressed with the cursor still in the box: it writes what is typed first.
        loan.type('2026-11-01');
        let first!: Awaited<ReturnType<typeof signature.finish>>;
        const finishing = signature.finish().then((result) => (first = result));
        await loan.shownAs('2026-11-01');
        act(() => box.blur());
        scripts.open();
        await act(async () => {
          await finishing;
        });
        expect(
          first.status === 'incomplete' && first.invalid.map(({ field }) => field.name),
        ).toEqual(['return']);
        await waitFor(() => expect(form.getValue(RETURN)).toEqual({ value: '2026-12-05' }));

        // Pressed again with nothing touched: the same answer, and nothing signed.
        expect(await loan.finish()).toEqual(['return']);
        expect(signature.listSignatures()).toEqual([]);

        // Escape in the box gives the edit up, and the date the field kept is signed.
        act(() => box.focus());
        act(() => void fireEvent.keyDown(box, { key: 'Escape' }));
        expect(await loan.finish()).toBe('signed');
        const [signed] = signature.listSignatures();
        expect(await loan.sealedReturn(signed!.field)).toBe('2026-12-05');
      } finally {
        await loan.close();
      }
    },
  );
});
