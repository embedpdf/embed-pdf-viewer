import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { createKernel } from '@embedpdf/core';
import { createQuickJsSandbox } from '@embedpdf/core-js-sandbox';
import { createLocalEngine } from '@embedpdf/engine';
import { toPageRef, type PdfActionNode, type PdfActionTree } from '@embedpdf/engine-core/runtime';

import { actionsPlugin } from '../src/actions.plugin';
import { ActionsToken } from '../src/host-contract';
import type { ActionsHostCapability, AnnotationCommitEntry } from '../src/host-contract';

const here = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(
  here,
  '..',
  '..',
  '..',
  'engine',
  'main',
  'test',
  'fixtures',
  'action_triggers.pdf',
);

const tree = (root: PdfActionNode): PdfActionTree => ({
  root,
  incomplete: false,
  warnings: [],
});
const script = (source: string, next: PdfActionNode[] = []): PdfActionNode => ({
  type: 'javascript',
  subtype: 'JavaScript',
  script: source,
  next,
});

async function boot(identity?: { name: string; corporation?: string }) {
  const engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  const kernel = createKernel({
    engine,
    plugins: [
      actionsPlugin({
        openSequence: 'off',
        javascript: {
          enabled: true,
          ...(identity ? { identity } : {}),
          sandboxFactory: createQuickJsSandbox,
          now: () => Date.UTC(2026, 6, 15),
          utcOffsetMinutes: () => 0,
          randomSeed: () => 7,
          maxScriptNodesPerDispatch: 3,
        },
      }),
    ],
  });
  const bytes = new Uint8Array(await readFile(fixturePath));
  await kernel.documents.open({ kind: 'bytes', id: 'scripthost', bytes });
  const actions = kernel.capability(ActionsToken) as ActionsHostCapability;
  const committed: AnnotationCommitEntry[] = [];
  actions.registerAnnotCommitSink(async (entries) => {
    committed.push(...entries);
    return {
      results: entries.map((entry) => ({
        annotObjectNumber: entry.annotObjectNumber,
        status: 'applied' as const,
      })),
    };
  });
  return {
    actions,
    committed,
    async [Symbol.asyncDispose]() {
      await kernel.destroy();
      await engine.destroy();
    },
  };
}

const hoverContext = {
  origin: 'hover' as const,
  source: {
    kind: 'annotation' as const,
    annotation: { kind: 'objectNumber' as const, page: toPageRef(3), objectNumber: 5 },
    page: toPageRef(3),
  },
  event: { type: 'annotation' as const, event: 'cursorEnter' as const },
};

