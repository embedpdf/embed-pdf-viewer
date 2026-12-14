import { snapshotInput, PluginError, type OperationOptions } from '@embedpdf/core';
import {
  fitStampBox,
  type Id,
  type ModelAnnotation,
  type Rect,
  type Point,
} from '@embedpdf/core-annotation';
import {
  resolveBinarySource,
  sniffBinaryMetadata,
  toPageRef,
  type Annotation,
  type BinarySource,
  type PageRef,
} from '@embedpdf/engine-core/runtime';
import { InteractionToken } from '@embedpdf/plugin-interaction/contract';

import {
  type ArmedStampPreview,
  type StampInput,
  type StampPlacement,
  type StampPreviewProvider,
} from '../contract';
import type { ArmedStampInfo } from '../contract';
import { previewBucket } from '../host-contract';
import { setGhostAt, setGhostIn } from '../model';
import type { AnnotationContext, AnnotationServices } from '../services';
import type { Applied } from '../services/store';
import { appliedAnnotationOf } from './outcomes';
import { ARMED_STAMP_TOOL_ID, type ResolvedTool } from '../tools/definitions';

/** Bytes that aren't a picture a stamp can show. */
const notAPicture = (): PluginError =>
  new PluginError(
    'invalid-input',
    'annotation',
    'a stamp must be PNG, JPEG, or one-page PDF bytes',
  );

/**
 * Stamp bytes read for a click: the bytes it places, plus the PDF-point
 * placement size (derived from the sniffed intrinsic aspect). Transient tool
 * state, deliberately not in the model: it is never rendered, never synced,
 * and dies with the tool. `preview` is the browser-paintable render for the
 * hover ghost, and the look of each stamp it places until the engine's
 * picture of it exists.
 */
interface StampPayload {
  /**
   * The bytes as they were read: the size and the preview come from them, so
   * the click places them, not the caller's source, which may have changed since.
   */
  bytes: Uint8Array;
  /** The desired placement size (PDF points, pre page-clamp). */
  width: number;
  height: number;
  /** Resolution-aware ghost source, one render per bucket; null = no ghost. */
  preview: StampPreviewProvider | null;
}

/** The armed payload: the bytes `stamps.arm()` read, and the stamp's identity. */
interface ArmedStamp extends StampPayload {
  name?: string;
  subject?: string;
}

/**
 * A preview as a request gets it: bytes of its own. Whoever asks may keep or
 * transfer them (a layer posting them to a worker), so the bytes kept here are
 * never handed out: a transfer changes no later request, and not the bytes a
 * click places, which a raster stamp's preview shares a buffer with.
 */
const ownedCopy = (preview: ArmedStampPreview): ArmedStampPreview => ({
  ...preview,
  bytes: preview.bytes.slice(),
});

/** Fixed bytes as a provider: the same image at every size, a copy per request. */
const fixedPreview = (bytes: Uint8Array, mimeType?: string): StampPreviewProvider => {
  const preview: ArmedStampPreview = { bytes, ...(mimeType ? { mimeType } : {}) };
  return async () => ownedCopy(preview);
};

/**
 * `provider`, asked once per size bucket (`previewBucket`): a zoom asks for
 * no new render inside a bucket, and each request gets a copy of the bucket's
 * render. A render that fails is logged, and is none.
 */
const cachedPreview = (provider: StampPreviewProvider): StampPreviewProvider => {
  const renders = new Map<number, Promise<ArmedStampPreview | null>>();
  return (devicePixelWidth) => {
    const bucket = previewBucket(devicePixelWidth);
    let render = renders.get(bucket);
    if (!render) {
      render = provider(bucket).catch((error) => {
        console.error('[annotation] stamp preview failed:', error);
        return null;
      });
      renders.set(bucket, render);
    }
    return render.then((preview) => preview && ownedCopy(preview));
  };
};

/**
 * What a stamp source looks like on this device, before the engine draws
 * it: an explicit `preview` (the only way for PDF sources: browsers can't
 * paint those), else a raster source's own bytes. `null`: no look.
 */
