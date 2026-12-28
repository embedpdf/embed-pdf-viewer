/**
 * Who asked for what a document's scripts do, on a real engine. When a script changes a field, the
 * calculations that follow count for whatever started that script: a click or a value is the
 * user's; a page that shows, a pointer that passes or a document that opens is not. So only a user
 * submits the form, prints it, or gets a message about it. The same goes for the cursor: a box a
 * script puts it in, takes it from or hides runs its own focus and blur scripts for that script.
 *
 * That is what the rules say by default. An app can change them, and a script's request then
 * follows the same rule as an action of the document that asks for the same.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createKernel } from '@embedpdf/core';
import { createQuickJsSandbox } from '@embedpdf/core-js-sandbox';
import { createLocalEngine } from '@embedpdf/engine';
import {
  toFieldRef,
  type AnnotationRef,
  type DocumentHandle,
  type Engine,
} from '@embedpdf/engine-core/runtime';
import {
  actionsPlugin,
  ActionsToken,
  type ActionsConfig,
  type OpenSequenceCompletedEvent,
} from '@embedpdf/plugin-actions';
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
/** Asks for everything a script can, but another page. */
const ASKS_HERE = ASKS.replace('this.pageNum = 1;', '');
const DOUBLES = "event.value = 2 * Number(this.getField('quantity').value);";
/** Doubles the quantity, and asks for everything a script can. */
const CALCULATES = `${DOUBLES} ${ASKS}`;
const CHANGES_QUANTITY = script("this.getField('quantity').value = '3';");
/** The document's start-up scripts, which its catalog names. */
const startUp = (action: string) => `/Names << /JavaScript << /Names [(start) ${action}] >> >>`;
/** Puts the cursor in a field. */
const goesInto = (name: string) => script(`this.getField('${name}').setFocus();`);

interface Entries {
  /** Of the catalog. */
  readonly catalog?: string;
  /** The annotation on the first page can have a different name from the one on page 3. */
  readonly firstMarkName?: string;
  /** Of the first page. */
  readonly page?: string;
  /** Of the quantity's box. */
  readonly quantity?: string;
  /** What the total's calculation runs. */
  readonly calculation?: string;
  /** Of the total's box, beside its calculation: its other events. */
  readonly totalEvents?: string;
  /** Of the note's box, on the third page. */
  readonly note?: string;
}

/**
 * A PDF of three pages; the first has a quantity, and a total calculated from it, the third a
 * note. Both have a square, whose text says which page it's on.
 */
