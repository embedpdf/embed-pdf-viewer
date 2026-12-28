import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { createKernel } from '@embedpdf/core';
import { createQuickJsSandbox } from '@embedpdf/core-js-sandbox';
import { createLocalEngine } from '@embedpdf/engine';
import type { AnnotationRef } from '@embedpdf/engine-core/runtime';
import { actionsPlugin, ActionsToken } from '@embedpdf/plugin-actions';
import type {
  ActionDiagnostic,
  ActionsConfig,
  ActionSubmitRequest,
} from '@embedpdf/plugin-actions';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import { interactionPlugin } from '@embedpdf/plugin-interaction';

import type { FormSubmittedEvent } from '../src/contract';
import { formPlugin } from '../src/form.plugin';
import { FormToken } from '../src/host-contract';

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
  'action_submit_form.pdf',
);

/**
 * Form submission on a real engine: SubmitForm buttons (and a scripted
 * doc.submitForm) resolve ISO-exact datasets through the form resolver, fire
 * the form's `onSubmitted`, and land in the embedder handler when the app
 * installed one. Nothing auto-networks; when nobody takes the answers the node
 * blocks with a named diagnostic.
 */
async function boot(config: ActionsConfig = {}) {
  const engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  const kernel = createKernel({
    engine,
    plugins: [
      interactionPlugin(),
      actionsPlugin({
        openSequence: 'off',
        javascript: {
          enabled: true,
          sandboxFactory: createQuickJsSandbox,
          now: () => Date.UTC(2026, 6, 15, 9, 30, 0),
          utcOffsetMinutes: () => 0,
          randomSeed: () => 7,
        },
        ...config,
      }),
      annotationPlugin(),
      formPlugin(),
    ],
  });
  const bytes = new Uint8Array(await readFile(fixturePath));
  await kernel.documents.open({ kind: 'bytes', id: 'submit-form', bytes });
  const form = kernel.capability(FormToken);
  const actions = kernel.capability(ActionsToken);
  await form.refresh();
  const fieldOf = (name: string) => {
    const field = form.getSnapshot()?.fields.find((candidate) => candidate.name === name);
    if (!field) throw new Error(`field '${name}' is missing`);
    return field;
  };
  const widgetRefOf = (name: string): AnnotationRef => {
    const widget = fieldOf(name).widgets[0]!;
    return {
      kind: 'objectNumber',
      page: widget.page!,
      objectNumber: widget.objectNumber,
    };
  };
  const press = (name: string) => form.activateWidget(widgetRefOf(name));
  const requests: ActionSubmitRequest[] = [];
  // Every run's diagnostics, with their messages, as its result lists them.
  const diagnostics: ActionDiagnostic[] = [];
  actions.onExecuted(({ result }) => diagnostics.push(...result.diagnostics));
  return {
    form,
    actions,
    press,
    requests,
    diagnostics,
    installHandler: () => actions.setSubmitHandler((request) => void requests.push(request)),
    async [Symbol.asyncDispose]() {
      await kernel.destroy();
      await engine.destroy();
    },
  };
}