async function previewOf(
  input: Pick<StampInput, 'preview'>,
  bytes: ArrayBuffer,
  mimeType: string,
): Promise<StampPreviewProvider | null> {
  if (typeof input.preview === 'function') return cachedPreview(input.preview);
  if (input.preview) {
    const resolved = await resolveBinarySource(input.preview);
    return fixedPreview(new Uint8Array(resolved.bytes), resolved.mimeType);
  }
  return mimeType === 'application/pdf' ? null : fixedPreview(new Uint8Array(bytes), mimeType);
}

/**
 * The desired stamp size (PDF points) from sniffed bytes: the image's
 * Intrinsic pixel dimensions taken 1:1 as points (keep the
 * artwork's own size, then clamp to the page at placement). A `targetWidth`
 * override scales to that width, aspect preserved. Vector (PDF) stamps carry
 * no sniffable dimensions — a caller-supplied `intrinsic` override (a stamp
 * library knows its page size) keeps the true aspect; without one they fall
 * back to a square target.
 */
const desiredStampSize = (
  meta: NonNullable<ReturnType<typeof sniffBinaryMetadata>>,
  targetWidth?: number,
  intrinsicOverride?: { width: number; height: number },
): { width: number; height: number } => {
  const intrinsic =
    intrinsicOverride && intrinsicOverride.width > 0 && intrinsicOverride.height > 0
      ? intrinsicOverride
      : 'width' in meta && meta.width > 0
        ? { width: meta.width, height: meta.height }
        : { width: targetWidth ?? 150, height: targetWidth ?? 150 };
  if (targetWidth === undefined) return intrinsic;
  return { width: targetWidth, height: targetWidth * (intrinsic.height / intrinsic.width) };
};

/** A stamp source read at its own size, or `null` for bytes that aren't a picture (logged). */
async function readStampSource(source: BinarySource): Promise<StampPayload | null> {
  const resolved = await resolveBinarySource(source);
  const meta = sniffBinaryMetadata(resolved.bytes);
  if (!meta) {
    console.error('[annotation]', notAPicture().message);
    return null;
  }
  const preview = await previewOf({}, resolved.bytes, meta.mimeType);
  return { bytes: new Uint8Array(resolved.bytes), ...desiredStampSize(meta), preview };
}

/** What a tool without fixed bytes reads: nothing. */
const NO_STAMP: Promise<StampPayload | null> = Promise.resolve(null);

/**
 * Stamps: arming a payload for the next click, and the one engine write
 * both the armed and the click-to-place paths funnel through.
 */
