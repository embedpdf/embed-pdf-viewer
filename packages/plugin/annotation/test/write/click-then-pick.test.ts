/**
 * The tools that ask for a file after the click: `stamp` (and tools made from it) and
 * `attachment`. They ask the viewer, which knows the app's `pickFile` and the browser's dialog, and
 * tell it what the file is for, which tool asks and where the click was. A document's own provider
 * (`setFilePickerProvider`) goes first, and a `null` one turns the tools off. The file lands where
 * the click was, unless the user switched to another tool meanwhile.
 */
import type { PlatformCapability } from '@embedpdf/core';
import { createTestContext } from '@embedpdf/core/testing';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import type { InteractionHostCapability } from '@embedpdf/plugin-interaction/contract/host';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FilePickerProvider } from '../../src/contract';
import { annotationHarness, PAGE } from '../harness';

type AskViewer = PlatformCapability['pickFile'];

/** The real interaction plugin, built on a context of its own as the kernel builds it. */
const interactionHub = (): InteractionHostCapability => {
  const definition = interactionPlugin();
  const ctx = createTestContext({
    id: 'interaction',
    state: (definition.state as () => unknown)(),
    settings: definition.settings,
  });
  return ctx.connect(definition.create(ctx as never)) as InteractionHostCapability;
};

/** A PNG `width` × `height`: as much of one as a sniff reads. */
const pngOf = (width: number, height: number) => {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new File([bytes], 'approved.png', { type: 'image/png' });
};
const costs = () => new File(['a,b'], 'costs.csv', { type: 'text/csv' });

const AT = { x: 300, y: 400 };

/** The plugin on the real hub, with `tool` active, and a viewer that answers with `pickFile`. */
const withTool = async (tool: string, pickFile: AskViewer) => {
  const interaction = interactionHub();
  const harness = annotationHarness({
    interaction,
    pickFile,
    config: {
      tools: [{ id: 'image', extends: 'stamp', source: { kind: 'prompt', accept: 'image/png' } }],
    },
  });
  await harness.load([]);
  harness.connectAll();
  // The engine is still placing it: what matters is what it was asked.
  harness.create.mockReturnValue(new Promise(() => {}));
  interaction.activateTool(tool);
  const clickPage = () => harness.capability.placeAt(PAGE, AT);
  return { harness, interaction, clickPage };
};

/** Every promise that is already settled has had its turn. */
const settled = () => new Promise((done) => setTimeout(done, 0));

afterEach(() => vi.restoreAllMocks());

describe('a tool that asks for its file after the click', () => {
  it.each([
    ['stamp', 'stamp', 'image/png,image/jpeg,application/pdf'],
    ['image', 'stamp', 'image/png'],
    ['attachment', 'attachment', undefined],
  ])('asks the viewer: the %s tool for a file of kind %s', async (tool, kind, accept) => {
    const pickFile = vi.fn<AskViewer>(async () => null);
    const { clickPage, harness } = await withTool(tool, pickFile);

    expect(clickPage()).toBe(true);
    // During the click, so a browser lets the dialog open.
    expect(pickFile.mock.calls).toEqual([
      [{ kind, accept, tool: { id: tool, page: PAGE, point: AT } }],
    ]);
    await settled();
    expect(harness.create).not.toHaveBeenCalled();
  });

  it('puts the picture, or the file, where the click was', async () => {
    const stamp = await withTool('stamp', async () => pngOf(200, 100));
    stamp.clickPage();
    await vi.waitFor(() => expect(stamp.harness.create).toHaveBeenCalledTimes(1));
    expect(stamp.harness.create.mock.calls[0]![0]).toMatchObject({ subtype: 'stamp' });

    const attachment = await withTool('attachment', async () => costs());
    attachment.clickPage();
    await vi.waitFor(() => expect(attachment.harness.create).toHaveBeenCalledTimes(1));
    expect(attachment.harness.create.mock.calls[0]![0]).toMatchObject({
      subtype: 'file-attachment',
    });
  });

  it.each([
    ['another tool was picked', ['ink'], 0],
    ['another tool was picked, and this one again', ['ink', 'stamp'], 0],
    ['this tool was picked again', ['stamp'], 1],
  ])('places a file that comes after %s: %j, %i times', async (_when, picked, times) => {
    let answer!: (file: File) => void;
    const { clickPage, harness, interaction } = await withTool(
      'stamp',
      () => new Promise((resolve) => (answer = resolve)),
    );
    clickPage();
    for (const tool of picked) interaction.activateTool(tool);
    answer(pngOf(200, 100));
    await settled();
    expect(harness.create).toHaveBeenCalledTimes(times);
  });

  it('says in the console when picking failed, and works again at the next click', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('the drive is offline');
    const pickFile = vi.fn<AskViewer>().mockRejectedValueOnce(failure).mockResolvedValue(costs());
    const { clickPage, harness } = await withTool('attachment', pickFile);

    clickPage();
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith(expect.any(String), failure));
    expect(harness.create).not.toHaveBeenCalled();
    clickPage();
    await vi.waitFor(() => expect(harness.create).toHaveBeenCalledTimes(1));
  });
});

describe('a document’s own provider', () => {
  it('goes before the viewer’s, and the viewer’s is back once it is removed', async () => {
    const pickFile = vi.fn<AskViewer>(async () => null);
    const provider = vi.fn<FilePickerProvider>(async () => null);
    const { clickPage, harness } = await withTool('stamp', pickFile);

    const remove = harness.capability.setFilePickerProvider(provider);
    expect(clickPage()).toBe(true);
    expect(provider).toHaveBeenCalledWith({
      toolId: 'stamp',
      subtype: 'stamp',
      accept: 'image/png,image/jpeg,application/pdf',
      page: PAGE,
      point: AT,
    });
    expect(pickFile).not.toHaveBeenCalled();

    remove();
    clickPage();
    expect(provider).toHaveBeenCalledTimes(1);
    expect(pickFile).toHaveBeenCalledTimes(1);
  });

  it('turns the tools off when it is null: the click goes to whatever is under it', async () => {
    const pickFile = vi.fn<AskViewer>(async () => null);
    const { clickPage, harness } = await withTool('attachment', pickFile);

    const remove = harness.capability.setFilePickerProvider(null);
    expect(clickPage()).toBe(false);
    expect(pickFile).not.toHaveBeenCalled();
    remove();
    expect(clickPage()).toBe(true);
  });

  it('removes only itself: one set after it stays', async () => {
    const pickFile = vi.fn<AskViewer>(async () => null);
    const second = vi.fn<FilePickerProvider>(async () => null);
    const { clickPage, harness } = await withTool('stamp', pickFile);

    const removeFirst = harness.capability.setFilePickerProvider(second);
    // The same function again, from another component: each install is its own.
    harness.capability.setFilePickerProvider(second);
    removeFirst();
    clickPage();
    expect(second).toHaveBeenCalledTimes(1);
    expect(pickFile).not.toHaveBeenCalled();
  });
});