describe('the Phase-4 submit gate: ISO-exact datasets to the embedder handler', () => {
  it('btnParent: an included parent NAME submits its descendants (Table 239)', async () => {
    await using harness = await boot();
    harness.installHandler();
    await harness.press('btnParent');
    expect(harness.requests).toHaveLength(1);
    const request = harness.requests[0]!;
    expect(request).toMatchObject({
      url: 'https://home.test/parent',
      format: 'fdf',
      method: 'post',
      origin: 'user',
    });
    expect(request.entries).toEqual([
      { name: 'parent.c1', value: 'child-one' },
      { name: 'parent.c2', value: 'child-two' },
    ]);
  });

  it('btnAll: /Fields absent submits everything eligible — NoExport and push-buttons out, name-only entries in', async () => {
    await using harness = await boot();
    harness.installHandler();
    await harness.press('btnAll');
    const request = harness.requests[0]!;
    // Flags 2 = IncludeNoValueFields: the valueless field submits by name.
    expect(request.entries).toEqual([
      { name: 'parent.c1', value: 'child-one' },
      { name: 'parent.c2', value: 'child-two' },
      { name: 'empty', value: null },
      { name: 'plain', value: 'visible' },
    ]);
    // Implicit sweeps stay quiet — the ISO defaults are not diagnostic noise.
    expect(
      harness.diagnostics.filter((diagnostic) => diagnostic.code === 'submit-entry-unsupported'),
    ).toHaveLength(0);
  });

  it('btnVeto: NoExport beats an explicit include; an explicit push-button is diagnosed', async () => {
    await using harness = await boot();
    harness.installHandler();
    await harness.press('btnVeto');
    const request = harness.requests[0]!;
    expect(request.entries).toEqual([{ name: 'plain', value: 'visible' }]);
    const unsupported = harness.diagnostics.filter(
      (diagnostic) => diagnostic.code === 'submit-entry-unsupported',
    );
    expect(unsupported.some((diagnostic) => /NoExport/.test(diagnostic.message))).toBe(true);
    expect(unsupported.some((diagnostic) => /pushbutton/.test(diagnostic.message))).toBe(true);
  });

  it('btnJs: doc.submitForm({...}) rides the SAME pipeline with include-mode names', async () => {
    await using harness = await boot();
    harness.installHandler();
    await harness.press('btnJs');
    expect(harness.requests).toHaveLength(1);
    const request = harness.requests[0]!;
    expect(request).toMatchObject({ url: 'https://home.test/js', format: 'xfdf' });
    expect(request.entries).toEqual([{ name: 'plain', value: 'visible' }]);
  });

  it('nobody takes it: the node blocks with no-submit-sink — nothing ever leaves the viewer', async () => {
    await using harness = await boot();
    await harness.press('btnParent');
    expect(harness.requests).toHaveLength(0);
    expect(harness.diagnostics.some((diagnostic) => diagnostic.code === 'no-submit-sink')).toBe(
      true,
    );
  });
});

describe('onSubmitted', () => {
  /** The events a listener gets, and what stops it listening. */
  const listen = (form: Awaited<ReturnType<typeof boot>>['form']) => {
    const submitted: FormSubmittedEvent[] = [];
    return { submitted, stop: form.onSubmitted((event) => void submitted.push(event)) };
  };

  it('gives the answers and what the PDF asks for, from a button and from a script', async () => {
    await using harness = await boot();
    const { submitted } = listen(harness.form);
    await harness.press('btnParent');
    await harness.press('btnJs');
    expect(submitted).toEqual([
      {
        entries: [
          { name: 'parent.c1', value: 'child-one' },
          { name: 'parent.c2', value: 'child-two' },
        ],
        url: 'https://home.test/parent',
        method: 'post',
        format: 'fdf',
      },
      {
        entries: [{ name: 'plain', value: 'visible' }],
        url: 'https://home.test/js',
        method: 'post',
        format: 'xfdf',
      },
    ]);
    expect(harness.diagnostics.map(({ code }) => code)).not.toContain('no-submit-sink');
  });

  it('is enough on its own, and nobody took the submit once the last listener left', async () => {
    await using harness = await boot();
    const { submitted, stop } = listen(harness.form);
    await harness.press('btnParent');
    expect(harness.diagnostics).toEqual([]);
    stop();
    await harness.press('btnParent');
    expect(submitted).toHaveLength(1);
    expect(harness.diagnostics.map(({ code }) => code)).toEqual(['no-submit-sink']);
  });

  it('fires as well when the app installed a submit handler, which still gets them', async () => {
    await using harness = await boot();
    const { submitted } = listen(harness.form);
    harness.installHandler();
    await harness.press('btnParent');
    expect(submitted).toHaveLength(1);
    expect(harness.requests).toHaveLength(1);
    expect(submitted[0]!.entries).toEqual(harness.requests[0]!.entries);
  });

  it("doesn't fire for a submit the policy refuses", async () => {
    await using harness = await boot({ policy: { 'submit-form': { user: 'block' } } });
    const { submitted } = listen(harness.form);
    const statuses: string[] = [];
    harness.actions.onExecuted(({ result }) =>
      statuses.push(...result.nodes.map(({ status }) => status)),
    );
    await harness.press('btnParent');
    expect(submitted).toEqual([]);
    expect(statuses).toEqual(['blocked']);
  });
});
