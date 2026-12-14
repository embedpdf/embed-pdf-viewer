/**
 * The armed stamp and its tool go together, on the real interaction plugin: arming switches to
 * the `stamp` tool, placing keeps the stamp armed, and disarming goes back to the tool that was
 * active at the arm (the default tool when that one is gone). Leaving the stamp tool for another
 * drops the stamp, and the tool picked stays. A tool with fixed stamp bytes shows them as its
 * ghost, as an armed stamp does, without arming anything.
 */
import {
  createTestCommandContext,
  createTestContext,
  withTemporaryInput,
} from '@embedpdf/core/testing';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import type { InteractionHostCapability } from '@embedpdf/plugin-interaction/contract/host';
import { describe, expect, it, vi } from 'vitest';

import { createAnnotationCommands } from '../../src/commands';
import { AnnotationToken, type AnnotationConfig } from '../../src/contract';
import { annotationHarness, PAGE } from '../harness';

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

/** The first bytes of a PNG `width` × `height`: as much as a sniff reads. */
const pngOf = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
};

/** Transfer a preview's buffer, as a layer posting it to a worker may: it detaches. */
const transferAway = (bytes: Uint8Array) =>
  structuredClone(bytes.buffer, { transfer: [bytes.buffer as ArrayBuffer] });

/** The annotation plugin, connected to the real hub (its tools registered on it). */
const connected = async (config?: AnnotationConfig) => {
  const interaction = interactionHub();
  const harness = annotationHarness({ interaction, ...(config ? { config } : {}) });
  await harness.load([]);
  harness.connectAll();
  const arm = () => harness.capability.stamps.arm({ source: pngOf(200, 100) });
  const tool = () => interaction.getActiveToolId();
  const armed = () => harness.capability.stamps.isArmed();
  return { harness, interaction, arm, tool, armed };
};

describe('the armed stamp and its tool', () => {
  it('arms on the stamp tool, stays armed while it places, and a disarm goes back to the pointer', async () => {
    const { harness, arm, tool, armed } = await connected();
    expect(tool()).toBe('pointer');

    await arm();
    expect(tool()).toBe('stamp');
    // The engine is still placing it: the stamp shows, and the arm stays.
    harness.create.mockReturnValueOnce(new Promise(() => {}));
    expect(harness.capability.placeArmedStamp(PAGE, { x: 300, y: 400 })).toBe(true);
    expect(armed()).toBe(true);
    expect(tool()).toBe('stamp');

    harness.capability.stamps.disarm();
    expect(armed()).toBe(false);
    expect(tool()).toBe('pointer');
  });

  it('goes back to the tool it was armed from, and a second arm keeps the first one’s', async () => {
    const { harness, interaction, arm, tool } = await connected();
    interaction.activateTool('ink');

    await arm();
    await arm();
    expect(tool()).toBe('stamp');

    harness.capability.stamps.disarm();
    expect(tool()).toBe('ink');
  });

  it('drops the stamp when another tool is picked, and that tool stays', async () => {
    const { harness, interaction, arm, tool, armed } = await connected();
    interaction.activateTool('ink');
    await arm();

    interaction.activateTool('note');
    expect(armed()).toBe(false);
    expect(tool()).toBe('note');
    // Nothing armed: a disarm now changes no tool.
    harness.capability.stamps.disarm();
    expect(tool()).toBe('note');
  });

  it('goes to the default tool when the tool it was armed from is gone', async () => {
    const { harness, interaction, arm, tool } = await connected();
    const unregister = interaction.registerTool({
      id: 'mine',
      cursor: 'default',
      enables: new Set(['annotation-edit']),
    });
    interaction.activateTool('mine');
    await arm();
    unregister();

    harness.capability.stamps.disarm();
    expect(tool()).toBe(interaction.getDefaultToolId());
  });

  it('keeps the stamp tool when it was already the tool at the arm', async () => {
    const { harness, interaction, arm, tool, armed } = await connected();
    interaction.activateTool('stamp');

    await arm();
    harness.capability.stamps.disarm();
    expect(armed()).toBe(false);
    expect(tool()).toBe('stamp');
  });
});

