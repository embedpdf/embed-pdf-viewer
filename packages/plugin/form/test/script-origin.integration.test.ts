/**
 * Who asked for what a document's scripts do, on a real engine. When a script changes a field, the
 * calculations that follow count for whatever started that script: a click or a value is the
 * user's; a page that shows, a pointer that passes or a document that opens is not. So only a user
 * submits the form, prints it, or gets a message about it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createKernel } from '@embedpdf/core';
import { createQuickJsSandbox } from '@embedpdf/core-js-sandbox';
import { createLocalEngine } from '@embedpdf/engine';
import type { AnnotationRef, DocumentHandle, Engine } from '@embedpdf/engine-core/runtime';
import { actionsPlugin, ActionsToken } from '@embedpdf/plugin-actions';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { stagePlugin } from '@embedpdf/plugin-stage';
import { StageToken } from '@embedpdf/plugin-stage/contract/host';

import { formPlugin } from '../src/form.plugin';
import { FormToken } from '../src/host-contract';

const script = (source: string) =>
  `<< /S /JavaScript /JS <${Buffer.from(source).toString('hex')}> >>`;

const ASKS = `
  app.alert('asked');
  this.submitForm({ cURL: 'https://example.test/form', cSubmitAs: 'XFDF' });
  this.print();
  this.pageNum = 1;
`;
/** Doubles the quantity, and asks for everything a script can. */
const CALCULATES = `event.value = 2 * Number(this.getField('quantity').value); ${ASKS}`;
const CHANGES_QUANTITY = script("this.getField('quantity').value = '3';");

interface Entries {
  /** Of the catalog. */
  readonly catalog?: string;
  /** Of the first page. */
  readonly page?: string;
  /** Of the quantity's box. */
  readonly quantity?: string;
  /** What the total's calculation runs. */
  readonly calculation?: string;
}

/** A PDF of three pages; the first has a quantity, and a total calculated from it. */
function orderForm({ catalog, page, quantity, calculation = CALCULATES }: Entries): Uint8Array {
  const field = (name: string, y: number) =>
    `/Type /Annot /Subtype /Widget /P 5 0 R /FT /Tx /T (${name}) /Rect [20 ${y} 220 ${y + 20}] /V (1) /DV (4) /F 4`;
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [3 0 R 4 0 R] /CO [4 0 R] /DA (/Helv 10 Tf 0 g) >> ${catalog ?? ''} >>`,
    '<< /Type /Pages /Count 3 /Kids [5 0 R 6 0 R 7 0 R] >>',
    `<< ${field('quantity', 500)} ${quantity ?? ''} >>`,
    `<< ${field('total', 450)} /AA << /C ${script(calculation)} >> >>`,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [3 0 R 4 0 R] ${page ?? ''} >>`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
  ];
  let text = '%PDF-1.7\n';
  const offsets = objects.map((body, index) => {
    const offset = text.length;
    text += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const start = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) text += `${String(offset).padStart(10, '0')} 00000 n \n`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return new TextEncoder().encode(text);
}