function orderForm({
  catalog,
  firstMarkName = 'mark',
  page,
  quantity,
  calculation = CALCULATES,
  totalEvents,
  note,
}: Entries): Uint8Array {
  const field = (name: string, y: number, onPage = 5) =>
    `/Type /Annot /Subtype /Widget /P ${onPage} 0 R /FT /Tx /T (${name}) /Rect [20 ${y} 220 ${y + 20}] /V (1) /DV (4) /F 4`;
  const mark = (onPage: number, name: string) =>
    `/Type /Annot /Subtype /Square /P ${onPage} 0 R /Rect [100 210 200 310] /F 4 /NM (${name})`;
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [3 0 R 4 0 R 8 0 R] /CO [4 0 R] /DA (/Helv 10 Tf 0 g) >> ${catalog ?? ''} >>`,
    '<< /Type /Pages /Count 3 /Kids [5 0 R 6 0 R 7 0 R] >>',
    `<< ${field('quantity', 500)} ${quantity ?? ''} >>`,
    `<< ${field('total', 450)} /AA << /C ${script(calculation)} ${totalEvents ?? ''} >> >>`,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [3 0 R 4 0 R 9 0 R] ${page ?? ''} >>`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [8 0 R 10 0 R] >>',
    `<< ${field('note', 500, 7)} ${note ?? ''} >>`,
    `<< ${mark(5, firstMarkName)} /Contents (on page 1) >>`,
    `<< ${mark(7, 'mark')} /Contents (on page 3) >>`,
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
  type Shown = Awaited<ReturnType<typeof show>>;
  let engine: Engine;
  beforeAll(async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  });
  afterAll(() => engine.destroy());

  /**
   * Opens `entries`' form and shows it, on `page` when the app chose one, and in a window the user
   * isn't in with `elsewhere`. The app fills in the quantity before that with `early`, and
   * registers `config`. `refuseNext()` makes the engine refuse the next write.
   */
  async function show(
    entries: Entries,
    {
      page,
      elsewhere = false,
      early,
      config,
    }: { page?: number; elsewhere?: boolean; early?: string; config?: ActionsConfig } = {},
  ) {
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
        actionsPlugin({
          ...config,
          javascript: { enabled: true, sandboxFactory: createQuickJsSandbox },
        }),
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
    const opened = vi.fn<(event: OpenSequenceCompletedEvent) => void>();
    actions.onOpenSequenceCompleted(opened);
    const field = (name: string) => {
      const found = form.getSnapshot()?.fields.find((candidate) => candidate.name === name);
      if (!found) throw new Error(`field '${name}' is missing`);
      return found;
    };
    const box = (name = 'quantity'): AnnotationRef => {
      const widget = field(name).widgets[0]!;
      return { kind: 'objectNumber', page: widget.page!, objectNumber: widget.objectNumber };
    };

    // The boxes' controls, as a browser has them: the cursor leaves one as it goes into another,
    // and only the browser's window having the keyboard makes it say so at once.
    let inside: string | null = null;
    let keyboard = true;
    let unsaid: Array<() => void> = [];
    const say = (name: string, event: 'focus' | 'blur') => {
      const tell = () => form.notifyWidgetEvent(field(name).ref, box(name), event);
      if (keyboard) tell();
      else unsaid.push(tell);
    };
    const leave = () => {
      const left = inside;
      inside = null;
      if (left) say(left, 'blur');
    };
    const enter = (name: string) => {
      if (inside === name) return;
      leave();
      inside = name;
      say(name, 'focus');
    };
    /** Draws a field's box. The first page's are there from the start. */
    const draw = (name: string) => form.attachFocusTarget(box(name), { focus: () => enter(name) });
    draw('quantity');
    draw('total');
    keyboard = !elsewhere;

    if (page !== undefined) stage.goToPage(page);
    if (early !== undefined) await form.setValue(field('quantity').ref, { value: early });
    stage.setViewportSize({ width: 800, height: 600 });
    if (config?.openSequence !== 'off') await vi.waitFor(() => expect(opened).toHaveBeenCalled());

    return {
      form,
      actions,
      stage,
      /** What the document's opening actions came to. */
      opening: () => opened.mock.calls[0]?.[0].result,
      /** A field's value. */
      value: (name: string) => field(name).valueEntry,
      fill: (name: string, value: string) => form.setValue(field(name).ref, { value }),
      draw,
      /** The user puts the cursor in a field, or takes it out of the one it's in. */
      enter,
      leave,
      /** The user comes to the window the viewer is in: what happened there is said now. */
      comeToWindow: () => {
        keyboard = true;
        for (const tell of unsaid.splice(0)) tell();
      },
      /** The field the cursor is in. */
      cursor: () => form.getFocusedField()?.name ?? null,
      /** The total, once the calculations wrote it. */
      calculated: (total: string) =>
        vi.waitFor(() =>
          expect(field('total').valueEntry).toEqual({ kind: 'scalar', value: total }),
        ),
      type: (value: string) => form.setValue(field('quantity').ref, { value }),
      click: (name?: string) => form.activateWidget(box(name)),
      hover: (name?: string, event: 'cursorEnter' | 'cursorExit' = 'cursorEnter') =>
        actions.dispatch({
          type: 'annotation',
          event,
          annotation: box(name),
          page: box(name).page,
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
      ['a start-up script of the document as it opens', startUp(CHANGES_QUANTITY), '6'],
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

    it("the document's start-up scripts, which say only where it opens", async () => {
      await using shown = await show({
        catalog: startUp(script(ASKS)),
        quantity: `/A ${script('var clicked = true;')}`,
        calculation: DOUBLES,
      });
      expect(await shown.asked()).toEqual(NOTHING);
      expect(shown.stage.getCurrentPageIndex()).toBe(1);
      // They ran: what the user does next starts them no second time.
      shown.stage.goToPage(0, { behavior: 'instant' });
      await shown.click();
      await shown.type('3');
      expect(await shown.asked()).toEqual(NOTHING);
      expect(shown.stage.getCurrentPageIndex()).toBe(0);
    });

    it("the document's start-up scripts, which a value starts before the document shows", async () => {
      await using shown = await show(
        { catalog: startUp(script(ASKS)), calculation: DOUBLES },
        { early: '3' },
      );
      await shown.calculated('6');
      expect(await shown.asked()).toEqual(NOTHING);
      expect(shown.stage.getCurrentPageIndex()).toBe(0);
      // The value ran them, so there was nothing left to do as the document opened.
      expect(shown.opening()).toEqual({ status: 'inert', steps: [], diagnostics: [] });
    });

    it('the calculations again, after the engine refused a value', async () => {
      await using shown = await show({});
      shown.refuseNext();
      const refused = expect(shown.type('3')).rejects.toThrow('refused');
      await vi.waitFor(() => expect(shown.stage.getCurrentPageIndex()).toBe(1));
      shown.stage.goToPage(2, { behavior: 'instant' });
      await refused;
      await shown.calculated('2');
      // Once, for the value the user gave, and the page they went to since stays.
      expect(await shown.asked()).toEqual(ONCE);
      expect(shown.stage.getCurrentPageIndex()).toBe(2);
    });
  });

  describe('nobody moved the cursor', () => {
    const ASKS_ON_FOCUS = `/AA << /Fo ${script(ASKS_HERE)} >>`;
    const ASKS_ON_BLUR = `/AA << /Bl ${script(ASKS_HERE)} >>`;

    it('a document that opens puts it in a box', async () => {
      await using shown = await show({
        catalog: `/OpenAction ${goesInto('quantity')}`,
        quantity: ASKS_ON_FOCUS,
      });
      await vi.waitFor(() => expect(shown.cursor()).toBe('quantity'));
      expect(await shown.asked()).toEqual(NOTHING);
    });

    it('a document that opens in a window the user comes to later', async () => {
      await using shown = await show(
        { catalog: `/OpenAction ${goesInto('quantity')}`, quantity: ASKS_ON_FOCUS },
        { elsewhere: true },
      );
      await shown.asked();
      shown.comeToWindow();
      expect(shown.cursor()).toBe('quantity');
      expect(await shown.asked()).toEqual(NOTHING);
    });

    it('a document that opens puts it in a box on a page that comes in later', async () => {
      await using shown = await show({
        catalog: `/OpenAction ${goesInto('note')}`,
        note: ASKS_ON_FOCUS,
      });
      await vi.waitFor(() => expect(shown.stage.getCurrentPageIndex()).toBe(2));
      shown.draw('note');
      expect(shown.cursor()).toBe('note');
      expect(await shown.asked()).toEqual(NOTHING);
    });

    it('a page that shows puts it in a box', async () => {
      await using shown = await show({
        page: `/AA << /O ${goesInto('quantity')} >>`,
        quantity: ASKS_ON_FOCUS,
      });
      await vi.waitFor(() => expect(shown.cursor()).toBe('quantity'));
      expect(await shown.asked()).toEqual(NOTHING);
    });

    // A pointer that passes may show a message, as from its own script.
    const MESSAGE = { ...NOTHING, messages: ['asked'] };

    it('a pointer that passes puts it in a box', async () => {
      await using shown = await show({
        totalEvents: `/E ${goesInto('quantity')}`,
        quantity: ASKS_ON_FOCUS,
      });
      await shown.hover('total');
      expect(shown.cursor()).toBe('quantity');
      expect(await shown.asked()).toEqual(MESSAGE);
    });

    it('a pointer that passes takes it out of a box', async () => {
      await using shown = await show({
        totalEvents: `/E ${goesInto('total')}`,
        quantity: ASKS_ON_BLUR,
      });
      shown.enter('quantity');
      await shown.hover('total');
      expect(shown.cursor()).toBe('total');
      expect(await shown.asked()).toEqual(MESSAGE);
    });

    it('a pointer that passes hides the box it is in', async () => {
      await using shown = await show({
        totalEvents: `/E ${script("this.getField('quantity').display = display.hidden;")}`,
        quantity: ASKS_ON_BLUR,
      });
      shown.enter('quantity');
      await shown.hover('total');
      // The box goes from the page, and the cursor with it.
      shown.leave();
      expect(await shown.asked()).toEqual(MESSAGE);
    });

    it('a pointer that passes changes a field, whose calculation hides the box it is in', async () => {
      await using shown = await show({
        totalEvents: `/E ${CHANGES_QUANTITY}`,
        quantity: ASKS_ON_BLUR,
        calculation: `event.value = String(Number(this.getField('quantity').value) * 2);
          this.getField('quantity').display = display.hidden;`,
      });
      shown.enter('quantity');
      await shown.hover('total');
      await shown.calculated('6');
      shown.leave();
      expect(await shown.asked()).toEqual(MESSAGE);
    });

    it('a box hidden and shown again is one the user leaves', async () => {
      await using shown = await show({
        totalEvents: `/E ${script("this.getField('quantity').display = display.hidden;")}
          /X ${script("this.getField('quantity').display = display.visible;")}`,
        quantity: ASKS_ON_BLUR,
      });
      shown.enter('quantity');
      await shown.hover('total');
      await shown.hover('total', 'cursorExit');
      shown.leave();
      expect(await shown.asked()).toEqual(ONCE);
    });

    it('a script that asks for the box it is in already changes nothing', async () => {
      await using shown = await show({
        totalEvents: `/E ${goesInto('quantity')}`,
        quantity: ASKS_ON_FOCUS,
      });
      shown.enter('quantity');
      expect(await shown.asked()).toEqual(ONCE);
      await shown.hover('total');
      shown.leave();
      shown.enter('quantity');
      // Its focus script ran twice, both times for the user.
      const twice = { submitted: 2, printed: 2, messages: ['asked', 'asked'] };
      expect(await shown.asked()).toEqual(twice);
    });

    it('and the next move is the user’s again', async () => {
      await using shown = await show({
        catalog: `/OpenAction ${goesInto('quantity')}`,
        quantity: ASKS_ON_BLUR,
      });
      await vi.waitFor(() => expect(shown.cursor()).toBe('quantity'));
      shown.enter('total');
      expect(await shown.asked()).toEqual(ONCE);
    });
  });

  describe('the reader stays where they are', () => {
    // The document puts the cursor in the quantity as it opens, in a window the user isn't in. The
    // control says so when they come to it: by then they are on the second page.
    const TO_PAGE_3 = 'this.pageNum = 2;';
    it.each<[string, Entries]>([
      ['asks for a page', { quantity: `/AA << /Fo ${script(TO_PAGE_3)} >>` }],
      [
        'is an action that goes to one',
        { quantity: '/AA << /Fo << /S /GoTo /D [7 0 R /Fit] >> >>' },
      ],
      ['is an action that names one', { quantity: '/AA << /Fo << /S /Named /N /LastPage >> >>' }],
      ['puts the cursor in a box on one', { quantity: `/AA << /Fo ${goesInto('note')} >>` }],
      [
        'changes a field whose calculation asks for one',
        {
          quantity: `/AA << /Fo ${CHANGES_QUANTITY} >>`,
          calculation: `event.value = 6; ${TO_PAGE_3}`,
        },
      ],
    ])(
      'when the focus script of a box the document put the cursor in %s',
      async (_what, entries) => {
        const catalog = `/OpenAction ${goesInto('quantity')}`;
        await using shown = await show({ catalog, ...entries }, { elsewhere: true });
        await shown.asked();
        shown.stage.goToPage(1, { behavior: 'instant' });
        shown.comeToWindow();
        await shown.asked();
        expect(shown.stage.getCurrentPageIndex()).toBe(1);
        expect(shown.cursor()).toBe('quantity');
      },
    );

    it('but where they chose no page, that script says where the document opens', async () => {
      await using shown = await show({
        catalog: `/OpenAction ${goesInto('quantity')}`,
        quantity: `/AA << /Fo ${script(TO_PAGE_3)} >>`,
      });
      await vi.waitFor(() => expect(shown.stage.getCurrentPageIndex()).toBe(2));
    });

    // A box whose page comes in after the reader went to another: whoever asked for the cursor.
    it.each<[string, Entries, (shown: Shown) => unknown]>([
      ['a document that opens', { catalog: `/OpenAction ${goesInto('note')}` }, () => {}],
      ['a button they clicked', { quantity: `/A ${goesInto('note')}` }, (shown) => shown.click()],
      ['the app', {}, (shown) => shown.form.focus(toFieldRef('note'))],
    ])('when %s asked for a box that comes in late', async (_who, entries, ask) => {
      await using shown = await show(entries);
      await ask(shown);
      await vi.waitFor(() => expect(shown.stage.getCurrentPageIndex()).toBe(2));
      shown.stage.goToPage(0, { behavior: 'instant' });
      shown.draw('note');
      await shown.asked();
      expect(shown.stage.getCurrentPageIndex()).toBe(0);
      expect(shown.cursor()).toBeNull();
    });

    it('and the cursor still goes into a late box on the page they are on', async () => {
      await using shown = await show({});
      shown.form.focus(toFieldRef('note'));
      shown.stage.goToPage(2, { behavior: 'instant' });
      shown.draw('note');
      expect(shown.cursor()).toBe('note');
    });

    it('when a document that opens puts the cursor in a box, on a page the app chose', async () => {
      await using shown = await show(
        { catalog: `/OpenAction ${goesInto('quantity')}` },
        { page: 2 },
      );
      expect(await shown.asked()).toEqual(NOTHING);
      expect(shown.stage.getCurrentPageIndex()).toBe(2);
      expect(shown.cursor()).toBeNull();
    });

    it('when a start-up script puts the cursor in a box, on a page the app chose', async () => {
      await using shown = await show({ catalog: startUp(goesInto('quantity')) }, { page: 2 });
      expect(await shown.asked()).toEqual(NOTHING);
      expect(shown.stage.getCurrentPageIndex()).toBe(2);
      expect(shown.cursor()).toBeNull();
    });
  });

  describe("the page a script reads as 'this.pageNum'", () => {
    it.each([
      ['this.pageNum++;', 1, 2],
      ['this.pageNum = this.pageNum - 1;', 2, 1],
    ])('is the one that shows: %s on page %i goes to %i', async (source, from, to) => {
      await using shown = await show({ quantity: `/A ${script(source)}` });
      shown.stage.goToPage(from, { behavior: 'instant' });
      await shown.click();
      await vi.waitFor(() => expect(shown.stage.getCurrentPageIndex()).toBe(to));
    });

    it('is the one the document opens on for its start-up scripts', async () => {
      await using shown = await show({
        catalog: `/OpenAction [7 0 R /Fit] ${startUp(script("this.getField('note').value = this.pageNum;"))}`,
      });
      await vi.waitFor(() => expect(shown.value('note')).toEqual({ kind: 'scalar', value: '2' }));
    });

    it("is the same for a field's own scripts, also when the form checks a value", async () => {
      await using shown = await show({
        quantity: `/AA << /V ${script("app.alert('on ' + this.pageNum); event.rc = false;")} >>`,
        calculation: 'event.value = this.pageNum;',
      });
      shown.stage.goToPage(1, { behavior: 'instant' });
      await shown.fill('note', 'x');
      await shown.calculated('1');
      const { invalid } = await shown.form.validateValues();
      expect(invalid.map(({ message }) => message)).toEqual(['on 1']);
    });
  });

  it('reads the page a field is on, in a button and in a calculation', async () => {
    await using shown = await show({
      quantity: `/A ${script("this.getField('note').value = 'from page ' + event.target.page;")}`,
      calculation: "event.value = this.getField('note').page;",
    });
    await shown.click();
    expect(shown.value('note')).toEqual({ kind: 'scalar', value: 'from page 0' });
    await shown.calculated('2');
  });

  describe('the annotations a script finds', () => {
    /** Says in the note which mark it finds on a page. */
    const finds = (page: string) =>
      script(
        `var mark = this.getAnnot(${page}, 'mark'); this.getField('note').value = mark ? mark.contents : 'none';`,
      );
    const saves = (shown: Shown) =>
      shown.actions.dispatch({ type: 'document', event: 'will-save' });

    it.each([
      ['its own page', 'event.target.page'],
      ['no page', 'undefined'],
    ])('while page 3 shows: a button that asks for %s finds no mark there', async (_what, page) => {
      await using shown = await show({
        calculation: DOUBLES,
        firstMarkName: 'other',
        quantity: `/A ${finds(page)}`,
      });
      shown.stage.goToPage(2, { behavior: 'instant' });
      await shown.click();
      expect(shown.value('note')).toEqual({ kind: 'scalar', value: 'none' });
    });

    it.each<[string, string, string, Entries, (shown: Shown) => unknown]>([
      [
        'a button',
        'the page that shows',
        'on page 3',
        { quantity: `/A ${finds('this.pageNum')}` },
        (shown) => shown.click(),
      ],
      [
        'a button',
        'its own page',
        'on page 1',
        { quantity: `/A ${finds('event.target.page')}` },
        (shown) => shown.click(),
      ],
      [
        "the document's own script",
        'the page that shows',
        'on page 3',
        { catalog: `/AA << /WS ${finds('this.pageNum')} >>` },
        saves,
      ],
      [
        "the document's own script",
        'the first page',
        'on page 1',
        { catalog: `/AA << /WS ${finds('0')} >>` },
        saves,
      ],
    ])('while page 3 shows: %s, those of %s', async (_who, _page, found, entries, act) => {
      await using shown = await show({ calculation: DOUBLES, ...entries });
      shown.stage.goToPage(2, { behavior: 'instant' });
      await act(shown);
      await vi.waitFor(() => expect(shown.value('note')).toEqual({ kind: 'scalar', value: found }));
    });

    it.each([
      ['the page it opens on', 'this.pageNum', 'on page 3'],
      ['the first page', '0', 'on page 1'],
    ])('as the document opens on page 3: those of %s', async (_page, page, found) => {
      await using shown = await show({
        catalog: `/OpenAction [7 0 R /Fit] ${startUp(finds(page))}`,
      });
      await vi.waitFor(() => expect(shown.value('note')).toEqual({ kind: 'scalar', value: found }));
    });
  });

  describe('what a start-up script does counts once, as the document opens', () => {
    const START = "this.getField('note').value = 'changed'; this.print();";
    const PRINTS: ActionsConfig['policy'] = { print: { lifecycle: 'allow' } };

    it('and is in the result of the opening', async () => {
      await using shown = await show({ catalog: startUp(CHANGES_QUANTITY), calculation: DOUBLES });
      await shown.calculated('6');
      expect(shown.opening()).toEqual({ status: 'executed', steps: [], diagnostics: [] });
    });

    it.each<[string, ActionsConfig]>([
      ['scripts that run by themselves', { policy: { javascript: { lifecycle: 'block' } } }],
      ['document actions', { triggers: { document: false } }],
      ['opening actions', { openSequence: 'off' }],
    ])('and stays out when the app allows %s after that', async (_what, config) => {
      await using shown = await show(
        {
          catalog: startUp(script(`${START} function plus(n) { return n + 1; }`)),
          quantity: `/A ${script("app.alert('three is ' + plus(2));")}`,
          calculation: DOUBLES,
        },
        { config: { ...config, policy: { ...config.policy, ...PRINTS } } },
      );
      shown.actions.updateSettings({
        policy: { javascript: { lifecycle: 'allow' } },
        triggers: { document: true },
        openSequence: 'auto',
      });
      await shown.click();
      expect(await shown.asked()).toEqual({ ...NOTHING, messages: ['three is 3'] });
      expect(shown.value('note')).toEqual({ kind: 'scalar', value: '1' });
    });

    it('and not again after a script that never ends, which starts the scripts anew', async () => {
      await using shown = await show(
        {
          catalog: startUp(script(`${START} function mine(v) { return v == 'mine'; }`)),
          quantity: `/A ${script("if (mine(this.getField('note').value)) while (true) {}")}`,
          note: `/A ${script("app.alert(mine('mine') ? 'works' : 'broken');")}`,
          calculation: DOUBLES,
        },
        { config: { policy: PRINTS } },
      );
      await vi.waitFor(() =>
        expect(shown.value('note')).toEqual({ kind: 'scalar', value: 'changed' }),
      );
      await shown.fill('note', 'mine');
      await shown.click();
      await shown.click('note');
      expect(await shown.asked()).toEqual({ submitted: 0, printed: 1, messages: ['works'] });
      expect(shown.value('note')).toEqual({ kind: 'scalar', value: 'mine' });
    });
  });

  describe('the user asked', () => {
    it('with a value', async () => {
      await using shown = await show({});
      await shown.type('3');
      expect(await shown.asked()).toEqual(ONCE);
      expect(shown.stage.getCurrentPageIndex()).toBe(1);
    });

    it('with a click on a button whose script puts the cursor in a box', async () => {
      await using shown = await show({
        quantity: `/A ${goesInto('note')}`,
        note: `/AA << /Fo ${script(ASKS_HERE)} >>`,
      });
      await shown.click();
      expect(shown.stage.getCurrentPageIndex()).toBe(2);
      shown.draw('note');
      expect(shown.cursor()).toBe('note');
      expect(await shown.asked()).toEqual(ONCE);
    });

    it('with a click on a button whose script changes a field', async () => {
      await using shown = await show({ quantity: `/A ${CHANGES_QUANTITY}` });
      await shown.click();
      await shown.calculated('6');
      expect(await shown.asked()).toEqual(ONCE);
    });
  });

  describe('an app changes the rules', () => {
    const ALLOW = { user: 'allow', hover: 'allow', lifecycle: 'allow' } as const;
    const BLOCK = { user: 'block', hover: 'block', lifecycle: 'block' } as const;
    const ALL_ALLOWED: ActionsConfig = {
      policy: { alert: ALLOW, 'submit-form': ALLOW, print: ALLOW, goto: ALLOW },
    };
    const ALL_BLOCKED: ActionsConfig = {
      policy: { alert: BLOCK, 'submit-form': BLOCK, print: BLOCK, goto: BLOCK },
    };
    const SUBMIT = '<< /S /SubmitForm /F << /FS /URL /F (https://example.test/form) >> /Flags 4 >>';

    it.each<[string, Entries]>([
      ['a start-up script', { catalog: startUp(script(ASKS)), calculation: DOUBLES }],
      ['a script', { catalog: `/OpenAction ${script(ASKS)}`, calculation: DOUBLES }],
      ['a calculation after a script', { catalog: `/OpenAction ${CHANGES_QUANTITY}` }],
      ['a calculation after a start-up script', { catalog: startUp(CHANGES_QUANTITY) }],
      ['a calculation after a reset', { catalog: '/OpenAction << /S /ResetForm >>' }],
    ])('%s of a document that opens gets all it asks for', async (_what, entries) => {
      await using shown = await show(entries, { config: ALL_ALLOWED });
      await vi.waitFor(async () => expect(await shown.asked()).toEqual(ONCE));
      expect(shown.stage.getCurrentPageIndex()).toBe(1);
    });

    it.each<[string, Entries, (shown: Shown) => unknown]>([
      ["a click's script", { quantity: `/A ${script(ASKS)}` }, (shown) => shown.click()],
      ['the calculation after a value', {}, (shown) => shown.type('3')],
      [
        "a pointer's script",
        { quantity: `/AA << /E ${script(ASKS)} >>` },
        (shown) => shown.hover(),
      ],
    ])('%s gets nothing it asks for', async (_what, entries, act) => {
      await using shown = await show(entries, { config: ALL_BLOCKED });
      await act(shown);
      expect(await shown.asked()).toEqual(NOTHING);
      expect(shown.stage.getCurrentPageIndex()).toBe(0);
    });

    it.each([
      ['print', script('this.print();'), '<< /S /Named /N /Print >>'],
      ['submit-form', script("this.submitForm('https://example.test/form');"), SUBMIT],
      ['goto', script('this.pageNum = 1;'), '<< /S /GoTo /D [6 0 R /Fit] >>'],
    ] as const)("'%s' decides the same for a script and an action", async (kind, asks, action) => {
      for (const [decision, times] of [
        ['allow', 1],
        ['block', 0],
      ] as const) {
        for (const opening of [asks, action]) {
          await using shown = await show(
            { catalog: `/OpenAction ${opening}` },
            { config: { policy: { [kind]: { lifecycle: decision } } } },
          );
          const { submitted, printed } = await shown.asked();
          expect(submitted + printed + shown.stage.getCurrentPageIndex()).toBe(times);
        }
      }
    });

    it.each([
      ['block', []],
      ['report', ['blocked']],
    ] as const)(
      "'goto' set to '%s' keeps a script's cursor out of a box that isn't in view",
      async (decision, codes) => {
        await using shown = await show(
          { quantity: `/A ${goesInto('note')}` },
          { config: { policy: { goto: { user: decision } } } },
        );
        const reported: string[] = [];
        shown.actions.onDiagnosticReported(({ code }) => reported.push(code));
        shown.actions.onScriptDiagnosticReported(({ code }) => reported.push(code));
        shown.draw('note');
        await shown.click();
        await shown.asked();
        expect(shown.cursor()).toBeNull();
        expect(shown.stage.getCurrentPageIndex()).toBe(0);
        // As for a script that goes to a page, and nothing beside it.
        expect(reported).toEqual(codes);
      },
    );

    it("what they stop a script from is in the action's result, and reported once", async () => {
      await using shown = await show(
        { quantity: `/A ${script("this.print(); app.alert('message');")}` },
        { config: { policy: { alert: { user: 'report' }, print: { user: 'report' } } } },
      );
      const reported: string[] = [];
      shown.actions.onDiagnosticReported(({ code }) => reported.push(code));
      const activation = await shown.click();
      expect(await shown.asked()).toEqual(NOTHING);
      expect(reported).toEqual(['blocked', 'blocked']);
      const listed = [/^alert:/, /^print:/].map((message) => ({
        code: 'blocked',
        message: expect.stringMatching(message),
      }));
      expect(activation).toMatchObject({
        result: { steps: [{ result: { diagnostics: listed } }] },
      });
    });

    it("'goto' lets a script's cursor into a box that is in view, which moves nothing", async () => {
      await using shown = await show(
        { quantity: `/A ${goesInto('total')}` },
        { config: { policy: { goto: BLOCK } } },
      );
      const before = shown.stage.getCamera();
      await shown.click();
      await vi.waitFor(() => expect(shown.cursor()).toBe('total'));
      expect(shown.stage.getCamera()).toEqual(before);
    });

    it.each<[string, ActionsConfig]>([
      ['the rule for scripts that run by themselves', { policy: { javascript: BLOCK } }],
      ['no opening actions', { openSequence: 'off' }],
      ['no document actions', { triggers: { document: false } }],
    ])('with %s, a start-up script only lends its functions', async (_what, config) => {
      const start = `${ASKS} this.getField('quantity').value = '9'; function times(n) { return 3 * n; }`;
      await using shown = await show(
        {
          catalog: startUp(script(start)),
          calculation: "event.value = times(Number(this.getField('quantity').value));",
        },
        { config },
      );
      expect(await shown.asked()).toEqual(NOTHING);
      await shown.type('2');
      await shown.calculated('6');
      expect(await shown.asked()).toEqual(NOTHING);
      expect(shown.stage.getCurrentPageIndex()).toBe(0);
    });
  });
});