describe('Escape with a stamp armed', () => {
  const disarm = createAnnotationCommands().find((item) => item.id === 'annotation:disarm-stamp')!;

  it('puts the stamp away and goes back to the tool it was armed from, as a disarm does', async () => {
    const { harness, interaction, arm, tool, armed } = await connected();
    const context = createTestCommandContext(new Map([[AnnotationToken, harness.capability]]));
    interaction.activateTool('ink');
    // Nothing armed yet: the key isn't the command's.
    expect(disarm.enabled?.(context)).toBe(false);

    await arm();
    expect(tool()).toBe('stamp');
    expect(disarm.enabled?.(context)).toBe(true);
    void disarm.run?.(context);
    expect(armed()).toBe(false);
    expect(tool()).toBe('ink');
    // Put away: a second Escape is not the command's, and changes no tool.
    expect(disarm.enabled?.(context)).toBe(false);
  });

  it('takes the preview a sibling put in a box with it', async () => {
    const { harness, arm } = await connected();
    const annotation = harness.capability;
    const context = createTestCommandContext(new Map([[AnnotationToken, annotation]]));
    await arm();
    annotation.hoverGhostIn({
      page: PAGE,
      box: { x: 100, y: 200, width: 120, height: 60 },
      rot: 0,
    });
    expect(annotation.getImageGhost(PAGE)).not.toBeNull();
    void disarm.run?.(context);
    expect(annotation.getImageGhost(PAGE)).toBeNull();
  });
});

describe('the armed stamp’s preview in a box', () => {
  it('shows in the box a sibling gives it instead of at the pointer, until it gives the pointer back', async () => {
    const { harness, arm } = await connected();
    await arm();
    const annotation = harness.capability;
    annotation.hoverGhostAt('stamp', PAGE, { x: 300, y: 400 });
    const atPointer = annotation.getImageGhost(PAGE);
    expect(atPointer).not.toBeNull();

    const field = { page: PAGE, box: { x: 100, y: 200, width: 120, height: 60 }, rot: 90 };
    annotation.hoverGhostIn(field);
    expect(annotation.getImageGhost(PAGE)).toEqual({
      ...field,
      opacity: atPointer!.opacity,
      preview: atPointer!.preview,
    });
    // The same place: the same ghost, so nothing paints again.
    expect(annotation.getImageGhost(PAGE)).toBe(annotation.getImageGhost(PAGE));

    annotation.hoverGhostIn(null);
    expect(annotation.getImageGhost(PAGE)).toEqual(atPointer);
  });

  it('shows the stamp armed now when a sibling gives the same place again', async () => {
    const { harness } = await connected();
    const annotation = harness.capability;
    // The same aspect fits the same box, so the sibling keeps its place object.
    const second = pngOf(400, 200);
    const field = { page: PAGE, box: { x: 100, y: 200, width: 120, height: 60 }, rot: 0 };

    await annotation.stamps.arm({ source: pngOf(200, 100) });
    annotation.hoverGhostIn(field);
    const first = annotation.getImageGhost(PAGE)!;
    await annotation.stamps.arm({ source: second });
    annotation.hoverGhostIn(field);

    const ghost = annotation.getImageGhost(PAGE)!;
    expect(ghost).not.toBe(first);
    expect(ghost.preview).not.toBe(first.preview);
    expect((await ghost.preview?.(200))?.bytes).toEqual(second);
  });

  it('says what it goes into while a sibling names it, and not at the pointer', async () => {
    const { harness, arm } = await connected();
    await arm();
    const annotation = harness.capability;
    const widget = { kind: 'objectNumber', page: PAGE, objectNumber: 9 } as const;
    const box = { x: 100, y: 200, width: 120, height: 60 };

    annotation.hoverGhostIn({ page: PAGE, box, rot: 0, into: widget });
    expect(annotation.getImageGhost(PAGE)?.into).toBe(widget);

    // A place that names nothing: a ghost in a box, over nothing in particular.
    annotation.hoverGhostIn({ page: PAGE, box, rot: 0 });
    expect(annotation.getImageGhost(PAGE)).not.toBeNull();
    expect(annotation.getImageGhost(PAGE)?.into).toBeUndefined();

    // Back at the pointer, it goes into nothing.
    annotation.hoverGhostIn({ page: PAGE, box, rot: 0, into: widget });
    annotation.hoverGhostIn(null);
    annotation.hoverGhostAt('stamp', PAGE, { x: 300, y: 400 });
    expect(annotation.getImageGhost(PAGE)).not.toBeNull();
    expect(annotation.getImageGhost(PAGE)?.into).toBeUndefined();
  });

  it('goes with a disarm and with a tool change', async () => {
    const { harness, interaction, arm } = await connected();
    const annotation = harness.capability;
    const field = { page: PAGE, box: { x: 100, y: 200, width: 120, height: 60 }, rot: 0 };

    await arm();
    annotation.hoverGhostIn(field);
    expect(annotation.getImageGhost(PAGE)).not.toBeNull();
    annotation.stamps.disarm();
    await arm();
    expect(annotation.getImageGhost(PAGE)).toBeNull();

    annotation.hoverGhostIn(field);
    expect(annotation.getImageGhost(PAGE)).not.toBeNull();
    interaction.activateTool('ink');
    await arm();
    expect(annotation.getImageGhost(PAGE)).toBeNull();
  });
});