export function createStamps(
  ctx: Pick<
    AnnotationContext,
    'doc' | 'state' | 'notify' | 'tryGet' | 'pageOf' | 'assertAllowed' | 'cancellable'
  >,
  {
    store,
    geometry,
    tools,
    filePicker,
    afterCreate,
  }: Pick<AnnotationServices, 'store' | 'geometry' | 'tools' | 'filePicker' | 'afterCreate'>,
) {
  let armed: ArmedStamp | null = null;
  /**
   * The look of each stamp this session placed whose create the engine
   * hasn't answered: the preview it was placed with. The engine's picture
   * replaces it (read/render.ts).
   */
  const looks = new Map<Id, StampPreviewProvider>();

  /** What a stamp looks like before the engine's picture of it exists; `null` once it does. */
  const lookOf = (record: ModelAnnotation): StampPreviewProvider | null => {
    if (record.unconfirmed) return looks.get(record.id) ?? null;
    looks.delete(record.id);
    return null;
  };

  /** The reads of the tools' fixed bytes (`{ kind: 'bytes' }`), one per source. */
  const toolReads = new WeakMap<BinarySource, Promise<StampPayload | null>>();
  /** What those reads gave, once they are done. */
  const toolStamps = new WeakMap<BinarySource, StampPayload | null>();

  /**
   * Read a tool's fixed bytes as arming reads them, once per source: its click
   * places them and its ghost shows them. Readers wake when the read is done.
   * Resolves `null` for a tool without fixed bytes, and for bytes that aren't
   * a picture; a source that fails to load is read again at the next ask.
   */
  const readToolStamp = (tool: ResolvedTool): Promise<StampPayload | null> => {
    const spec = tool.source;
    if (spec?.kind !== 'bytes') return NO_STAMP;
    const { source } = spec;
    let read = toolReads.get(source);
    if (!read) {
      read = readStampSource(source).then(
        (stamp) => {
          toolStamps.set(source, stamp);
          ctx.notify();
          return stamp;
        },
        (error: unknown) => {
          toolReads.delete(source);
          console.error('[annotation] stamp bytes could not be read:', error);
          return null;
        },
      );
      toolReads.set(source, read);
    }
    return read;
  };

  /**
   * The stamp a click with `tool` places, as far as it is known now: the armed
   * one, else the tool's fixed bytes once {@link readToolStamp} has read them.
   * `null` while they are read, and for a tool whose click asks for its bytes.
   */
  const clickStamp = (tool: ResolvedTool): StampPayload | null => {
    if (armed) return armed;
    const spec = tool.source;
    return spec?.kind === 'bytes' ? (toolStamps.get(spec.source) ?? null) : null;
  };

  /** The public face of the armed payload: a new object on every arm, null when disarmed. */
  let armedInfo: ArmedStampInfo | null = null;
  /**
   * The tool that was active when the stamp was armed, kept while it stays armed (a second arm
   * keeps the first one's): disarming goes back to it.
   */
  let toolBefore: string | null = null;
  /** A new or dropped payload invalidates the ghost drawn for the old one, and wakes readers. */
  const armChanged = (): void => {
    ctx.state.update(setGhostAt, null);
    ctx.state.update(setGhostIn, null);
    ctx.notify();
  };

  const captureStamp = (input: StampInput, operation: string): StampInput => {
    if (typeof input.preview !== 'function') return snapshotInput(input, 'annotation', operation);
    const { preview, ...data } = input;
    return { ...snapshotInput(data, 'annotation', operation), preview };
  };

  const armStamp = async (input: StampInput, options: OperationOptions = {}): Promise<void> => {
    input = captureStamp(input, 'annotation.stamps.arm');
    // Resolve + sniff up front: a bad payload fails here (at the button),
    // not at the click. The click places the bytes read here, which its size
    // and preview come from.
    const resolved = await ctx.cancellable(options.signal, resolveBinarySource(input.source));
    const meta = sniffBinaryMetadata(resolved.bytes);
    if (!meta) throw notAPicture();
    const preview = await previewOf(input, resolved.bytes, meta.mimeType);
    armed = {
      bytes: new Uint8Array(resolved.bytes),
      ...desiredStampSize(meta, input.targetWidth, input.intrinsicSize),
      preview,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.subject !== undefined ? { subject: input.subject } : {}),
    };
    armedInfo = {
      width: armed.width,
      height: armed.height,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.subject !== undefined ? { subject: input.subject } : {}),
    };
    const interaction = ctx.tryGet(InteractionToken);
    if (interaction && toolBefore === null) toolBefore = interaction.getActiveToolId();
    armChanged();
    interaction?.activateTool(ARMED_STAMP_TOOL_ID);
  };

  /**
   * Drop the armed payload. The armed stamp and its tool go together: while the stamp tool is
   * still active (a `disarm()`, a mark that went into a field), the tool goes back to the one
   * that was active at the arm, or to the default tool when that one is gone. Leaving the stamp
   * tool for another drops the payload too (connect.ts), and the tool picked stays.
   */
  const disarmStamp = (): void => {
    if (!armed) return;
    const back = toolBefore;
    armed = null;
    armedInfo = null;
    toolBefore = null;
    armChanged();
    const interaction = ctx.tryGet(InteractionToken);
    if (!interaction || back === null || interaction.getActiveToolId() !== ARMED_STAMP_TOOL_ID) {
      return;
    }
    if (back === ARMED_STAMP_TOOL_ID) return;
    if (interaction.hasTool(back)) interaction.activateTool(back);
    else interaction.activateDefaultTool();
  };

  /** Place a stamp of `desired` PDF-point size centred on a page point — the
   *  one engine-write both the armed and click-to-place paths funnel through.
   *  The size is fit to the page and clamped fully onto it (the rubber-stamp
   *  rule: never larger than the page, aspect preserved), and never spills off
   *  the edge. `rotCW` (the tool's upright counter-rotation, CW content degrees)
   *  becomes the box's `rotation` — the engine bakes the tilted
   *  /AP exactly as an interactively rotated stamp round-trips, and the fit uses
   *  the rotated footprint. Shown at once, unless the document is out of
   *  object numbers for a moment. Returns null when the page/document isn't ready. */
  const createStampAt = (
    pageObjectNumber: number,
    point: Point,
    bytes: Uint8Array,
    desired: { width: number; height: number },
    look: StampPreviewProvider | null,
    rotCW = 0,
    identity: { name?: string; subject?: string } = {},
    select = false,
  ): Promise<Applied> | null => {
    const doc = ctx.doc;
    const page = geometry.sizeOf(pageObjectNumber);
    if (!doc || !page) return null;
    const box: Rect = fitStampBox(point, desired, page, rotCW);
    const placed = store.applyWhenNumbered(
      [
        {
          type: 'create',
          page: toPageRef(pageObjectNumber),
          draft: {
            subtype: 'stamp',
            // Its box before any turn, and the turn (`null` upright, so none is kept).
            box,
            rotation: rotCW || null,
            fit: 'contain',
            ...(identity.name !== undefined ? { name: identity.name } : {}),
            ...(identity.subject !== undefined ? { subject: identity.subject } : {}),
          },
          resources: { appearance: bytes },
        },
      ],
      { select },
    );
    // It shows its drawing at once: the preview it was placed with.
    if (look) {
      void placed.then(({ ids: [id] }) => {
        if (id === undefined) return;
        looks.set(id, look);
        ctx.notify();
      });
    }
    return placed;
  };

  /**
   * The click path's fire-and-forget wrapper: the tool's `afterCreate` says
   * whether the stamp is selected; a rejected placement is logged, never
   * thrown into the gesture.
   */
  const stageStampAt = (
    pageObjectNumber: number,
    point: Point,
    bytes: Uint8Array,
    desired: { width: number; height: number },
    look: StampPreviewProvider | null,
    rotCW = 0,
    identity: { name?: string; subject?: string } = {},
  ): boolean => {
    const placed = createStampAt(pageObjectNumber, point, bytes, desired, look, rotCW, identity);
    if (!placed) return false;
    const toolId = tools.activeTool()?.id;
    placed
      .then((applied) => {
        afterCreate.placed(toolId, applied.ids as Id[]);
        return appliedAnnotationOf(applied);
      })
      .catch((error) => console.error('[annotation] stamp placement failed:', error));
    return true;
  };

  /** Placement from code: the same law as a click, awaited; selected only when asked. */
  const placeStamp = async (
    input: StampInput,
    placement: StampPlacement,
    options: OperationOptions = {},
  ): Promise<{ annotation: Annotation }> => {
    ctx.assertAllowed('annotations:create', 'annotation.stamps.place');
    input = captureStamp(input, 'annotation.stamps.place');
    placement = snapshotInput(placement, 'annotation', 'annotation.stamps.place');
    const { signal } = options;
    const { ref: page } = ctx.pageOf(placement.page);
    const resolved = await ctx.cancellable(options.signal, resolveBinarySource(input.source));
    const meta = sniffBinaryMetadata(resolved.bytes);
    if (!meta) throw notAPicture();
    const look = await ctx.cancellable(signal, previewOf(input, resolved.bytes, meta.mimeType));
    const placed = createStampAt(
      page.objectNumber,
      placement.center,
      new Uint8Array(resolved.bytes),
      desiredStampSize(meta, placement.targetWidth ?? input.targetWidth, input.intrinsicSize),
      look,
      placement.rotation ?? 0,
      {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.subject !== undefined ? { subject: input.subject } : {}),
      },
      placement.select ?? false,
    );
    if (!placed) {
      throw new PluginError(
        'not-ready',
        'annotation',
        `page ${page.objectNumber} isn't laid out yet`,
      );
    }
    const annotation = await ctx.cancellable(
      signal,
      placed.then((applied) => appliedAnnotationOf(applied)),
    );
    if (!annotation) {
      throw new PluginError('operation-failed', 'annotation', 'the stamp could not be placed');
    }
    return { annotation };
  };

  const placeArmedStamp = (
    pageObjectNumber: number,
    point: Point,
    displayRotation?: number,
  ): boolean => {
    const payload = armed;
    if (!payload) return false;
    return stageStampAt(
      pageObjectNumber,
      point,
      payload.bytes,
      { width: payload.width, height: payload.height },
      payload.preview,
      tools.uprightRotFor(displayRotation),
      {
        ...(payload.name !== undefined ? { name: payload.name } : {}),
        ...(payload.subject !== undefined ? { subject: payload.subject } : {}),
      },
    );
  };

  /** Place read stamp bytes at their own size (fit to the page in {@link createStampAt}). */
  const placeStampPayload = (
    pageObjectNumber: number,
    point: Point,
    stamp: StampPayload | null,
    rotCW: number,
  ): void => {
    if (stamp) stageStampAt(pageObjectNumber, point, stamp.bytes, stamp, stamp.preview, rotCW);
  };

  /**
   * Click-to-place: resolve the active tool's source spec. Fixed `bytes` place
   * once read (read once per source, as the ghost shows them); a `'prompt'`
   * source asks the installed provider, then places on resolve — dropping the
   * placement if it was cancelled, or if the tool or document changed while
   * the picker was open (the intent expired).
   */
  const requestStampAt = (
    pageObjectNumber: number,
    point: Point,
    displayRotation?: number,
  ): boolean => {
    const tool = tools.activeTool();
    const spec = tool?.source;
    if (!spec) return false;
    // Resolved at the click (like the placement point): the upright intent
    // belongs to the moment the author picked the spot, even when a 'prompt'
    // source resolves the bytes later.
    const rotCW = tools.uprightRotFor(tool.upright ? displayRotation : undefined);
    if (spec.kind === 'bytes') {
      void readToolStamp(tool).then((stamp) =>
        placeStampPayload(pageObjectNumber, point, stamp, rotCW),
      );
      return true;
    }
    // kind === 'prompt' — needs the environment: the one file-picker port.
    return filePicker.promptAt(tool, pageObjectNumber, point, (picked) => {
      const source = picked.data instanceof ArrayBuffer ? new Uint8Array(picked.data) : picked.data;
      void readStampSource(source).then((stamp) =>
        placeStampPayload(pageObjectNumber, point, stamp, rotCW),
      );
    });
  };

  /** The `stamps` noun. */
  const stamps = {
    arm: armStamp,
    disarm: disarmStamp,
    isArmed: () => armed != null,
    place: placeStamp,
  };

  const api = {
    placeArmedStamp: (page: PageRef, point: Point, displayRotation?: number) =>
      placeArmedStamp(page.objectNumber, point, displayRotation),
    requestStampAt: (page: PageRef, point: Point, displayRotation?: number) =>
      requestStampAt(page.objectNumber, point, displayRotation),
    getArmedStamp: () => armedInfo,
    renderArmedStampPreview: (devicePixelWidth?: number) =>
      armed?.preview?.(devicePixelWidth ?? 0) ?? Promise.resolve(null),
  };

  return {
    armed: () => armed,
    clickStamp,
    readToolStamp,
    lookOf,
    placeArmedStamp,
    requestStampAt,
    stamps,
    api,
  };
}

export type Stamps = ReturnType<typeof createStamps>;