describe('who asked for what a script does', () => {
  let engine: Engine;
  beforeAll(async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  });
  afterAll(() => engine.destroy());

  /**
   * Opens `entries`' form and shows it, on `page` when the app chose one. `refuseNext()` makes the
   * engine refuse the next write.
   */
  async function show(entries: Entries, { page }: { page?: number } = {}) {
    let refusals = 0;
    /** The document with writes the test can have refused. */
    const refusing = (doc: DocumentHandle): DocumentHandle =>
      new Proxy(doc, {
        get: (target, key) => {
          if (key === 'apply' && refusals > 0) {
            refusals -= 1;
            return () => Promise.reject(new Error('refused'));
          }
          const value = Reflect.get(target, key, target) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    const messages: string[] = [];
    const kernel = createKernel({
      engine: new Proxy(engine, {
        get: (target, key) => {
          if (key === 'open') {
            return async (...args: Parameters<Engine['open']>) =>
              refusing(await target.open(...args));
          }
          const value = Reflect.get(target, key, target) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
      }),
      settings: {
        alert: (message) => void messages.push(message),
        printer: { stage: async () => ({ print: async () => {}, destroy: () => {} }) },
      },
      plugins: [
        interactionPlugin(),
        actionsPlugin({ javascript: { enabled: true, sandboxFactory: createQuickJsSandbox } }),
        stagePlugin(),
        formPlugin(),
      ],
    });
    const printed = vi.spyOn(kernel.documents, 'print').mockResolvedValue(undefined);
    await kernel.documents.open({ kind: 'bytes', id: 'order', bytes: orderForm(entries) });
    const form = kernel.capability(FormToken);
    const actions = kernel.capability(ActionsToken);
    const stage = kernel.capability(StageToken);
    await form.refresh();
    const submitted = vi.fn();
    form.onSubmitted(submitted);
    const opened = vi.fn();
    actions.onOpenSequenceCompleted(opened);
    if (page !== undefined) stage.goToPage(page);
    stage.setViewportSize({ width: 800, height: 600 });
    await vi.waitFor(() => expect(opened).toHaveBeenCalled());

    const field = (name: string) => {
      const found = form.getSnapshot()?.fields.find((candidate) => candidate.name === name);
      if (!found) throw new Error(`field '${name}' is missing`);
      return found;
    };
    const box = (): AnnotationRef => {
      const widget = field('quantity').widgets[0]!;
      return { kind: 'objectNumber', page: widget.page!, objectNumber: widget.objectNumber };
    };
    return {
      form,
      stage,
      /** The total, once the calculations wrote it. */
      calculated: (total: string) =>
        vi.waitFor(() =>
          expect(field('total').valueEntry).toEqual({ kind: 'scalar', value: total }),
        ),
      type: (value: string) => form.setValue(field('quantity').ref, { value }),
      click: () => form.activateWidget(box()),
      hover: () =>
        actions.dispatch({
          type: 'annotation',
          event: 'cursorEnter',
          annotation: box(),
          page: box().page,
        }),
      refuseNext: () => void (refusals = 1),
      /** What the user got: how often the form was submitted and printed, and every message. */
      asked: async () => {
        // A submit and a print start once the scripts are done, and nothing waits for them.
        await new Promise((resolve) => setTimeout(resolve, 100));
        return {
          submitted: submitted.mock.calls.length,
          printed: printed.mock.calls.length,
          messages,
        };
      },
      async [Symbol.asyncDispose]() {
        await kernel.destroy();
      },
    };
  }

  const NOTHING = { submitted: 0, printed: 0, messages: [] };
  const ONCE = { submitted: 1, printed: 1, messages: ['asked'] };

  describe('nobody asked for what follows', () => {
    it.each([
      ['a script of the document as it opens', `/OpenAction ${CHANGES_QUANTITY}`, '6'],
      ['a reset as the document opens', '/OpenAction << /S /ResetForm >>', '8'],
    ])('%s, which leaves the page the app chose', async (_what, catalog, total) => {
      await using shown = await show({ catalog }, { page: 2 });
      await shown.calculated(total);
      expect(await shown.asked()).toEqual(NOTHING);
      expect(shown.stage.getCurrentPageIndex()).toBe(2);
    });

    it('a page that shows', async () => {
      await using shown = await show({ page: `/AA << /O ${CHANGES_QUANTITY} >>` });
      await shown.calculated('6');
      expect(await shown.asked()).toEqual(NOTHING);
    });

    it('a pointer that passes, though a message still shows, as from the script itself', async () => {
      await using shown = await show({ quantity: `/AA << /E ${CHANGES_QUANTITY} >>` });
      await shown.hover();
      await shown.calculated('6');
      expect(await shown.asked()).toEqual({ ...NOTHING, messages: ['asked'] });
    });

    it.each([
      ['the first value', 'type'],
      ['the first click', 'click'],
    ] as const)("the document's own scripts, which %s starts", async (_what, how) => {
      await using shown = await show({
        catalog: `/Names << /JavaScript << /Names [(start) ${script(ASKS)}] >> >>`,
        quantity: `/A ${script('var clicked = true;')}`,
        calculation: "event.value = 2 * Number(this.getField('quantity').value);",
      });
      await shown[how]('3');
      expect(await shown.asked()).toEqual(NOTHING);
      expect(shown.stage.getCurrentPageIndex()).toBe(0);
    });

    it("the document's own scripts changing a field, which the first click starts", async () => {
      await using shown = await show({
        catalog: `/Names << /JavaScript << /Names [(start) ${CHANGES_QUANTITY}] >> >>`,
        quantity: `/A ${script('var clicked = true;')}`,
      });
      await shown.click();
      await shown.calculated('6');
      expect(await shown.asked()).toEqual(NOTHING);
    });

    it('the calculations again, after the engine refused a value', async () => {
      await using shown = await show({});
      shown.refuseNext();
      await expect(shown.type('3')).rejects.toThrow('refused');
      await shown.calculated('2');
      // Once, for the value the user gave.
      expect(await shown.asked()).toEqual(ONCE);
    });
  });

  describe('the user asked', () => {
    it('with a value', async () => {
      await using shown = await show({});
      await shown.type('3');
      expect(await shown.asked()).toEqual(ONCE);
      expect(shown.stage.getCurrentPageIndex()).toBe(1);
    });

    it('with a click on a button whose script changes a field', async () => {
      await using shown = await show({ quantity: `/A ${CHANGES_QUANTITY}` });
      await shown.click();
      await shown.calculated('6');
      expect(await shown.asked()).toEqual(ONCE);
    });
  });
});