describe('a tool with fixed stamp bytes', () => {
  const png = pngOf(200, 100);
  const approved = {
    id: 'approved',
    extends: 'stamp',
    ghost: { opacity: 0.4 },
    source: { kind: 'bytes', source: png },
  } as const;

  /** Hover the tool at a point; its ghost shows once the tool's bytes are read. */
  const hovered = async (
    harness: Awaited<ReturnType<typeof connected>>['harness'],
    point = { x: 300, y: 400 },
  ) => {
    harness.capability.hoverGhostAt('approved', PAGE, point);
    await vi.waitFor(() => expect(harness.capability.getImageGhost(PAGE)).not.toBeNull());
    return harness.capability.getImageGhost(PAGE)!;
  };

  it('shows them as its ghost, without arming them, in the box its click places them in', async () => {
    const { harness, interaction } = await connected();
    const annotation = harness.capability;
    annotation.tools.register(approved);
    interaction.activateTool('approved');

    const ghost = await hovered(harness);
    expect(ghost).toMatchObject({
      page: PAGE,
      box: { x: 200, y: 350, width: 200, height: 100 },
      rot: 0,
      opacity: 0.4,
    });
    expect(await ghost.preview?.(200)).toEqual({ bytes: png, mimeType: 'image/png' });
    expect(annotation.stamps.isArmed()).toBe(false);
    // A stamp's ghost is its image: no drawn ghost beside it.
    const drawn = annotation.listPageItems(PAGE).find((item) => item.id === 'tool-ghost');
    expect(drawn).toBeUndefined();

    harness.create.mockReturnValueOnce(new Promise(() => {}));
    expect(annotation.requestStampAt(PAGE, { x: 300, y: 400 })).toBe(true);
    await vi.waitFor(() => expect(harness.create).toHaveBeenCalledTimes(1));
    expect(harness.create.mock.calls[0]![0]).toMatchObject({ subtype: 'stamp', box: ghost.box });
  });

  it('keeps one image while the pointer moves, so a layer loads it once', async () => {
    const { harness, interaction } = await connected();
    harness.capability.tools.register(approved);
    interaction.activateTool('approved');

    const first = await hovered(harness);
    const second = await hovered(harness, { x: 320, y: 420 });
    expect(second).not.toBe(first);
    expect(second.box).toMatchObject({ x: 220, y: 370 });
    expect(second.preview).toBe(first.preview);
  });

  it('shows the ghost of a tool from the `tools` setting', async () => {
    const { harness, interaction } = await connected({ tools: [approved] });
    interaction.activateTool('approved');
    expect((await hovered(harness)).box).toEqual({ x: 200, y: 350, width: 200, height: 100 });
  });

  it('shows nothing for bytes that are not a picture, and says so once', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { harness, interaction } = await connected();
      const annotation = harness.capability;
      annotation.tools.register({
        id: 'broken',
        extends: 'stamp',
        ghost: true,
        source: { kind: 'bytes', source: new Uint8Array([1, 2, 3]) },
      });
      interaction.activateTool('broken');

      annotation.hoverGhostAt('broken', PAGE, { x: 300, y: 400 });
      annotation.hoverGhostAt('broken', PAGE, { x: 310, y: 400 });
      await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1));
      expect(error.mock.calls[0]).toEqual([
        '[annotation]',
        'a stamp must be PNG, JPEG, or one-page PDF bytes',
      ]);
      expect(annotation.getImageGhost(PAGE)).toBeNull();

      expect(annotation.requestStampAt(PAGE, { x: 300, y: 400 })).toBe(true);
      await harness.ctx.changes.whenSettled();
      expect(harness.create).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(1);
    } finally {
      error.mockRestore();
    }
  });

  it('the stamp tool, which asks for its bytes, shows no ghost until a stamp is armed', async () => {
    const { harness, interaction, arm } = await connected();
    const annotation = harness.capability;
    interaction.activateTool('stamp');
    annotation.hoverGhostAt('stamp', PAGE, { x: 300, y: 400 });
    await Promise.resolve();
    expect(annotation.getImageGhost(PAGE)).toBeNull();

    await arm();
    annotation.hoverGhostAt('stamp', PAGE, { x: 300, y: 400 });
    expect(annotation.getImageGhost(PAGE)).not.toBeNull();
  });
});

