/**
 * The annotations a document's scripts find, on a real engine with the annotation plugin: those of
 * every page, as the user sees them, whether a page was shown or not. A page's annotations go to a
 * script when it asks for them, so how many there are costs the other scripts nothing.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createKernel } from '@embedpdf/core';
import { createQuickJsSandbox } from '@embedpdf/core-js-sandbox';
import { createLocalEngine } from '@embedpdf/engine';
import { toPageRef, type DocumentHandle, type Engine } from '@embedpdf/engine-core/runtime';
import { actionsPlugin, ActionsToken } from '@embedpdf/plugin-actions';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import { AnnotationToken } from '@embedpdf/plugin-annotation/contract/host';
import { interactionPlugin } from '@embedpdf/plugin-interaction';

const PAGES = 4;
/** The object number of the first page. */
const FIRST_PAGE = 3;

/** A PDF of four pages, each with `perPage` squares: the first is named `mark` and says its page. */
function marked(perPage: number, startUp?: string): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  const pageAt = (page: number) => FIRST_PAGE + page * (perPage + 1);
  const hex = (source: string) => `<${Buffer.from(source).toString('hex')}>`;
  add(
    `<< /Type /Catalog /Pages 2 0 R ${startUp ? `/Names << /JavaScript << /Names [(start) << /S /JavaScript /JS ${hex(startUp)} >>] >> >>` : ''} >>`,
  );
  const kids = Array.from({ length: PAGES }, (_, page) => `${pageAt(page)} 0 R`).join(' ');
  add(`<< /Type /Pages /Count ${PAGES} /Kids [${kids}] >>`);
  for (let page = 0; page < PAGES; page += 1) {
    const annots = Array.from({ length: perPage }, (_, index) => pageAt(page) + 1 + index);
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [${annots.map((number) => `${number} 0 R`).join(' ')}] >>`,
    );
    for (let index = 0; index < perPage; index += 1) {
      const name = index === 0 ? 'mark' : `other ${index}`;
      add(
        `<< /Type /Annot /Subtype /Square /P ${pageAt(page)} 0 R /Rect [100 210 200 310] /F 4 /NM (${name}) /Contents (page ${page + 1}) >>`,
      );
    }
  }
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

describe('the annotations a script finds', () => {
  let engine: Engine;
  beforeAll(async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  });
  afterAll(() => engine.destroy());

  /** Opens the document. `hold()` keeps this session's changes from the engine until `release()`. */
  async function open({
    perPage = 1,
    startUp,
    scope,
  }: { perPage?: number; startUp?: string; scope?: string[] } = {}) {
    let gate: Promise<void> | null = null;
    let release = (): void => {};
    const holding = (doc: DocumentHandle): DocumentHandle =>
      new Proxy(doc, {
        get: (target, key) => {
          const value = Reflect.get(target, key, target) as unknown;
          if (typeof value !== 'function') return value;
          if (key !== 'apply') return value.bind(target);
          return async (...args: unknown[]) => {
            await gate;
            return value.apply(target, args);
          };
        },
      });
    const messages: string[] = [];
    const kernel = createKernel({
      engine: new Proxy(engine, {
        get: (target, key) => {
          if (key === 'open') {
            return async (...args: Parameters<Engine['open']>) =>
              holding(await target.open(...args));
          }
          const value = Reflect.get(target, key, target) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
      }),
      settings: { alert: (message) => void messages.push(message) },
      plugins: [
        interactionPlugin(),
        actionsPlugin({
          javascript: { enabled: true, sandboxFactory: createQuickJsSandbox },
        }),
        annotationPlugin(),
      ],
    });
    await kernel.documents.open(
      { kind: 'bytes', id: 'marked', bytes: marked(perPage, startUp) },
      scope ? ({ scope } as never) : undefined,
    );
    const actions = kernel.capability(ActionsToken);
    const annotation = kernel.capability(AnnotationToken);
    const diagnostics: string[] = [];
    actions.onScriptDiagnosticReported(({ message }) => void diagnostics.push(message));
    const mark = (page: number) => {
      const found = annotation.list({ pages: [page] }).find(({ nm }) => nm === 'mark');
      if (!found) throw new Error(`page ${page + 1} has no mark`);
      return found;
    };
    return {
      annotation,
      messages,
      /** What the scripts heard went wrong. */
      diagnostics,
      mark,
      hold: () => void (gate = new Promise((resolve) => (release = resolve))),
      release: () => release(),
      /** Runs a script of the first page, as a button there does. */
      run: (source: string) =>
        actions.execute(
          {
            root: { type: 'javascript', subtype: 'JavaScript', script: source, next: [] },
            incomplete: false,
            warnings: [],
          },
          {
            origin: 'user',
            source: { kind: 'page', page: toPageRef(FIRST_PAGE) },
            event: { type: 'activate' },
          },
        ),
      async [Symbol.asyncDispose]() {
        release();
        await kernel.destroy();
      },
    };
  }

  it('are on every page: one a script names, which it can change', async () => {
    await using opened = await open();
    const result = await opened.run("this.getAnnot(3, 'mark').hidden = true;");
    expect(result.nodes).toMatchObject([{ status: 'executed' }]);
    expect(opened.diagnostics).toEqual([]);
    expect([0, 1, 2, 3].map((page) => opened.mark(page).hidden)).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });

  it('are those of the whole document when a script names no page, in its order', async () => {
    await using opened = await open();
    await opened.run(`
      this.getAnnot(2, 'mark');
      app.alert(this.getAnnots().map(function (annot) { return annot.contents; }).join());
    `);
    expect(opened.diagnostics).toEqual([]);
    expect(opened.messages).toEqual(['page 1,page 2,page 3,page 4']);
  });

  it.each([
    ['getAnnot() names none', "this.getAnnot(undefined, 'mark')", 'it needs the number of a page'],
    ['getAnnot() names two', "this.getAnnot([2, 3], 'mark')", 'page 2,3'],
    ['getAnnots() names a word', "this.getAnnots('last')", 'page last'],
  ])('are none when %s, and it hears so', async (_what, source, diagnostic) => {
    await using opened = await open();
    await opened.run(`app.alert(String(${source}));`);
    expect(opened.messages).toEqual(['null']);
    expect(opened.diagnostics).toEqual([expect.stringContaining(diagnostic)]);
  });

  it('are there for the start-up scripts, and for a script that follows one', async () => {
    await using opened = await open({
      startUp: `
        function mark(page) { return this.getAnnot(page, 'mark'); }
        mark(3).contents = 'started';
      `,
    });
    await opened.run('app.alert(mark(3).contents);');
    expect(opened.messages).toEqual(['started']);
  });

  it('are as the user sees them, with a change the engine has not answered', async () => {
    await using opened = await open();
    await opened.annotation.whenSynced();
    opened.hold();
    const { ref } = opened.mark(3);
    const written = opened.annotation.update(ref, { subtype: 'square', contents: 'changed' });
    expect(opened.annotation.isPending(ref)).toBe(true);
    await opened.run("app.alert(this.getAnnot(3, 'mark').contents);");
    expect(opened.messages).toEqual(['changed']);
    opened.release();
    await written;
  });

  it('cost nothing to a script that asks for none, however many there are', async () => {
    await using opened = await open({ perPage: 1500 });
    const list = vi.spyOn(opened.annotation, 'list');
    const quiet = await opened.run("app.alert('quiet');");
    expect(quiet.nodes).toMatchObject([{ status: 'executed' }]);
    expect(list).not.toHaveBeenCalled();
    const all = await opened.run('app.alert(String(this.getAnnots().length));');
    expect(all.nodes).toMatchObject([{ status: 'executed' }]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(opened.messages).toEqual(['quiet', '6000']);
  });

  it('are none, and it hears so, in a session that may not read them; others still run', async () => {
    await using opened = await open({ scope: ['doc.open', 'doc.render', 'doc.forms.read'] });
    await vi.waitFor(() => expect(opened.annotation.getStatus()).toBe('forbidden'));
    const quiet = await opened.run("app.alert('quiet');");
    expect(quiet.nodes).toMatchObject([{ status: 'executed' }]);
    expect(opened.diagnostics).toEqual([]);
    const asks = await opened.run("app.alert(String(this.getAnnot(0, 'mark')));");
    expect(asks.nodes).toMatchObject([{ status: 'executed' }]);
    expect(opened.diagnostics).toEqual([
      expect.stringContaining("can't read the annotations of page 0"),
    ]);
    expect(opened.messages).toEqual(['quiet', 'null']);
  });
});