describe('the ScriptHost executor (real VM, real engine world)', () => {
  it("runs 02's shape end-to-end: getAnnot → recolor → the annotation commit sink", async () => {
    await using booted = await boot();
    const result = await booted.actions.execute(
      tree(
        script(
          `var a = this.getAnnot(0, 'tip');
           if (a) { a.strokeColor = ['RGB', 0.14, 0.43, 0.89]; a.contents = event.type + ':' + event.name; }`,
        ),
      ),
      hoverContext,
    );
    expect(result.nodes[0]?.status).toBe('executed');
    expect(booted.committed).toHaveLength(1);
    expect(booted.committed[0]).toMatchObject({
      annotObjectNumber: 6, // the `tip` square
      page: toPageRef(3),
      patch: {
        strokeColor: ['RGB', 0.14, 0.43, 0.89],
        // Trigger provenance reached the VM: an Annot-plane hover event.
        contents: 'Annot:Mouse Enter',
      },
    });
  });

  it('reports refused commits as failed nodes', async () => {
    await using booted = await boot();
    booted.actions.registerAnnotCommitSink(async (entries) => ({
      results: entries.map((entry) => ({
        annotObjectNumber: entry.annotObjectNumber,
        status: 'failed' as const,
        error: 'PermissionDenied: doc.annotate.modify',
      })),
    }));
    const result = await booted.actions.execute(
      tree(script(`var a = this.getAnnot(0, 'tip'); if (a) a.opacity = 0.5;`)),
      hoverContext,
    );
    expect(result.nodes[0]?.status).toBe('failed');
    expect(
      result.diagnostics.some((diagnostic) => diagnostic.message.includes('PermissionDenied')),
    ).toBe(true);
  });

  it('caps JS nodes per dispatch deterministically', async () => {
    await using booted = await boot();
    const chain = tree(
      script('void 0;', [
        script('void 0;', [script('void 0;', [script('void 0;', [script('void 0;')])])]),
      ]),
    );
    const result = await booted.actions.execute(chain, hoverContext);
    const statuses = result.nodes.map((node) => node.status);
    expect(statuses.slice(0, 3)).toEqual(['executed', 'executed', 'executed']);
    expect(statuses.slice(3)).toEqual(['inert', 'inert']); // budget exhausted
    expect(
      result.diagnostics.some((diagnostic) =>
        diagnostic.message.includes('dispatch script budget exhausted'),
      ),
    ).toBe(true);
  });

  it('scripts see the identity setting, live, and alert through the UI adapter', async () => {
    await using booted = await boot({ name: 'Dana Smith', corporation: 'Acme' });
    const alerts: string[] = [];
    booted.actions.setUiAdapter({
      openUri: () => {},
      print: () => {},
      alert: (message) => alerts.push(message),
    });
    const greet = tree(script(`app.alert(identity.name + ' / ' + identity.corporation);`));
    await booted.actions.execute(greet, hoverContext);
    // A change applies to the next script; the fields left out stay.
    booted.actions.updateSettings({ javascript: { identity: { name: 'Lee' } } });
    await booted.actions.execute(greet, hoverContext);
    expect(alerts).toEqual(['Dana Smith / Acme', 'Lee / Acme']);
  });

  it('a script that throws fires onScriptFailed with what started it', async () => {
    await using booted = await boot();
    const failures: Array<{ message: string; source: unknown }> = [];
    booted.actions.onScriptFailed(({ error, source }) =>
      failures.push({ message: error.message, source }),
    );
    const result = await booted.actions.execute(tree(script('app.alrt("typo");')), hoverContext);
    expect(result.nodes[0]?.status).toBe('failed');
    expect(failures).toHaveLength(1);
    expect(failures[0]?.source).toEqual(hoverContext.source);
  });
});

describe('a scratch realm of the document', () => {
  /** One script run in a realm, answering with what it leaves in `event.value`. */
  const answer = async (
    realm: NonNullable<ActionsHostCapability['scriptRealm']>,
    source: string,
  ): Promise<unknown> => {
    const output = await realm.transaction((transaction) =>
      transaction.run(source, { fields: [], event: { kind: 'name-tree-boot' } }),
    );
    expect(output.error).toBeUndefined();
    return output.event.value;
  };
  const COUNT = 'globalThis.seen = (globalThis.seen || 0) + 1; event.value = globalThis.seen;';

  it('has globals of its own: what runs in it leaves the document’s realm as it was, and the other way round', async () => {
    await using booted = await boot();
    const own = booted.actions.scriptRealm!;
    expect(await answer(own, COUNT)).toBe(1);

    const scratch = booted.actions.createScratchScriptRealm!();
    // It starts as the document's realm started, and counts on its own.
    expect(await answer(scratch, COUNT)).toBe(1);
    expect(await answer(scratch, COUNT)).toBe(2);
    expect(await answer(own, COUNT)).toBe(2);

    // Each scratch realm is a new one, with the budget of the document's.
    const second = booted.actions.createScratchScriptRealm!();
    expect(await answer(second, COUNT)).toBe(1);
    expect(second.budget).toBe(own.budget);

    scratch.destroy();
    second.destroy();
    await expect(answer(scratch, COUNT)).rejects.toThrow('script host is disposed');
    // The document's realm outlives them.
    expect(await answer(own, COUNT)).toBe(3);
  });
});