describe('the bytes a stamp places', () => {
  /** Rewrite a PNG header in place: the caller reuses its buffer for another picture. */
  const reuse = (buffer: Uint8Array, width: number, height: number) => {
    const view = new DataView(buffer.buffer, buffer.byteOffset);
    view.setUint32(16, width);
    view.setUint32(20, height);
  };
  /** What the first create sent the engine: its box and its picture. */
  const created = async (harness: Awaited<ReturnType<typeof connected>>['harness']) => {
    await vi.waitFor(() => expect(harness.create).toHaveBeenCalledTimes(1));
    const [draft, options] = harness.create.mock.calls[0]! as [
      { box: { width: number; height: number } },
      { resources: { appearance: Uint8Array } },
    ];
    return { box: draft.box, bytes: options.resources.appearance };
  };

  it('a tool places the bytes its ghost showed, though the caller reuses its buffer', async () => {
    const { harness, interaction } = await connected();
    const annotation = harness.capability;
    const buffer = pngOf(120, 60);
    annotation.tools.register({
      id: 'approved',
      extends: 'stamp',
      ghost: true,
      source: { kind: 'bytes', source: buffer },
    });
    interaction.activateTool('approved');
    annotation.hoverGhostAt('approved', PAGE, { x: 300, y: 400 });
    await vi.waitFor(() => expect(annotation.getImageGhost(PAGE)).not.toBeNull());

    reuse(buffer, 60, 120);
    harness.create.mockReturnValueOnce(new Promise(() => {}));
    annotation.requestStampAt(PAGE, { x: 300, y: 400 });

    const { box, bytes } = await created(harness);
    expect(box).toMatchObject({ width: 120, height: 60 });
    expect(bytes).toEqual(pngOf(120, 60));
  });

  it('an armed stamp places the bytes it was armed with, though the caller reuses its buffer', async () => {
    const { harness } = await connected();
    const buffer = pngOf(120, 60);
    await harness.capability.stamps.arm({ source: buffer });

    reuse(buffer, 60, 120);
    harness.create.mockReturnValueOnce(new Promise(() => {}));
    harness.capability.placeArmedStamp(PAGE, { x: 300, y: 400 });

    const { box, bytes } = await created(harness);
    expect(box).toMatchObject({ width: 120, height: 60 });
    expect(bytes).toEqual(pngOf(120, 60));
  });

  it('a tool places its bytes though its preview’s buffer was transferred away', async () => {
    const { harness, interaction } = await connected();
    const annotation = harness.capability;
    annotation.tools.register({
      id: 'approved',
      extends: 'stamp',
      ghost: true,
      source: { kind: 'bytes', source: pngOf(120, 60) },
    });
    interaction.activateTool('approved');
    annotation.hoverGhostAt('approved', PAGE, { x: 300, y: 400 });
    await vi.waitFor(() => expect(annotation.getImageGhost(PAGE)).not.toBeNull());
    transferAway((await annotation.getImageGhost(PAGE)!.preview!(200))!.bytes);

    harness.create.mockReturnValueOnce(new Promise(() => {}));
    annotation.requestStampAt(PAGE, { x: 300, y: 400 });

    expect((await created(harness)).bytes).toEqual(pngOf(120, 60));
  });

  it('an armed stamp places its bytes though its preview’s buffer was transferred away', async () => {
    const { harness } = await connected();
    const annotation = harness.capability;
    await annotation.stamps.arm({ source: pngOf(120, 60) });
    annotation.hoverGhostAt('stamp', PAGE, { x: 300, y: 400 });
    transferAway((await annotation.getImageGhost(PAGE)!.preview!(200))!.bytes);

    harness.create.mockReturnValueOnce(new Promise(() => {}));
    annotation.placeArmedStamp(PAGE, { x: 300, y: 400 });

    expect((await created(harness)).bytes).toEqual(pngOf(120, 60));
  });
});

describe('a preview asked for again after its buffer was transferred', () => {
  it('a raster stamp’s preview is whole again', async () => {
    const { harness } = await connected();
    const annotation = harness.capability;
    await annotation.stamps.arm({ source: pngOf(120, 60) });
    annotation.hoverGhostAt('stamp', PAGE, { x: 300, y: 400 });
    const preview = annotation.getImageGhost(PAGE)!.preview!;

    transferAway((await preview(200))!.bytes);

    expect((await preview(200))!.bytes).toEqual(pngOf(120, 60));
    expect((await preview(800))!.bytes).toEqual(pngOf(120, 60));
  });

  it('a preview function’s render is whole again, and still rendered once per size class', async () => {
    const { harness } = await connected();
    const annotation = harness.capability;
    const render = vi.fn(async () => ({ bytes: pngOf(120, 60), mimeType: 'image/png' }));
    await withTemporaryInput({ source: pngOf(120, 60), preview: render }, (input) =>
      annotation.stamps.arm(input),
    );
    annotation.hoverGhostAt('stamp', PAGE, { x: 300, y: 400 });
    const preview = annotation.getImageGhost(PAGE)!.preview!;

    transferAway((await preview(200))!.bytes);

    expect((await preview(210))!.bytes).toEqual(pngOf(120, 60));
    expect(render).toHaveBeenCalledTimes(1);
  });
});
