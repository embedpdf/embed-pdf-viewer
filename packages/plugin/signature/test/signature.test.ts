/**
 * The signature plugin over a real engine: the act (sign, two-phase, visual
 * fill, clear), the destination rule (`placeMark` by mode, free placement),
 * the facts (snapshot, parked signing, verdicts with the signer's own
 * anchor) for every session, and the armed-mark handler's capture decision.
 * The form and stamp plugins are stubbed at their contracts: the plugin only
 * ever asks them for a widget hit, a field, and an asset's bytes.
 */
import { readFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CapabilityToken } from '@embedpdf/core';
import { createTestContext, type TestContext } from '@embedpdf/core/testing';
import {
  addValidationInfo,
  buildDetachedCms,
  createTestCertificateAuthority,
  createTestSigner,
  createTestTimestampAuthority,
  memoryKeyStore,
  personalSigner,
  profileFor,
  remoteSigner,
  sign as signDocument,
  trustedCertificates,
  type CmsSigner,
  type TestSigner,
} from '@embedpdf/core-signature';
import {
  toPageRef,
  type DocumentEvent,
  type DocumentHandle,
  type EventOrigin,
  type FormField,
  type FormFieldRef,
  type Signature,
  type SignaturePrepared,
} from '@embedpdf/engine-core/runtime';
import { createLocalEngine } from '@embedpdf/engine';
import { BANDS_JPEG, BANDS_PNG } from '@embedpdf/engine-core/conformance';
import { FormToken } from '@embedpdf/plugin-form/contract';
import type { PointerSample } from '@embedpdf/plugin-interaction/contract/host';
import { StampToken } from '@embedpdf/plugin-stamp/contract';

import {
  SIGNATURE_DEFAULTS,
  type SignatureCapability,
  type SignatureConfig,
  type SignatureSettings,
  type SignatureSignedEvent,
  type SignatureValidatedEvent,
} from '../src/contract';
import { createSignatureController } from '../src/controller';
import { initialSignatureModel, type SignatureModel } from '../src/model';
import { signatureState } from '../src/state';
import { createArmedMarkHandler } from '../src/tools/armed-mark';

/** Every event the capability fires, in one list the cases can read in order. */
type SignatureChange =
  | { type: 'signed'; field: FormFieldRef; origin: SignatureSignedEvent['origin'] }
  | { type: 'filled'; field: FormFieldRef }
  | { type: 'cleared'; field: FormFieldRef }
  | { type: 'ask'; field: FormFieldRef; mark: unknown }
  | { type: 'inspect'; field: FormFieldRef }
  | { type: 'target'; field: FormFieldRef | null }
  | { type: 'validated'; verdicts: readonly unknown[] }
  | { type: 'invalidating'; field: FormFieldRef; detail: string }
  | { type: 'protectionChanged' };
const collectEvents = (signature: SignatureCapability, into: SignatureChange[]): void => {
  signature.onSigned((event) =>
    into.push({ type: 'signed', field: event.field, origin: event.origin }),
  );
  signature.onFilled((event) => into.push({ type: 'filled', ...event }));
  signature.onCleared((event) => into.push({ type: 'cleared', ...event }));
  signature.onSignRequested((event) =>
    into.push({ type: 'ask', field: event.field, mark: event.mark }),
  );
  signature.onInspectionRequested((event) => into.push({ type: 'inspect', field: event.field }));
  signature.onTargetChanged((event) => into.push({ type: 'target', field: event.field }));
  signature.onValidated((event) => into.push({ type: 'validated', verdicts: event.verdicts }));
  signature.onInvalidationPredicted((event) =>
    into.push({ type: 'invalidating', field: event.field, detail: event.detail }),
  );
  signature.onProtectionChanged(() => into.push({ type: 'protectionChanged' }));
};

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, '../../../engine/main/test/fixtures');

type Engine = Awaited<ReturnType<typeof createLocalEngine>>;
let engine: Engine;
let base: Uint8Array;
let artwork: Uint8Array;
let openCount = 0;

beforeAll(async () => {
  engine = await createLocalEngine();
  base = new Uint8Array(await readFile(resolve(fixtures, 'unsigned_sigfield.pdf')));
  artwork = new Uint8Array(await readFile(resolve(fixtures, 'signature_artwork.pdf')));
});
afterAll(async () => {
  await engine.destroy();
});

const SIG: FormFieldRef = { kind: 'fqn', name: 'sig' };

function signatureField(overrides: Partial<FormField> = {}): FormField {
  return {
    ref: { kind: 'objectNumber', objectNumber: 9 },
    name: 'sig',
    kind: 'signature',
    origin: 'acroform',
    readOnly: false,
    required: false,
    noExport: false,
    alternateName: null,
    mappingName: null,
    createdBy: null,
    createdAt: null,
    filledBy: null,
    filledByName: null,
    filledAt: null,
    importedBy: null,
    valueEntry: { kind: 'none' },
    defaultValueEntry: { kind: 'none' },
    widgets: [{ objectNumber: 9, page: toPageRef(3) }],
    ...overrides,
  } as FormField;
}

/** Contexts a case opened; disposed after it, so no re-judgement timer outlives its case. */
const contexts: TestContext<SignatureModel, SignatureSettings>[] = [];
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.destroy();
});

/** The signature capability over a kernel context bound to `doc`, connected. */
function makeSignature(
  doc: DocumentHandle,
  config: SignatureConfig = {},
  options: { stamp?: Record<string, unknown>; form?: Record<string, unknown> } = {},
) {
  // Every field in no group: the document's own `doc.sign` and `doc.forms.fill` decide.
  // Nobody is typing: a signing finds no text to write first. Nothing of the form is being
  // read: a signing has no read of it to wait for.
  const form = {
    getFieldForWidget: () => null,
    get: () => ({ groupId: null }),
    commitDraftTexts: async () => [],
    whenSynced: async () => undefined,
    ...options.form,
  };
  const capabilities: [CapabilityToken<unknown>, unknown][] = [[FormToken, form]];
  if (options.stamp) capabilities.push([StampToken, options.stamp]);
  const ctx = createTestContext({
    id: 'signature',
    state: initialSignatureModel(),
    settings: {
      defaults: SIGNATURE_DEFAULTS,
      registered: config,
      whole: [
        'signingKey',
        'timestampAuthority',
        'revocation',
        'validationRevocation',
        'trust',
        'timestampTrust',
      ],
    },
    documentId: 'doc-1',
    doc,
    capabilities,
  });
  contexts.push(ctx);
  return { ctx, signature: ctx.connect(createSignatureController(ctx)) };
}

async function openDoc() {
  return engine.open(
    { kind: 'bytes', id: `sig-plugin-${++openCount}`, bytes: base },
    { scope: ['*'] },
  );
}

const stampStub = (bytes: Uint8Array) => ({
  getAssetBytes: (id: string) => (id === 'people:signature' ? bytes : null),
  getLibrary: (id: string) => (id === 'people' ? { id, kind: 'signatures', name: 'Bob' } : null),
  getArmedAsset: vi.fn(() => ({ id: 'people:signature', libraryId: 'people', name: 'signature' })),
  disarm: vi.fn(),
  placeAsset: vi.fn(async () => ({
    annotation: { ref: { kind: 'objectNumber', objectNumber: 1, page: toPageRef(3) } },
  })),
});

const settle = (delayMs: number) => new Promise((resolve) => setTimeout(resolve, delayMs));

describe('mode', () => {
  it('is visual without a key and sign with one, unless configured', async () => {
    const doc = await openDoc();
    try {
      const { signature: visual } = makeSignature(doc, {});
      expect(visual.getMode()).toBe('visual');
      // Signing is a permission: a per-call key or two-step signing needs no key setting.
      expect(visual.canSign(SIG)).toBe(true);
      const signer = await createTestSigner();
      const { signature: signing } = makeSignature(doc, { signingKey: signer });
      expect(signing.getMode()).toBe('sign');
      expect(signing.canSign(SIG)).toBe(true);
      expect(signing.canCertify()).toBe(false);
      const { signature: asking } = makeSignature(doc, {
        signingKey: signer,
        mode: 'ask',
        allowCertify: true,
      });
      expect(asking.getMode()).toBe('ask');
      expect(asking.canCertify()).toBe(true);
    } finally {
      await doc.close();
    }
  });
});

describe('settings, permissions and cancelling', () => {
  it('follows a settings change at once: the mode, and the key it signs with', async () => {
    const doc = await openDoc();
    try {
      const { signature } = makeSignature(doc, {});
      expect(signature.getMode()).toBe('visual');
      const signer = await createTestSigner();
      signature.updateSettings({ signingKey: () => signer });
      expect(signature.getMode()).toBe('sign');
      signature.updateSettings({ mode: 'ask' });
      expect(signature.getMode()).toBe('ask');
      signature.resetSettings();
      expect(signature.getSettings()).toEqual(SIGNATURE_DEFAULTS);
    } finally {
      await doc.close();
    }
  });

  it('refuses before anything starts without the permission, naming it', async () => {
    const doc = await engine.open(
      { kind: 'bytes', id: `sig-plugin-${++openCount}`, bytes: base },
      { scope: ['doc.open', 'doc.render', 'doc.forms.read'] },
    );
    try {
      const signer = await createTestSigner();
      const { signature } = makeSignature(
        doc,
        { signingKey: signer },
        { stamp: stampStub(artwork) },
      );
      expect(signature.canSign(SIG)).toBe(false);
      expect(signature.canFill(SIG)).toBe(false);
      expect(signature.canReadRevision()).toBe(false);
      await expect(
        signature.sign({ field: SIG, mark: { assetId: 'people:signature' } }),
      ).rejects.toMatchObject({ code: 'permission-denied', permission: 'doc.sign' });
      // A mark in a signature field is its signer's to place: it takes what signing takes.
      await expect(signature.fillField(SIG, { assetId: 'people:signature' })).rejects.toMatchObject(
        { code: 'permission-denied', permission: 'doc.sign' },
      );
      await expect(signature.readRevision({ revisionIndex: 0 })).rejects.toMatchObject({
        code: 'permission-denied',
        permission: 'doc.download',
      });
      expect(signature.isBusy()).toBe(false);
    } finally {
      await doc.close();
    }
  });

  it('draws a mark with the right to sign the field, not the right to fill fields in', async () => {
    // Filling in only: the engine refuses a mark there, so the plugin says no before it asks.
    const filler = await engine.open(
      { kind: 'bytes', id: `sig-plugin-${++openCount}`, bytes: base },
      { scope: ['doc.open', 'doc.render', 'doc.forms.read', 'doc.forms.fill'] },
    );
    try {
      const { signature } = makeSignature(filler, {}, { stamp: stampStub(artwork) });
      expect(signature.canFill(SIG)).toBe(false);
      await expect(signature.fillField(SIG, { assetId: 'people:signature' })).rejects.toMatchObject(
        { code: 'permission-denied', permission: 'doc.sign' },
      );
      await expect(signature.clearField(SIG)).rejects.toMatchObject({
        code: 'permission-denied',
        permission: 'doc.sign',
      });
    } finally {
      await filler.close();
    }
    // Signing only: the mark goes in, and comes out again.
    const signer = await engine.open(
      { kind: 'bytes', id: `sig-plugin-${++openCount}`, bytes: base },
      { scope: ['doc.open', 'doc.render', 'doc.forms.read', 'doc.sign'] },
    );
    try {
      const { signature } = makeSignature(signer, {}, { stamp: stampStub(artwork) });
      await signature.refresh();
      expect(signature.canFill(SIG)).toBe(true);
      await signature.fillField(SIG, { assetId: 'people:signature' });
      const marked = (await signer.forms.list()).widgets.filter((widget) => widget.hasMark);
      expect(marked).toHaveLength(1);
      await signature.clearField(SIG);
      expect((await signer.signatures.list()).signatures[0]!.signed).toBe(false);
    } finally {
      await signer.close();
    }
  });

  it('lets a signer of one group sign only that group’s fields', async () => {
    const doc = await engine.open(
      { kind: 'bytes', id: `sig-plugin-${++openCount}`, bytes: base },
      { scope: ['doc.open', 'doc.render', 'fields:*:group=buyer'] },
    );
    try {
      const SELLER: FormFieldRef = { kind: 'fqn', name: 'seller' };
      const groupOf = (ref: FormFieldRef) => ({
        groupId: ref.kind === 'fqn' && ref.name === 'seller' ? 'seller' : 'buyer',
      });
      const { signature } = makeSignature(doc, {}, { form: { get: groupOf } });
      expect(signature.canSign(SIG)).toBe(true);
      expect(signature.canFill(SIG)).toBe(true);
      expect(signature.canSign(SELLER)).toBe(false);
      await expect(
        signature.sign({ field: SELLER, mark: { assetId: 'people:signature' } }),
      ).rejects.toMatchObject({
        code: 'permission-denied',
        permission: 'fields:sign:group=seller',
      });
    } finally {
      await doc.close();
    }
  });

  it('a signal that fires before the seal leaves nothing signed', async () => {
    const doc = await openDoc();
    try {
      const signer = await createTestSigner();
      const controller = new AbortController();
      // A key that is asked for its signature after the field was prepared: cancel then.
      const slowKey = remoteSigner({
        sign: async (request) => {
          controller.abort();
          const cms = await buildDetachedCms({
            digest: request.digest,
            hash: request.algorithm,
            profile: profileFor(request.subFilter as 'ETSI.CAdES.detached'),
            signer,
          });
          return cms;
        },
      });
      const { signature } = makeSignature(doc, {}, { stamp: stampStub(artwork) });
      await signature.refresh();
      await expect(
        signature.sign(
          { field: SIG, mark: { assetId: 'people:signature' }, signingKey: slowKey },
          { signal: controller.signal },
        ),
      ).rejects.toMatchObject({ code: 'operation-cancelled' });
      expect((await doc.signatures.list()).signatures[0]!.signed).toBe(false);
      expect(signature.getPending()).toBeNull();
      expect(signatureState.read(signature)).toMatchObject({ busy: false, pending: null });
    } finally {
      await doc.close();
    }
  });
});

describe('visual fill', () => {
  it('draws the mark into an unsigned field, clears it, and never seals', async () => {
    const doc = await openDoc();
    try {
      const { signature } = makeSignature(doc, {}, { stamp: stampStub(artwork) });
      const events: SignatureChange[] = [];
      collectEvents(signature, events);
      await signature.refresh();
      expect(signature.getSignature(SIG)).toMatchObject({ fieldName: 'sig', signed: false });

      await signature.fillField(SIG, { assetId: 'people:signature' });
      // An occurrence of this session's verb: the field, and nothing else.
      expect(events.at(-1)).toEqual({ type: 'filled', field: SIG });
      expect(signature.isBusy()).toBe(false);
      expect((await doc.signatures.list()).signatures[0]!.signed).toBe(false);

      await signature.clearField(SIG);
      expect(events.at(-1)).toEqual({ type: 'cleared', field: SIG });

      // Bytes the embedder brings work the same way.
      await signature.fillField(SIG, { source: artwork });
      expect(events.at(-1)).toMatchObject({ type: 'filled' });
      // A mark the stamp plugin does not know is an error, not a blank fill.
      await expect(signature.fillField(SIG, { assetId: 'nope' })).rejects.toMatchObject({
        name: 'PluginError',
        code: 'not-found',
        message: expect.stringMatching(/unknown mark/),
      });
    } finally {
      await doc.close();
    }
  });
});

type OpenDocument = Awaited<ReturnType<typeof openDoc>>;
type Rgb = readonly [number, number, number];
const RED: Rgb = [255, 0, 0];
const GREEN: Rgb = [0, 255, 0];
const BLUE: Rgb = [0, 0, 255];

/** The fixture's signature widget, as the forms list reads it. */
async function widgetRow(doc: OpenDocument) {
  const widget = (await doc.signatures.list()).signatures[0]!.widget!;
  return (await doc.forms.list()).widgets.find(
    (row) => row.ref.kind === 'objectNumber' && row.ref.objectNumber === widget.objectNumber,
  )!;
}

/** Pixels the fixture's signature widget draws within 40 of `rgb` in each channel. */
async function pixelsOf(doc: OpenDocument, rgb: Rgb): Promise<number> {
  const { ref } = await widgetRow(doc);
  const { appearances } = await doc
    .page(ref.page)
    .forms.renderAppearancesRaw({ viewport: { kind: 'scale', scale: 1 } });
  const widget = appearances.find(
    (a) =>
      a.mode === 'normal' &&
      a.ref.kind === 'objectNumber' &&
      ref.kind === 'objectNumber' &&
      a.ref.objectNumber === ref.objectNumber,
  );
  if (!widget) return 0;
  const px = new Uint8Array(widget.raster.data);
  let count = 0;
  for (let i = 0; i < px.length; i += 4) {
    const near = rgb.every((channel, at) => Math.abs(px[i + at]! - channel) <= 40);
    if (near && px[i + 3]! > 200) count++;
  }
  return count;
}

/** Whether the widget shows the three bands of the picture. */
async function showsBands(doc: OpenDocument): Promise<boolean> {
  const counts = await Promise.all([RED, GREEN, BLUE].map((band) => pixelsOf(doc, band)));
  return counts.every((count) => count > 50);
}

/**
 * An RGBA PNG as a canvas makes one: clear all over, with a bar of opaque
 * black ink across the middle third of its height.
 */
function inkPng(width: number, height: number): Uint8Array<ArrayBuffer> {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (bytes: Uint8Array) => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(
      [...type].map((ch) => ch.charCodeAt(0)),
      4,
    );
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8); // 8 bits a channel, RGBA, not interlaced
  const rows = new Uint8Array(height * (1 + width * 4));
  for (let y = Math.floor(height / 3); y < Math.ceil((2 * height) / 3); y++) {
    for (let x = 0; x < width; x++) rows[y * (1 + width * 4) + 1 + x * 4 + 3] = 255;
  }
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    png.set(part, at);
    at += part.length;
  }
  return png;
}

describe('an image as the mark', () => {
  it('fills a field made with forms.create from a canvas PNG, as bytes and as a Blob (issue 1109)', async () => {
    const doc = await openDoc();
    try {
      const page = (await doc.pages.list()).pages[0]!;
      const approval: FormFieldRef = { kind: 'fqn', name: 'approval' };
      // Three to one, as the picture is: the picture fills the box.
      const { field } = await doc.forms.create({
        kind: 'signature',
        name: 'approval',
        widgets: [{ page: page.ref, rect: { x: 50, y: 50, width: 150, height: 50 } }],
      });
      const widget = field.widgets[0]!;
      /** The widget's pixels at scale 1, and how many of them are opaque black ink. */
      const drawn = async () => {
        const { appearances } = await doc
          .page(page.ref)
          .forms.renderAppearancesRaw({ viewport: { kind: 'scale', scale: 1 } });
        const { raster } = appearances.find(
          (a) =>
            a.mode === 'normal' &&
            a.ref.kind === 'objectNumber' &&
            a.ref.objectNumber === widget.objectNumber,
        )!;
        const px = new Uint8Array(raster.data);
        let ink = 0;
        let clear = 0;
        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3]! > 200 && px[i]! < 40 && px[i + 1]! < 40 && px[i + 2]! < 40) ink++;
          if (px[i + 3] === 0) clear++;
        }
        return { ink, clear, pixels: px.length / 4 };
      };
      const { signature } = makeSignature(doc);
      const png = inkPng(300, 100);

      for (const source of [png, new Blob([png], { type: 'image/png' })]) {
        expect((await drawn()).ink).toBe(0);
        await signature.fillField(approval, { source });
        const { ink, clear, pixels } = await drawn();
        // The bar of ink is a third of the picture, and what is clear in it stays clear.
        expect(ink / pixels).toBeGreaterThan(0.25);
        expect(ink / pixels).toBeLessThan(0.42);
        expect(clear / pixels).toBeGreaterThan(0.55);
        await signature.clearField(approval);
      }
    } finally {
      await doc.close();
    }
  });

  it('fillField takes a PNG or a JPEG, as bytes and as a Blob', async () => {
    for (const source of [
      BANDS_PNG,
      new Blob([BANDS_PNG.slice()], { type: 'image/png' }),
      BANDS_JPEG,
      new Blob([BANDS_JPEG.slice()]),
      { data: new Blob([BANDS_PNG.slice()]), mimeType: 'image/png', name: 'signature.png' },
    ]) {
      const doc = await openDoc();
      try {
        const { signature } = makeSignature(doc);
        const events: SignatureChange[] = [];
        collectEvents(signature, events);
        expect(await showsBands(doc)).toBe(false);

        await signature.fillField(SIG, { source });
        expect(events.at(-1)).toEqual({ type: 'filled', field: SIG });
        expect((await widgetRow(doc)).hasMark).toBe(true);
        expect(await showsBands(doc)).toBe(true);
        expect((await doc.signatures.list()).signatures[0]!.signed).toBe(false);
      } finally {
        await doc.close();
      }
    }
  });

  it('placeMark on a field draws an image in mode visual, and seals with it in mode sign', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner();
    try {
      const { signature: visual } = makeSignature(doc, { mode: 'visual' });
      await visual.placeMark(
        { source: new Blob([BANDS_PNG.slice()], { type: 'image/png' }) },
        { field: SIG },
      );
      expect((await widgetRow(doc)).hasMark).toBe(true);
      expect(await showsBands(doc)).toBe(true);
      expect((await doc.signatures.list()).signatures[0]!.signed).toBe(false);
      await visual.clearField(SIG);

      const { signature: sealing } = makeSignature(doc, { mode: 'sign', signingKey: signer });
      const events: SignatureChange[] = [];
      collectEvents(sealing, events);
      await sealing.placeMark({ source: BANDS_JPEG }, { field: SIG });
      expect(events.some((event) => event.type === 'signed')).toBe(true);
      expect((await doc.signatures.list()).signatures[0]!.signed).toBe(true);
      expect(await showsBands(doc)).toBe(true);
    } finally {
      await doc.close();
    }
  });

  it('sign and prepareSignature take an image as the mark, as bytes and as a Blob', async () => {
    for (const source of [BANDS_PNG, new Blob([BANDS_PNG.slice()], { type: 'image/png' })]) {
      const doc = await openDoc();
      const signer = await createTestSigner({ commonName: 'Bob Singor' });
      try {
        const { signature } = makeSignature(doc, { signingKey: signer });
        const result = await signature.sign({ field: SIG, mark: { source } });
        expect(result.status).toBe('completed');
        expect(result.signature.signer).toMatchObject({ name: 'Bob Singor' });
        expect((await widgetRow(doc)).hasMark).toBe(true);
        expect(await showsBands(doc)).toBe(true);
      } finally {
        await doc.close();
      }

      const parked = await openDoc();
      try {
        const { signature } = makeSignature(parked);
        const prepared = await signature.prepareSignature({ field: SIG, mark: { source } });
        expect(prepared.digest.byteLength).toBeGreaterThan(0);
        await signature.cancelPending();
      } finally {
        await parked.close();
      }
    }
  });

  it('`appearance`, given instead of the mark, takes an image too', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner();
    try {
      // The stamp's asset is a PDF with no bands: what shows is the appearance.
      const { signature } = makeSignature(
        doc,
        { signingKey: signer },
        { stamp: stampStub(artwork) },
      );
      const result = await signature.sign({
        field: SIG,
        mark: { assetId: 'people:signature' },
        appearance: new Blob([BANDS_PNG.slice()], { type: 'image/png' }),
      });
      expect(result.status).toBe('completed');
      expect(await showsBands(doc)).toBe(true);
    } finally {
      await doc.close();
    }

    const parked = await openDoc();
    try {
      const { signature } = makeSignature(parked);
      const prepared = await signature.prepareSignature({ field: SIG, appearance: BANDS_JPEG });
      expect(prepared.digest.byteLength).toBeGreaterThan(0);
      await signature.cancelPending();
    } finally {
      await parked.close();
    }
  });

  it('refuses bytes that are no PNG, JPEG or PDF, and draws nothing', async () => {
    const doc = await openDoc();
    try {
      const { signature } = makeSignature(doc);
      const events: SignatureChange[] = [];
      collectEvents(signature, events);
      const source = new TextEncoder().encode('GIF89a: not a format a mark is read from');
      await expect(signature.fillField(SIG, { source })).rejects.toThrow(
        /PNG, JPEG or one-page PDF bytes/,
      );
      expect(events.some((event) => event.type === 'filled')).toBe(false);
      expect((await widgetRow(doc)).hasMark).toBe(false);
      expect(signature.isBusy()).toBe(false);
    } finally {
      await doc.close();
    }
  });
});

describe('a cleared field', () => {
  it('is empty: no mark, its box in its style, a style that can change, and an undo that brings the mark back', async () => {
    const doc = await openDoc();
    try {
      const { signature } = makeSignature(doc);
      const events: SignatureChange[] = [];
      collectEvents(signature, events);
      const widget = (await widgetRow(doc)).ref;
      // A look for the box, so an empty field can be told from one that draws nothing.
      await doc.forms.updateWidget(widget, { color: '#1a1a1a', interiorColor: '#eeeeee' });
      const empty = await widgetRow(doc);
      expect(empty).toMatchObject({ hasMark: false, hasAppearance: true });

      await signature.fillField(SIG, { source: BANDS_PNG });
      expect((await widgetRow(doc)).hasMark).toBe(true);
      await expect(
        doc.forms.updateWidget(widget, { interiorColor: '#00aa00' }),
      ).rejects.toMatchObject({ message: expect.stringMatching(/has a mark in it/) });

      // What the engine answers the clear with: the op another undo names.
      const cleared: { opId?: string } = {};
      const stop = doc.events.on('forms.updated', (event) => {
        cleared.opId = event.meta.opId;
      });
      await signature.clearField(SIG);
      stop();
      expect(events.at(-1)).toEqual({ type: 'cleared', field: SIG });
      expect(await widgetRow(doc)).toMatchObject({
        hasMark: false,
        hasAppearance: true,
        color: '#1a1a1a',
        interiorColor: '#eeeeee',
      });

      // Its style is its own again.
      const restyled = await doc.forms.updateWidget(widget, { interiorColor: '#00aa00' });
      expect(restyled.appearance).toEqual({ action: 'regenerated', changed: true });
      await doc.apply({ undoOf: restyled.meta.opId });

      // Clearing an empty field is no error, and leaves it empty.
      await signature.clearField(SIG);
      expect((await widgetRow(doc)).hasMark).toBe(false);

      await doc.apply({ undoOf: cleared.opId! });
      expect((await widgetRow(doc)).hasMark).toBe(true);
    } finally {
      await doc.close();
    }
  });
});

describe('text still being typed', () => {
  /** A form that says when its typed text is written, and refuses it for `refused`. */
  const typingForm = (
    order: string[],
    refused: readonly { name: string; ref: FormFieldRef }[],
  ) => ({
    commitDraftTexts: vi.fn(async () => {
      order.push('the typing is written');
      return refused.map((field) => ({ field, status: 'rejected' }));
    }),
  });

  it('sign() writes it once the key is in hand, right before the signing', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner();
    try {
      const order: string[] = [];
      const signingKey = () => {
        order.push('the key is asked for');
        return {
          ...signer,
          sign: (data: Uint8Array) => (order.push('the key signs'), signer.sign(data)),
        };
      };
      const { signature } = makeSignature(doc, { signingKey }, { form: typingForm(order, []) });
      await signature.refresh();
      const result = await signature.sign({ field: SIG });
      expect(result.signature.signed).toBe(true);
      expect(order).toEqual(['the key is asked for', 'the typing is written', 'the key signs']);
    } finally {
      await doc.close();
    }
  });

  it('sign() rejects when the form refuses it, with nothing prepared or signed', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner();
    try {
      let signed = 0;
      const key = { ...signer, sign: (data: Uint8Array) => (signed++, signer.sign(data)) };
      const quantity = { name: 'quantity', ref: { kind: 'fqn' as const, name: 'quantity' } };
      const { signature } = makeSignature(
        doc,
        { signingKey: key },
        { form: typingForm([], [quantity]) },
      );
      await signature.refresh();
      await expect(signature.sign({ field: SIG })).rejects.toMatchObject({
        name: 'PluginError',
        code: 'invalid-input',
        capability: 'signature',
        details: { fields: [quantity.ref] },
      });
      expect(signed).toBe(0);
      expect(signature.getPending()).toBeNull();
      expect(signature.isBusy()).toBe(false);
      expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
    } finally {
      await doc.close();
    }
  });

  it('prepareSignature() writes it before it prepares, and rejects the same way', async () => {
    const doc = await openDoc();
    try {
      const order: string[] = [];
      const { signature } = makeSignature(doc, {}, { form: typingForm(order, []) });
      await signature.refresh();
      const prepared = await signature.prepareSignature({ field: SIG });
      expect(order).toEqual(['the typing is written']);
      expect(signature.getPending()?.signingId).toBe(prepared.signingId);
      await signature.cancelPending();

      const quantity = { name: 'quantity', ref: { kind: 'fqn' as const, name: 'quantity' } };
      const refusing = makeSignature(doc, {}, { form: typingForm([], [quantity]) });
      await refusing.signature.refresh();
      await expect(refusing.signature.prepareSignature({ field: SIG })).rejects.toMatchObject({
        code: 'invalid-input',
        details: { fields: [quantity.ref] },
      });
      expect(refusing.signature.getPending()).toBeNull();
      // Nothing was prepared: the document takes changes.
      await doc.forms.setValue({ kind: 'fqn', name: 'group.total' }, { value: 'still open' });
    } finally {
      await doc.close();
    }
  });
});

describe('a signing that is cancelled', () => {
  /** A form that counts how often its typed text is written, and can do something then. */
  const countingForm = (whenWritten?: () => void) => {
    const commitDraftTexts = vi.fn(async () => {
      whenWritten?.();
      return [];
    });
    return { commitDraftTexts };
  };
  /** A key that counts what it signs. */
  const countingKey = (signer: TestSigner) => {
    const count = { signed: 0 };
    const key = { ...signer, sign: (data: Uint8Array) => (count.signed++, signer.sign(data)) };
    return { key, count };
  };

  it('sign() cancelled while the key is asked for rejects at once: no typed text is written, and the key signs nothing', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner();
    try {
      const { key, count } = countingKey(signer);
      let asked!: () => void;
      let handOver!: (given: typeof key) => void;
      const wasAsked = new Promise<void>((resolveAsked) => (asked = resolveAsked));
      const signingKey = () => {
        asked();
        return new Promise<typeof key>((resolveKey) => (handOver = resolveKey));
      };
      const form = countingForm();
      const { signature } = makeSignature(doc, { signingKey }, { form });
      await signature.refresh();
      const cancel = new AbortController();
      const signing = signature.sign({ field: SIG }, { signal: cancel.signal });
      await wasAsked;
      cancel.abort();
      // Before the key is handed over: the person who cancelled is not kept waiting for it.
      await expect(signing).rejects.toMatchObject({
        name: 'PluginError',
        code: 'operation-cancelled',
      });
      expect(signature.isBusy()).toBe(false);
      // The key arrives after all, and changes nothing.
      handOver(key);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(form.commitDraftTexts).not.toHaveBeenCalled();
      expect(count.signed).toBe(0);
      expect(signature.getPending()).toBeNull();
      expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
      // Nothing was prepared: the document takes changes.
      await doc.forms.setValue({ kind: 'fqn', name: 'group.total' }, { value: 'still open' });
    } finally {
      await doc.close();
    }
  });

  it('sign() cancelled once the typed text is written gives the prepared signing up before the key signs', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner();
    try {
      const { key, count } = countingKey(signer);
      const cancel = new AbortController();
      // The signal fires as the typed text is written: the last thing before the prepare.
      const form = countingForm(() => cancel.abort());
      const { signature } = makeSignature(doc, { signingKey: key }, { form });
      await signature.refresh();
      await expect(signature.sign({ field: SIG }, { signal: cancel.signal })).rejects.toMatchObject(
        { name: 'PluginError', code: 'operation-cancelled' },
      );
      expect(form.commitDraftTexts).toHaveBeenCalledTimes(1);
      expect(count.signed).toBe(0);
      expect(signature.getPending()).toBeNull();
      expect(signature.isBusy()).toBe(false);
      expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
      // The prepared signing was cancelled: the document takes changes.
      await doc.forms.setValue({ kind: 'fqn', name: 'group.total' }, { value: 'still open' });
    } finally {
      await doc.close();
    }
  });

  it('sign() without a signal is asked nothing after the prepare, and signs', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner();
    try {
      const { key, count } = countingKey(signer);
      const { signature } = makeSignature(doc, { signingKey: key }, { form: countingForm() });
      await signature.refresh();
      expect((await signature.sign({ field: SIG })).signature.signed).toBe(true);
      expect(count.signed).toBe(1);
    } finally {
      await doc.close();
    }
  });

  it('a cancelled two-phase signing leaves the document editable', async () => {
    const doc = await openDoc();
    try {
      const { signature } = makeSignature(doc, {});
      await signature.refresh();
      const controller = new AbortController();
      const pending = signature.prepareSignature({ field: SIG }, { signal: controller.signal });
      const timer = setTimeout(() => controller.abort(), 0);
      const result = await pending.catch((error: unknown) => {
        expect(error).toMatchObject({ code: 'operation-cancelled' });
        return null;
      });
      clearTimeout(timer);
      if (result) await signature.cancelPending();
      await settle(0);
      await doc.forms.setValue({ kind: 'fqn', name: 'group.total' }, { value: 'still open' });
      expect(signature.getPending()).toBeNull();
    } finally {
      await doc.close();
    }
  });

  it('prepareSignature() with a signal that already fired writes no typed text and prepares nothing', async () => {
    const doc = await openDoc();
    try {
      const form = countingForm();
      const { signature } = makeSignature(doc, {}, { form });
      await signature.refresh();
      const cancel = new AbortController();
      cancel.abort();
      await expect(
        signature.prepareSignature({ field: SIG }, { signal: cancel.signal }),
      ).rejects.toMatchObject({ name: 'PluginError', code: 'operation-cancelled' });
      expect(form.commitDraftTexts).not.toHaveBeenCalled();
      expect(signature.getPending()).toBeNull();
      expect(signature.isBusy()).toBe(false);
      await doc.forms.setValue({ kind: 'fqn', name: 'group.total' }, { value: 'still open' });
    } finally {
      await doc.close();
    }
  });
});

describe('signing', () => {
  it('seals the field with the mark as appearance, defaults /Name to the certificate, and validates against its anchor', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner({ commonName: 'Bob Singor' });
    try {
      const { signature } = makeSignature(
        doc,
        { signingKey: signer, trust: { anchors: async () => [signer.certificate] } },
        { stamp: stampStub(artwork) },
      );
      const events: SignatureChange[] = [];
      collectEvents(signature, events);
      await signature.refresh();
      signature.setTarget(SIG);
      expect(events.at(-1)).toMatchObject({ type: 'target', field: SIG });

      const result = await signature.sign({
        field: SIG,
        mark: { assetId: 'people:signature' },
        signer: { reason: 'approved' },
      });
      expect(result.status).toBe('completed');
      expect(result.signature.signer).toMatchObject({ name: 'Bob Singor', reason: 'approved' });
      expect(signature.getTarget()).toBeNull(); // the signed field is no longer the target
      expect(signature.getPending()).toBeNull();
      // The confirmed event already carried the sealed field's facts.
      expect(signature.getSignature(SIG)).toMatchObject({
        signed: true,
        coverage: 'whole-revision',
      });
      expect(signature.getSignature(result.signature.widget!)?.signed).toBe(true);
      const signedEvents = events.filter((event) => event.type === 'signed');
      expect(signedEvents).toHaveLength(1);
      expect(signedEvents[0]).toMatchObject({
        field: result.signature.field,
        origin: { kind: 'local' },
      });
      expect(events.some((event) => event.type === 'protectionChanged')).toBe(true);

      expect(signature.getDocumentVerdict()).toBeNull();
      const validated: SignatureValidatedEvent[] = [];
      signature.onValidated((event) => validated.push(event));
      const verdicts = await signature.validate();
      expect(verdicts).toHaveLength(1);
      expect(verdicts[0]!.summary).toBe('valid');
      expect(signature.getVerdict(SIG)?.integrity).toBe('valid');
      expect(signature.listVerdicts()).toBe(verdicts);
      // The whole document: its one signature decides, and covers the whole file.
      const document = signature.getDocumentVerdict();
      expect(document).toEqual({
        summary: 'valid',
        persistedSummary: 'valid',
        shownSummary: 'valid',
        invalidationPredicted: false,
        decidedBy: verdicts[0],
        coverage: { last: verdicts[0], complete: true },
        certification: null,
      });
      expect(validated.at(-1)).toEqual({ verdicts, documentVerdict: document });
      expect(signatureState.read(signature).documentVerdict).toBe(document);
      // The state's signatures carry their verdict, and stay the same array until one changes.
      const state = signatureState.read(signature);
      expect(state.signatures.map((entry) => entry.verdict?.summary)).toEqual(['valid']);
      expect(signatureState.read(signature).signatures).toBe(state.signatures);
      expect(state).toMatchObject({ status: 'ready', target: null, busy: false, pending: null });
      expect(signature.canReadRevision()).toBe(true);
      expect((await signature.readRevision(SIG)).byteLength).toBeGreaterThan(0);

      // Sealed: no visual fill, no second seal of the same field.
      await expect(signature.fillField(SIG, { assetId: 'people:signature' })).rejects.toMatchObject(
        { name: 'PluginError', code: 'conflict', message: expect.stringMatching(/is signed/) },
      );
      await expect(signature.clearField(SIG)).rejects.toThrow(/is signed/);

      const analysis = await signature.analyzeChanges({ since: { signatureIndex: 0 } });
      expect(analysis.verdict).toBe('unchanged');
    } finally {
      await doc.close();
    }
  });

  it('parks a two-phase signing from its confirmed event, and completes or cancels it', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner();
    try {
      const { signature } = makeSignature(doc, {}, { stamp: stampStub(artwork) });
      const events: SignatureChange[] = [];
      collectEvents(signature, events);
      await signature.refresh();

      const aborted = await signature.prepareSignature({
        field: SIG,
        mark: { assetId: 'people:signature' },
      });
      expect(signature.getPending()).toEqual({ signingId: aborted.signingId, field: SIG });
      await signature.cancelPending();
      expect(signature.getPending()).toBeNull();

      const prepared = await signature.prepareSignature({
        field: SIG,
        mark: { assetId: 'people:signature' },
      });
      expect(signature.getPending()?.signingId).toBe(prepared.signingId);
      const cms = await buildDetachedCms({
        digest: prepared.digest,
        hash: prepared.algorithm,
        profile: profileFor('ETSI.CAdES.detached'),
        signer,
      });
      const result = await signature.completeSignature(prepared.signingId, cms);
      expect(result.status).toBe('completed');
      expect(signature.getPending()).toBeNull();
      expect(signature.getSignature(SIG)?.signed).toBe(true);
      expect(events.filter((event) => event.type === 'signed')).toHaveLength(1);
      await expect(signature.completeSignature('never-prepared', cms)).rejects.toMatchObject({
        name: 'PluginError',
        code: 'not-found',
      });
    } finally {
      await doc.close();
    }
  });

  it('drops a parked signing the engine answers it does not know', async () => {
    const doc = await openDoc();
    try {
      // An engine that lost the signing (an expired candidate): the abort
      // answers `unknown` and publishes no event.
      const signatures = doc.signatures!;
      const forgetful = new Proxy(signatures, {
        get: (target, key) => {
          if (key === 'abort') return async () => ({ status: 'unknown' as const });
          const value = Reflect.get(target, key);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const handle = new Proxy(doc, {
        get: (target, key) => {
          if (key === 'signatures') return forgetful;
          const value = Reflect.get(target, key);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const { signature } = makeSignature(handle, {}, { stamp: stampStub(artwork) });
      await signature.refresh();
      await signature.prepareSignature({ field: SIG, mark: { assetId: 'people:signature' } });
      expect(signature.getPending()).not.toBeNull();

      await signature.cancelPending();
      expect(signature.getPending()).toBeNull();
    } finally {
      await doc.close();
    }
  });

  it('signs through a CMS signer and a persisted personal identity', async () => {
    const doc = await openDoc();
    const hardwareSigner = await createTestSigner();
    try {
      // A remote signer: the digest goes out, the CMS comes back; here built
      // by a raw signer standing in for the service (a signing service, not
      // a timestamp authority).
      const remote = remoteSigner({
        sign: ({ digest, algorithm, subFilter }) => {
          if (subFilter === 'ETSI.RFC3161') throw new Error('not a timestamp authority');
          return buildDetachedCms({
            digest,
            hash: algorithm,
            profile: profileFor(subFilter),
            signer: hardwareSigner,
          });
        },
      });
      const { signature } = makeSignature(
        doc,
        { signingKey: () => Promise.resolve(remote) },
        { stamp: stampStub(artwork) },
      );
      const result = await signature.sign({ field: SIG, mark: { source: artwork } });
      expect(result.status).toBe('completed');
      // No certificate on a CMS signer: no default name.
      expect(result.signature.signer.name).toBeNull();
    } finally {
      await doc.close();
    }

    const store = memoryKeyStore();
    const first = await personalSigner({ subject: 'Ada Lovelace', store });
    const again = await personalSigner({ subject: 'Ada Lovelace', store });
    expect(again.certificate).toEqual(first.certificate); // one identity per subject, persisted
    // `privateKey` is deliberately not on the type; probe the runtime object.
    const probe: typeof first & { privateKey?: unknown } = first;
    expect(probe.privateKey === undefined).toBe(true); // never exposed
    const secondDoc = await openDoc();
    try {
      const { signature } = makeSignature(
        secondDoc,
        { signingKey: again, trust: { anchors: async () => [first.certificate] } },
        { stamp: stampStub(artwork) },
      );
      const result = await signature.sign({ field: SIG, mark: { source: artwork } });
      expect(result.signature.signer.name).toBe('Ada Lovelace');
      expect((await signature.validate())[0]!.summary).toBe('valid');
    } finally {
      await secondDoc.close();
    }
  });
});

describe('timestamps', () => {
  const mark = { assetId: 'people:signature' };
  /** A CAdES signature over what was prepared, as a key elsewhere would return it. */
  const cmsFor = (
    prepared: SignaturePrepared,
    signer: Awaited<ReturnType<typeof createTestSigner>>,
  ) =>
    buildDetachedCms({
      digest: prepared.digest,
      hash: prepared.algorithm,
      profile: profileFor('ETSI.CAdES.detached'),
      signer,
    });
  /** The timestamp of the document's one signature, as the plugin reads it; `null` without one. */
  const timestampOf = async (signature: SignatureCapability) =>
    (await signature.validate())[0]!.timestamp;

  it('with an authority set, every signature it seals carries a timestamp, in one step and in two', async () => {
    const signer = await createTestSigner();
    const timestampAuthority = await createTestTimestampAuthority();
    for (const steps of ['one', 'two'] as const) {
      const doc = await openDoc();
      try {
        const { signature } = makeSignature(
          doc,
          { signingKey: signer, timestampAuthority },
          { stamp: stampStub(artwork) },
        );
        await signature.refresh();
        if (steps === 'one') {
          await signature.sign({ field: SIG, mark });
        } else {
          const prepared = await signature.prepareSignature({ field: SIG, mark });
          // Room for the token is reserved when the signing is prepared.
          expect(prepared.contentsSizeBytes).toBe(16384);
          await signature.completeSignature(prepared.signingId, await cmsFor(prepared, signer));
        }
        expect(await timestampOf(signature), steps).toMatchObject({
          cryptography: 'valid',
          summary: 'valid-untrusted',
        });
      } finally {
        await doc.close();
      }
    }
  });

  it('a call can sign without a timestamp, or with another authority', async () => {
    const signer = await createTestSigner();
    const timestampAuthority = await createTestTimestampAuthority();
    const other = await createTestTimestampAuthority({ commonName: 'another authority' });

    const plain = await openDoc();
    try {
      const { signature } = makeSignature(
        plain,
        { signingKey: signer, timestampAuthority },
        { stamp: stampStub(artwork) },
      );
      await signature.refresh();
      await signature.sign({ field: SIG, mark, timestampAuthority: null });
      expect(await timestampOf(signature)).toBeNull();
    } finally {
      await plain.close();
    }

    const twoSteps = await openDoc();
    try {
      const { signature } = makeSignature(
        twoSteps,
        { signingKey: signer, timestampAuthority },
        { stamp: stampStub(artwork) },
      );
      await signature.refresh();
      const prepared = await signature.prepareSignature({
        field: SIG,
        mark,
        timestampAuthority: other,
      });
      await signature.completeSignature(prepared.signingId, await cmsFor(prepared, signer));
      const stamp = await timestampOf(signature);
      expect(Array.from(stamp!.authorityCertificate!)).toEqual(Array.from(other.certificate));
    } finally {
      await twoSteps.close();
    }
  });

  it('completing checks the CMS first: a wrong one is refused, and the signing stays parked', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner();
    try {
      const { signature } = makeSignature(doc, {}, { stamp: stampStub(artwork) });
      await signature.refresh();
      const prepared = await signature.prepareSignature({ field: SIG, mark });
      const wrong = await cmsFor({ ...prepared, digest: new Uint8Array(32).fill(4) }, signer);

      await expect(signature.completeSignature(prepared.signingId, wrong)).rejects.toMatchObject({
        name: 'PluginError',
        code: 'operation-failed',
        details: { reason: 'digest-mismatch' },
      });
      expect(signature.getSignature(SIG)?.signed).toBe(false);
      expect(signature.getPending()?.signingId).toBe(prepared.signingId);

      // The same signing completes with the CMS that does sign it.
      await signature.completeSignature(prepared.signingId, await cmsFor(prepared, signer));
      expect(signature.getSignature(SIG)?.signed).toBe(true);
      expect(signature.getPending()).toBeNull();
    } finally {
      await doc.close();
    }
  });

  it('an authority that does not answer leaves a two-step signing parked, to complete again', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner();
    const real = await createTestTimestampAuthority();
    let asked = 0;
    const timestampAuthority: CmsSigner = {
      kind: 'cms',
      sign: (request) => {
        if (asked++ === 0) throw new Error('the authority is down');
        return real.sign(request);
      },
    };
    try {
      const { signature } = makeSignature(
        doc,
        { signingKey: signer, timestampAuthority },
        { stamp: stampStub(artwork) },
      );
      await signature.refresh();
      const prepared = await signature.prepareSignature({ field: SIG, mark });
      const cms = await cmsFor(prepared, signer);

      await expect(signature.completeSignature(prepared.signingId, cms)).rejects.toMatchObject({
        name: 'PluginError',
        message: 'the authority is down',
      });
      expect(signature.getPending()?.signingId).toBe(prepared.signingId);

      await signature.completeSignature(prepared.signingId, cms);
      expect((await timestampOf(signature))?.cryptography).toBe('valid');
    } finally {
      await doc.close();
    }
  });

  it('with trust set, a timestamp from an authority it does not cover is not sealed', async () => {
    const signer = await createTestSigner();
    const timestampAuthority = await createTestTimestampAuthority({ commonName: 'a stranger' });
    const known = await createTestTimestampAuthority();
    const trust = {
      anchors: async () => [signer.certificate],
      timestampAnchors: async () => [known.certificate],
    };

    const refusing = await openDoc();
    try {
      const { signature } = makeSignature(
        refusing,
        { signingKey: signer, timestampAuthority, trust },
        { stamp: stampStub(artwork) },
      );
      await signature.refresh();
      await expect(signature.sign({ field: SIG, mark })).rejects.toMatchObject({
        name: 'PluginError',
        code: 'operation-failed',
        details: { trust: 'untrusted' },
      });
      expect(signature.getSignature(SIG)?.signed).toBe(false);

      const prepared = await signature.prepareSignature({ field: SIG, mark });
      await expect(
        signature.completeSignature(prepared.signingId, await cmsFor(prepared, signer)),
      ).rejects.toMatchObject({ details: { trust: 'untrusted' } });
      expect(signature.getPending()?.signingId).toBe(prepared.signingId);
      await signature.cancelPending();
    } finally {
      await refusing.close();
    }

    // The same authority with one that trust covers, and with no trust at all.
    for (const config of [
      { timestampAuthority: known, trust },
      { timestampAuthority, trust: null },
    ]) {
      const doc = await openDoc();
      try {
        const { signature } = makeSignature(
          doc,
          { signingKey: signer, ...config },
          { stamp: stampStub(artwork) },
        );
        await signature.refresh();
        await signature.sign({ field: SIG, mark });
        expect(signature.getSignature(SIG)?.signed).toBe(true);
      } finally {
        await doc.close();
      }
    }
  });

  it('timestampTrust says which authorities may timestamp a seal, apart from trust', async () => {
    const signer = await createTestSigner();
    const ours = await createTestTimestampAuthority({ commonName: 'our clock' });
    const listed = await createTestTimestampAuthority({ commonName: 'a listed clock' });
    // A wide trust that vouches for both authorities, and one for sealing that names ours.
    const trust = {
      anchors: async () => [signer.certificate],
      timestampAnchors: async () => [ours.certificate, listed.certificate],
    };
    const timestampTrust = trustedCertificates([
      { certificate: ours.certificate, uses: ['timestamps'] },
    ]);
    const down = {
      anchors: async (): Promise<Uint8Array[]> => {
        throw new Error('the list did not load');
      },
    };

    const refusing = await openDoc();
    try {
      const { signature } = makeSignature(
        refusing,
        { signingKey: signer, timestampAuthority: listed, trust, timestampTrust },
        { stamp: stampStub(artwork) },
      );
      await signature.refresh();
      await expect(signature.sign({ field: SIG, mark })).rejects.toMatchObject({
        name: 'PluginError',
        code: 'operation-failed',
        details: { trust: 'untrusted' },
      });
      expect(signature.getSignature(SIG)?.signed).toBe(false);
    } finally {
      await refusing.close();
    }

    // Ours seals, also while the checking `trust` can't answer.
    for (const checking of [trust, down]) {
      const doc = await openDoc();
      try {
        const { signature } = makeSignature(
          doc,
          { signingKey: signer, timestampAuthority: ours, trust: checking, timestampTrust },
          { stamp: stampStub(artwork) },
        );
        await signature.refresh();
        await signature.sign({ field: SIG, mark });
        expect(signature.getSignature(SIG)?.signed).toBe(true);
      } finally {
        await doc.close();
      }
    }
  });

  it('validate() judges each signature at its earliest trusted timestamp, and as of now when asked', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner();
    const timestampAuthority = await createTestTimestampAuthority();
    try {
      const { signature } = makeSignature(
        doc,
        {
          signingKey: signer,
          timestampAuthority,
          trust: {
            anchors: async () => [signer.certificate],
            timestampAnchors: async () => [timestampAuthority.certificate],
          },
        },
        { stamp: stampStub(artwork) },
      );
      await signature.refresh();
      await signature.sign({ field: SIG, mark });

      const [now] = await signature.validate({ validationTime: { kind: 'now' } });
      expect(now).toMatchObject({ summary: 'valid', validationTime: { kind: 'now' } });
      expect(now!.timestamp!.summary).toBe('valid');

      // With nothing asked for, and when asked for by name.
      for (const options of [
        undefined,
        { validationTime: { kind: 'earliest-timestamp' } } as const,
      ]) {
        const [then] = await signature.validate(options);
        expect(then).toMatchObject({
          summary: 'valid',
          validationTime: { kind: 'timestamp', stampedAt: then!.timestamp!.stampedAt },
        });
      }
    } finally {
      await doc.close();
    }
  });
});

describe('the room reserved for the signature', () => {
  const mark = { assetId: 'people:signature' };
  /**
   * The room a sealed signature's `/Contents` holds in the file, in bytes: the gap its byte
   * range leaves, without the two brackets, as hex digits.
   */
  const roomOf = (sealed: Signature): number => {
    const [start, firstLength, secondStart] = sealed.byteRange!;
    return (secondStart - start - firstLength - 2) / 2;
  };
  /** A CAdES signature over what was prepared, as a signing service would return it. */
  const cmsFor = (prepared: SignaturePrepared, signer: TestSigner) =>
    buildDetachedCms({
      digest: prepared.digest,
      hash: prepared.algorithm,
      profile: profileFor('ETSI.CAdES.detached'),
      signer,
    });

  it('sign() reserves the room the call asks for, and 8192 when it asks for none', async () => {
    const signer = await createTestSigner();
    for (const asked of [undefined, 32768]) {
      const doc = await openDoc();
      try {
        const { signature } = makeSignature(
          doc,
          { signingKey: signer },
          { stamp: stampStub(artwork) },
        );
        await signature.refresh();
        const result = await signature.sign({
          field: SIG,
          mark,
          ...(asked ? { contentsSizeBytes: asked } : {}),
        });
        expect(roomOf(result.signature), String(asked)).toBe(asked ?? 8192);
      } finally {
        await doc.close();
      }
    }
  });

  it("sign() with a signing service in the settings reserves the service's maxCmsBytes", async () => {
    const signer = await createTestSigner();
    const service = remoteSigner({
      sign: ({ digest, algorithm }) =>
        buildDetachedCms({ digest, hash: algorithm, profile: 'cades-b', signer }),
      maxCmsBytes: 12_000,
    });
    const doc = await openDoc();
    try {
      const { signature } = makeSignature(
        doc,
        { signingKey: service },
        { stamp: stampStub(artwork) },
      );
      await signature.refresh();
      // As the viewer's own button signs: the call names no room.
      const result = await signature.sign({ field: SIG, mark });
      expect(roomOf(result.signature)).toBe(12_288);
    } finally {
      await doc.close();
    }
  });

  it('prepareSignature() reserves the room the call asks for, also with a timestamp authority', async () => {
    const signer = await createTestSigner();
    const timestampAuthority = await createTestTimestampAuthority();
    const doc = await openDoc();
    try {
      const { signature } = makeSignature(
        doc,
        { timestampAuthority },
        { stamp: stampStub(artwork) },
      );
      await signature.refresh();
      const prepared = await signature.prepareSignature({
        field: SIG,
        mark,
        contentsSizeBytes: 32768,
      });
      // The call's room, not the 16384 an authority is given when the call names none.
      expect(prepared.contentsSizeBytes).toBe(32768);
      const result = await signature.completeSignature(
        prepared.signingId,
        await cmsFor(prepared, signer),
      );
      expect(roomOf(result.signature)).toBe(32768);
      expect((await signature.validate())[0]!.timestamp).toMatchObject({ cryptography: 'valid' });
    } finally {
      await doc.close();
    }
  });

  it('a signature larger than the room is refused with the room to ask for, and that room takes it', async () => {
    const signer = await createTestSigner();
    const doc = await openDoc();
    try {
      const { signature } = makeSignature(doc, {}, { stamp: stampStub(artwork) });
      await signature.refresh();
      const small = await signature.prepareSignature({ field: SIG, mark, contentsSizeBytes: 1024 });
      const tooLarge = await cmsFor(small, signer);
      expect(tooLarge.byteLength).toBeGreaterThan(1024);
      await expect(signature.completeSignature(small.signingId, tooLarge)).rejects.toMatchObject({
        name: 'PluginError',
        code: 'operation-failed',
        details: { reason: 'too-large' },
        cause: { code: 'SignatureRefused' },
        message: expect.stringContaining('`contentsSizeBytes: 4096`'),
      });
      expect(signature.getPending()?.signingId).toBe(small.signingId);

      // The room the refusal names is one the plugin takes.
      await signature.cancelPending();
      const room = await signature.prepareSignature({ field: SIG, mark, contentsSizeBytes: 4096 });
      const result = await signature.completeSignature(room.signingId, await cmsFor(room, signer));
      expect(roomOf(result.signature)).toBe(4096);
    } finally {
      await doc.close();
    }
  });

  it('a room outside 256 bytes to 4 MiB is refused, and nothing is prepared', async () => {
    const doc = await openDoc();
    try {
      const { signature } = makeSignature(doc, {}, { stamp: stampStub(artwork) });
      await signature.refresh();
      for (const contentsSizeBytes of [255, 4 * 1024 * 1024 + 1, 8192.5]) {
        await expect(
          signature.prepareSignature({ field: SIG, mark, contentsSizeBytes }),
          String(contentsSizeBytes),
        ).rejects.toMatchObject({ name: 'PluginError', message: expect.stringMatching(/256/) });
        expect(signature.getPending()).toBeNull();
      }
      // The bounds themselves are rooms.
      for (const contentsSizeBytes of [256, 4 * 1024 * 1024]) {
        const prepared = await signature.prepareSignature({ field: SIG, mark, contentsSizeBytes });
        expect(prepared.contentsSizeBytes).toBe(contentsSizeBytes);
        await signature.cancelPending();
      }
    } finally {
      await doc.close();
    }
  });
});

describe('facts from every session', () => {
  it('fires onSigned, parks and releases the signing, and shows the sealed field for a signing another session completed', async () => {
    // The facts of an unsigned document, read from the real engine; the
    // document the plugin watches is a stub, so the remote events can be
    // delivered by hand.
    const doc = await openDoc();
    const unsigned = await doc.signatures.list();
    await doc.close();
    const field = unsigned.signatures[0]!;
    const sealed: Signature = {
      ...field,
      signed: true,
      coverage: 'whole-revision',
      revisionIndex: 1,
    };
    const protection = { ...unsigned.protection, judged: 'annotate' as const };
    const remote: EventOrigin = {
      kind: 'remote',
      sessionId: 'other-session',
      subject: 'alice',
      at: new Date(1).toISOString(),
      serverSequence: 7,
    };
    const { ctx, signature } = makeSignature({
      signatures: { list: async () => unsigned },
      security: { allows: () => true },
      forms: {},
    } as unknown as DocumentHandle);
    const events: SignatureChange[] = [];
    collectEvents(signature, events);
    await signature.refresh();
    expect(signature.getSignature(field.field)?.signed).toBe(false);

    ctx.emitDocumentEvent({
      type: 'signatures.prepared',
      // The mirror reads only the signing's id.
      ...({ signingId: 'remote-signing' } as SignaturePrepared),
      field: field.field,
      origin: remote,
    });
    expect(signature.getPending()).toEqual({ signingId: 'remote-signing', field: field.field });

    ctx.emitDocumentEvent({
      type: 'signatures.completed',
      signingId: 'remote-signing',
      origin: remote,
      status: 'completed',
      signature: sealed,
      version: { sha256: 'after', sizeBytes: 2 },
      previous: { sha256: 'before', byteLength: 1 },
      protection,
      meta: {},
    } as unknown as DocumentEvent);

    expect(signature.getPending()).toBeNull();
    expect(signature.getSignature(field.field)?.signed).toBe(true);
    expect(signature.getProtection()).toEqual(protection);
    expect(events.filter((event) => event.type === 'signed')).toEqual([
      {
        type: 'signed',
        field: field.field,
        origin: remote,
      },
    ]);
    expect(events.at(-1)).toMatchObject({ type: 'signed' });
    expect(events.some((event) => event.type === 'protectionChanged')).toBe(true);
  });
});

describe('the destination rule', () => {
  it('placeMark on a field follows the mode; elsewhere it is a stamp', async () => {
    const doc = await openDoc();
    const stamp = stampStub(artwork);
    try {
      const events: SignatureChange[] = [];
      const { signature: ask } = makeSignature(doc, { mode: 'ask' }, { stamp });
      collectEvents(ask, events);
      await ask.placeMark({ assetId: 'people:signature' }, { field: SIG });
      expect(events.at(-1)).toMatchObject({
        type: 'ask',
        field: SIG,
        mark: { assetId: 'people:signature' },
      });
      expect((await doc.signatures.list()).signatures[0]!.signed).toBe(false);

      await ask.placeMark(
        { assetId: 'people:signature' },
        { page: toPageRef(3), center: { x: 10, y: 10 } },
      );
      expect(stamp.placeAsset).toHaveBeenCalledWith(
        'people:signature',
        { page: toPageRef(3), center: { x: 10, y: 10 } },
        { documentId: 'doc-1' },
      );

      const { signature: visual } = makeSignature(doc, { mode: 'visual' }, { stamp });
      const seen: SignatureChange[] = [];
      collectEvents(visual, seen);
      await visual.placeMark({ assetId: 'people:signature' }, { field: SIG });
      expect(seen.at(-1)).toMatchObject({ type: 'filled' });
    } finally {
      await doc.close();
    }
  });
});

describe('an image field', () => {
  const INITIALS: FormFieldRef = { kind: 'fqn', name: 'initials' };

  it('takes the mark as its picture through the form, in every mode: it never signs or asks', async () => {
    const doc = await openDoc();
    const stamp = stampStub(artwork);
    try {
      for (const mode of ['sign', 'visual', 'ask'] as const) {
        const setButtonImage = vi.fn(async () => ({ field: {} }));
        const { signature } = makeSignature(
          doc,
          { mode },
          {
            stamp,
            form: {
              getFieldForWidget: () => null,
              // A push button that takes an image: the field an image field is.
              get: (ref: FormFieldRef) =>
                ref === INITIALS
                  ? { groupId: null, kind: 'pushbutton', takesImage: true }
                  : { groupId: null },
              setButtonImage,
            },
          },
        );
        const seen: SignatureChange[] = [];
        collectEvents(signature, seen);
        signature.setTarget(INITIALS);
        const result = await signature.placeMark(
          { assetId: 'people:signature' },
          { field: INITIALS },
        );
        expect(result).toEqual({ status: 'filled', field: INITIALS });
        // The asset's bytes, as the stamp plugin has them, through the form's own write.
        expect(setButtonImage).toHaveBeenCalledWith(INITIALS, { source: artwork }, undefined);
        expect(seen.some((event) => event.type === 'filled')).toBe(true);
        expect(seen.some((event) => event.type === 'ask')).toBe(false);
        // A field that took its mark is no longer the target.
        expect(signature.getTarget()).toBeNull();
      }
      // Nothing was signed.
      expect((await doc.signatures.list()).signatures[0]!.signed).toBe(false);
    } finally {
      await doc.close();
    }
  });

  it('is the only push button a mark goes into: any other is refused, and nothing is written', async () => {
    const LOGO: FormFieldRef = { kind: 'fqn', name: 'logo' };
    const doc = await openDoc();
    const stamp = stampStub(artwork);
    try {
      for (const mode of ['sign', 'visual', 'ask'] as const) {
        const setButtonImage = vi.fn(async () => ({ field: {} }));
        const { signature } = makeSignature(
          doc,
          { mode },
          {
            stamp,
            form: {
              getFieldForWidget: () => null,
              // A button that shows a picture and takes none: a logo.
              get: (ref: FormFieldRef) =>
                ref === LOGO
                  ? {
                      groupId: null,
                      kind: 'pushbutton',
                      name: 'logo',
                      hasImage: true,
                      takesImage: false,
                    }
                  : { groupId: null },
              setButtonImage,
            },
          },
        );
        const seen: SignatureChange[] = [];
        collectEvents(signature, seen);
        await expect(
          signature.placeMark({ assetId: 'people:signature' }, { field: LOGO }),
        ).rejects.toMatchObject({ code: 'invalid-input' });
        expect(setButtonImage).not.toHaveBeenCalled();
        expect(seen.some((event) => event.type === 'filled' || event.type === 'ask')).toBe(false);
        // The target is whatever the app names: the write is what refuses.
        signature.setTarget(LOGO);
        expect(signature.getTarget()).toEqual(LOGO);
      }
      expect((await doc.signatures.list()).signatures[0]!.signed).toBe(false);
    } finally {
      await doc.close();
    }
  });
});

describe('the armed mark over a field', () => {
  const sample = (pageObjectNumber: number, point: { x: number; y: number }): PointerSample =>
    ({
      phase: 'down',
      viewport: point,
      page: { ref: toPageRef(pageObjectNumber), point },
      modifiers: {},
    }) as unknown as PointerSample;

  it('captures only for a signatures-library mark over an unsigned signature widget', () => {
    const placeMark = vi.fn(async () => {});
    const signature = { placeMark, getSignature: () => null } as never;
    const stamp = stampStub(artwork);
    const hits: Record<string, ReturnType<typeof signatureField> | null> = {
      sig: signatureField(),
      text: signatureField({ kind: 'text', name: 'name' } as Partial<FormField>),
      signed: signatureField({ valueEntry: { kind: 'unsupported' } }),
      // Another person's signature field: its box is `disabled` for this user.
      theirs: signatureField({ name: 'their_signature' } as Partial<FormField>),
    };
    const objectNumberOf = (at: string) => (at === 'theirs' ? 10 : 9);
    let where: keyof typeof hits | 'nothing' = 'sig';
    const form = {
      getWidgetAt: () =>
        where === 'nothing'
          ? null
          : {
              annotObjectNumber: objectNumberOf(where),
              field: hits[where],
              box: { x: 0, y: 0, width: 1, height: 1 },
              imageBox: false,
            },
      listWidgets: () => [
        { annotObjectNumber: 9, disabled: false },
        { annotObjectNumber: 10, disabled: true },
      ],
    } as never;
    const handler = createArmedMarkHandler('doc-1', signature, form, stamp as never);
    expect(handler.enabledFor({ id: 'stamp', enables: new Set() } as never)).toBe(true);
    expect(handler.enabledFor({ id: 'pointer', enables: new Set() } as never)).toBe(false);

    // Over an unsigned signature field: the mark goes into the field, the tool disarms.
    expect(handler.onPointerDown(sample(3, { x: 0.5, y: 0.5 }))).toBe(true);
    expect(placeMark).toHaveBeenCalledWith(
      { assetId: 'people:signature' },
      { field: hits.sig!.ref },
    );
    expect(stamp.disarm).toHaveBeenCalledWith('doc-1');

    // Elsewhere the click stays a stamp placement (decline).
    where = 'text';
    expect(handler.onPointerDown(sample(3, { x: 0.5, y: 0.5 }))).toBe(false);
    where = 'nothing';
    expect(handler.onPointerDown(sample(3, { x: 0.5, y: 0.5 }))).toBe(false);
    // A signed field is final: consumed, nothing placed.
    where = 'signed';
    expect(handler.onPointerDown(sample(3, { x: 0.5, y: 0.5 }))).toBe(true);
    expect(placeMark).toHaveBeenCalledTimes(1);
    // Another person's field takes no mark from this user, by the image boxes' rule: consumed,
    // nothing written (no refused write to log), and the mark stays armed.
    where = 'theirs';
    expect(handler.onPointerDown(sample(3, { x: 0.5, y: 0.5 }))).toBe(true);
    expect(placeMark).toHaveBeenCalledTimes(1);
    expect(stamp.disarm).toHaveBeenCalledTimes(1);

    // A plain stamp (any other library) never captures.
    stamp.getArmedAsset.mockReturnValue({ id: 'std:Approved', libraryId: 'std', name: 'Approved' });
    where = 'sig';
    expect(handler.onPointerDown(sample(3, { x: 0.5, y: 0.5 }))).toBe(false);
    stamp.getArmedAsset.mockReturnValue(null as never);
    expect(handler.onPointerDown(sample(3, { x: 0.5, y: 0.5 }))).toBe(false);
  });

  it('fills an image box the user fills in, consumes one they may not, and leaves an action button and a logo a stamp', () => {
    const placeMark = vi.fn(async () => {});
    const signature = { placeMark, getSignature: () => null } as never;
    const stamp = stampStub(artwork);
    /** A push button and the hit on its box: an image box exactly when the button takes an image. */
    const hitOn = (objectNumber: number, name: string, takesImage: boolean, hasImage = false) => ({
      annotObjectNumber: objectNumber,
      field: signatureField({
        ref: { kind: 'objectNumber', objectNumber },
        name,
        kind: 'pushbutton',
        hasImage,
        takesImage,
        widgets: [{ objectNumber, page: toPageRef(3) }],
      } as Partial<FormField>),
      imageBox: takesImage,
    });
    const box = { x: 0, y: 0, width: 1, height: 1 };
    const hits = {
      mine: hitOn(9, 'initials', true),
      theirs: hitOn(10, 'their_initials', true),
      reset: hitOn(11, 'reset', false),
      // A picture in a button nobody fills in.
      logo: hitOn(12, 'logo', false, true),
    };
    // Their initials' box is `disabled` for this user, as the press reads it.
    const disabled: Record<number, boolean> = { 9: false, 10: true, 11: false, 12: false };
    let where: keyof typeof hits = 'theirs';
    const form = {
      getWidgetAt: () => ({ ...hits[where], box, rotation: 0, rect: box }),
      listWidgets: () =>
        Object.entries(disabled).map(([objectNumber, off]) => ({
          annotObjectNumber: Number(objectNumber),
          disabled: off,
        })),
    } as never;
    const handler = createArmedMarkHandler('doc-1', signature, form, stamp as never);

    // An image box that isn't theirs: consumed, nothing placed, the mark stays armed.
    expect(handler.onPointerDown(sample(3, { x: 0.5, y: 0.5 }))).toBe(true);
    expect(placeMark).not.toHaveBeenCalled();
    expect(stamp.disarm).not.toHaveBeenCalled();

    // An action button: declined, the click places a stamp.
    where = 'reset';
    expect(handler.onPointerDown(sample(3, { x: 0.5, y: 0.5 }))).toBe(false);
    expect(placeMark).not.toHaveBeenCalled();

    // A button that only shows a picture: declined too, so the stamp lands on the page and the
    // picture stays.
    where = 'logo';
    expect(handler.onPointerDown(sample(3, { x: 0.5, y: 0.5 }))).toBe(false);
    expect(placeMark).not.toHaveBeenCalled();
    expect(stamp.disarm).not.toHaveBeenCalled();

    // Their own image box: the mark goes in as its picture, the tool disarms.
    where = 'mine';
    expect(handler.onPointerDown(sample(3, { x: 0.5, y: 0.5 }))).toBe(true);
    expect(placeMark).toHaveBeenCalledWith(
      { assetId: 'people:signature' },
      { field: hits.mine.field.ref },
    );
    expect(stamp.disarm).toHaveBeenCalledWith('doc-1');
  });

  it('shows what a click does: the mark in a field it goes into, no preview and a no over one it doesn’t, the pointer’s elsewhere', () => {
    const signature = { placeMark: vi.fn(), getSignature: () => null } as never;
    const stamp = stampStub(artwork);
    const hover = (point: { x: number; y: number }) =>
      ({ ...sample(3, point), phase: 'move' }) as PointerSample;
    // Dana's signature field (9), 200 × 50, and Ada's (10), not hers: `disabled` for her.
    const box = { x: 100, y: 200, width: 200, height: 50 };
    const look = { border: null, borderWidth: 1, borderStyle: 'solid' as const };
    const widget = (objectNumber: number) =>
      ({ kind: 'objectNumber', page: toPageRef(3), objectNumber }) as const;
    const items = [9, 10].map((annotObjectNumber) => ({
      annotObjectNumber,
      ref: widget(annotObjectNumber),
      disabled: annotObjectNumber === 10,
      control: 'signature',
      box,
      rotation: 0,
      look,
    }));
    let where: 9 | 10 | null = 9;
    const form = {
      getWidgetAt: () =>
        where === null
          ? null
          : {
              annotObjectNumber: where,
              field: signatureField({ ref: { kind: 'objectNumber', objectNumber: where } }),
              box,
              rotation: 0,
              rect: box,
              imageBox: false,
            },
      listWidgets: () => items,
    } as never;
    const places: unknown[] = [];
    const cursors: Array<string | null> = [];
    // The armed mark is twice as wide as it is tall.
    const annotation = {
      getArmedStamp: () => ({ width: 120, height: 60 }),
      hoverGhostIn: (place: unknown) => places.push(place),
    } as never;
    const interaction = {
      claimCursor: (_token: string, cursor: string | null) => cursors.push(cursor),
    } as never;
    const handler = createArmedMarkHandler(
      'doc-1',
      signature,
      form,
      stamp as never,
      annotation,
      interaction,
    );

    // Over Dana's field: the mark sits in it, fitted whole and centred (100 × 50 in 200 × 50),
    // and says which box it sits in, so the form shows no placeholder under it.
    handler.onHover!(hover({ x: 150, y: 220 }));
    expect(places.at(-1)).toEqual({
      page: toPageRef(3),
      box: { x: 150, y: 200, width: 100, height: 50 },
      rot: 0,
      into: widget(9),
    });
    expect((places.at(-1) as { into: unknown }).into).toBe(items[0]!.ref);
    expect(cursors.at(-1)).toBeNull();
    // The same box on the next move: the same place, so nothing paints again.
    const first = places.at(-1);
    handler.onHover!(hover({ x: 160, y: 225 }));
    expect(places.at(-1)).toBe(first);

    // Over Ada's: no preview in the field, and the cursor says no.
    where = 10;
    handler.onHover!(hover({ x: 150, y: 220 }));
    expect(places.at(-1)).toBeNull();
    expect(cursors.at(-1)).toBe('not-allowed');

    // Anywhere else: the preview goes back to the pointer, and so does the cursor.
    where = null;
    handler.onHover!(hover({ x: 20, y: 20 }));
    expect(places.at(-1)).toBeNull();
    expect(cursors.at(-1)).toBeNull();

    // A stamp that isn't a person's mark never snaps into a field.
    where = 9;
    stamp.getArmedAsset.mockReturnValue({ id: 'std:Approved', libraryId: 'std', name: 'Approved' });
    handler.onHover!(hover({ x: 150, y: 220 }));
    expect(places.at(-1)).toBeNull();
    expect(cursors.at(-1)).toBeNull();
  });
});

describe('judging what a save would write', () => {
  it('re-judges the working copy after an edit, warns once, and keeps the persisted verdict apart', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner({ commonName: 'Working copy' });
    try {
      const { signature } = makeSignature(
        doc,
        { signingKey: signer, trust: { anchors: async () => [signer.certificate] } },
        { stamp: stampStub(artwork) },
      );
      const events: SignatureChange[] = [];
      collectEvents(signature, events);
      await signature.refresh();
      await signature.sign({ field: SIG, mark: { assetId: 'people:signature' } });
      await signature.validate();
      expect(signature.getVerdict(SIG)).toMatchObject({
        summary: 'valid',
        modifications: { verdict: 'unchanged', basis: 'persisted' },
      });

      // An unsaved ink stroke: the plugin re-judges the working copy on its
      // own. Commenting is allowed after an approval signature (Acrobat's
      // reading; corpus v3/88), so the verdict is "changed, permitted" and
      // nothing warns.
      const page = (await doc.pages.list()).pages[0]!;
      const ink = () =>
        doc.page(page.ref).annotations.create({
          subtype: 'ink',
          inkList: [
            [
              { x: 20, y: 20 },
              { x: 80, y: 60 },
            ],
          ],
          color: '#000000',
          strokeWidth: 2,
        } as never);
      const stroke = await ink();
      await settle(700);
      expect(signature.getVerdict(SIG)).toMatchObject({
        summary: 'valid',
        modifications: { verdict: 'permitted', basis: 'working-copy' },
      });
      expect(events.filter((event) => event.type === 'invalidating')).toHaveLength(0);

      // Remove the stroke: the document is the loaded one again, and the
      // plugin re-judges it as such: unchanged on the persisted basis (the
      // appearance stream left behind is an orphan the save never writes).
      await doc.page(page.ref).annotations.delete(stroke.annotation.ref);
      await settle(700);
      expect(signature.getVerdict(SIG)).toMatchObject({
        summary: 'valid',
        modifications: { verdict: 'unchanged', basis: 'persisted' },
      });

      // A new form field after an approval signature is not fill-in, signing
      // or commenting (corpus v3/86: "Form Fields Added", invalid): the
      // working copy is judged forbidden and the plugin warns, once.
      await doc.forms.create({ kind: 'text', name: 'late_field' } as never);
      await settle(700);
      expect(signature.getVerdict(SIG)).toMatchObject({
        summary: 'invalid',
        modifications: { verdict: 'forbidden', basis: 'working-copy' },
      });
      const warnedVerdict = signature.getVerdict(SIG);
      const warnings = events.filter((event) => event.type === 'invalidating');
      expect(warnings).toHaveLength(1);
      // The field ref is the durable one the snapshot carries (object number).
      expect(warnings[0]).toMatchObject({ field: { kind: 'objectNumber' } });
      expect((warnings[0] as { detail: string }).detail).toMatch(/field/i);

      // A second forbidden edit changes nothing about the verdict: no second warning.
      await doc.forms.create({ kind: 'text', name: 'later_field' } as never);
      await settle(700);
      expect(events.filter((event) => event.type === 'invalidating')).toHaveLength(1);

      // The loaded bytes still say valid: that is what a file on disk says.
      const current = signature.getDocumentVerdict();
      expect(current?.invalidationPredicted).toBe(true);
      const persisted = await signature.validate({ until: 'persisted' });
      expect(signature.getDocumentVerdict()).toBe(current);
      expect(signature.getVerdict(SIG)?.invalidationPredicted).toBe(true);
      expect(persisted[0]!.summary).toBe('valid');
      expect(persisted[0]!.modifications.basis).toBe('persisted');
      // The working-copy verdict says so itself, beside what a save would write.
      expect(warnedVerdict).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'valid',
        invalidationPredicted: true,
      });
    } finally {
      await doc.close();
    }
  });

  it('does not warn about a signature that is invalid in the loaded file', async () => {
    const signer = await createTestSigner({ commonName: 'Invalid as loaded' });
    // A signed file with one signed byte changed, in the name the file states.
    const signing = await openDoc();
    let changed: Uint8Array;
    try {
      const { signature } = makeSignature(
        signing,
        { signingKey: signer },
        { stamp: stampStub(artwork) },
      );
      await signature.refresh();
      await signature.sign({
        field: SIG,
        mark: { assetId: 'people:signature' },
        signer: { name: 'Ada Lovelace' },
      });
      changed = new Uint8Array(await signing.download());
    } finally {
      await signing.close();
    }
    const at = new TextDecoder('latin1').decode(changed).indexOf('Ada Lovelace');
    expect(at).toBeGreaterThan(0);
    changed[at] = 'B'.charCodeAt(0);

    const doc = await engine.open(
      { kind: 'bytes', id: `sig-plugin-${++openCount}`, bytes: changed },
      { scope: ['*'] },
    );
    try {
      // An edit made before anything judged the signature: the first verdict already counts
      // unsaved edits, and has no earlier one to compare with.
      const page = (await doc.pages.list()).pages[0]!;
      await doc.page(page.ref).annotations.create({
        subtype: 'ink',
        inkList: [
          [
            { x: 20, y: 20 },
            { x: 80, y: 60 },
          ],
        ],
        color: '#000000',
        strokeWidth: 2,
      } as never);
      const { signature } = makeSignature(doc, {
        trust: { anchors: async () => [signer.certificate] },
      });
      const events: SignatureChange[] = [];
      collectEvents(signature, events);
      await signature.refresh();
      await signature.validate();
      expect(signature.getVerdict(SIG)).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        integrity: 'invalid',
        modifications: { verdict: 'permitted', basis: 'working-copy' },
      });

      // Nor does an edit the signature forbids: the file was invalid before it.
      await doc.forms.create({ kind: 'text', name: 'late_field' } as never);
      await settle(700);
      expect(signature.getVerdict(SIG)).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'invalid',
        invalidationPredicted: false,
        modifications: { verdict: 'forbidden', basis: 'working-copy' },
      });
      expect(events.filter((event) => event.type === 'invalidating')).toHaveLength(0);
    } finally {
      await doc.close();
    }
  });

  it('offers the first signature as a choice when certification is allowed', async () => {
    const doc = await openDoc();
    const signer = await createTestSigner();
    try {
      const { signature } = makeSignature(
        doc,
        { signingKey: signer, allowCertify: true },
        { stamp: stampStub(artwork) },
      );
      const events: SignatureChange[] = [];
      collectEvents(signature, events);
      await signature.refresh();
      // Mode 'sign', but nothing is signed yet and a certification is on the
      // table: the chrome decides (its dialog), the plugin does not seal.
      await signature.placeMark({ assetId: 'people:signature' }, { field: SIG });
      expect(events.at(-1)).toMatchObject({ type: 'ask', field: SIG });
      expect((await doc.signatures.list()).signatures[0]!.signed).toBe(false);
      // The chrome's answer: certify with P=3.
      const result = await signature.sign({
        field: SIG,
        mark: { assetId: 'people:signature' },
        certify: { permission: 3 },
      });
      expect(result.protection).toMatchObject({ enforced: 'annotate', judged: 'annotate' });
    } finally {
      await doc.close();
    }
  });
});

describe('validation data', () => {
  const MARK = { assetId: 'people:signature' } as const;
  const total = (added: { certificates: number; ocspResponses: number; crls: number }) =>
    added.certificates + added.ocspResponses + added.crls;

  /** A signer from a certificate authority that answers, a timestamp authority, and who is trusted. */
  async function setUp() {
    const ca = await createTestCertificateAuthority();
    const signer = await ca.issueSigner({ commonName: 'Ada' });
    const timestampAuthority = await createTestTimestampAuthority();
    const trust = {
      anchors: async () => [ca.certificate],
      timestampAnchors: async () => [timestampAuthority.certificate],
    };
    return { ca, signer, timestampAuthority, trust };
  }
  /** A source no authority answers through. */
  const silent = {
    fetch: async (): Promise<Uint8Array> => {
      throw new Error('nobody answers');
    },
  };

  it('checks a signed file on open when the app provides a validation source', async () => {
    const doc = await openDoc();
    try {
      const { ca, signer, trust } = await setUp();
      await signDocument(doc, { field: SIG, key: signer });
      const { signature } = makeSignature(doc, { trust, validationRevocation: ca.revocation });
      await new Promise<void>((resolve) => signature.onValidated(() => resolve()));
      expect(signature.getVerdict(SIG)).toMatchObject({ summary: 'valid', revocation: 'good' });
      expect(signature.canAddValidationInfo()).toBe(false);
    } finally {
      await doc.close();
    }
  });

  it('uses only the opt-in validation source for a signed file and leaves the file untouched', async () => {
    const doc = await openDoc();
    try {
      const { ca, signer, trust } = await setUp();
      await signDocument(doc, { field: SIG, key: signer });
      const signing = { fetch: vi.fn(ca.revocation.fetch.bind(ca.revocation)) };
      const reading = { fetch: vi.fn(ca.revocation.fetch.bind(ca.revocation)) };
      const { signature } = makeSignature(doc, { trust, revocation: signing });
      const check = async () => (await signature.validate())[0]!;
      expect((await check()).revocation).toBe('unknown');
      expect(signing.fetch).not.toHaveBeenCalled();

      signature.updateSettings({ validationRevocation: reading, revocation: null });
      expect(signature.canAddValidationInfo()).toBe(false);
      expect((await check()).revocation).toBe('good');
      expect(reading.fetch).toHaveBeenCalled();
      expect(signing.fetch).not.toHaveBeenCalled();
      expect(await doc.signatures.getValidationInfo()).toMatchObject({
        certificates: [],
        ocspResponses: [],
        crls: [],
      });

      signature.updateSettings({ validationRevocation: silent });
      expect((await check()).revocation).toBe('unknown');
      ca.revoke(signer, { at: new Date(Date.now() - 60_000), reason: 'key-compromise' });
      signature.updateSettings({ validationRevocation: reading });
      expect(await check()).toMatchObject({ revocation: 'revoked', summary: 'invalid' });
      signature.updateSettings({ validationRevocation: null });
      expect((await check()).revocation).toBe('unknown');
    } finally {
      await doc.close();
    }
  });

  it('follows a seal when `revocation` is set, and the verdict reads enabled', async () => {
    const doc = await openDoc();
    try {
      const { ca, signer, timestampAuthority, trust } = await setUp();
      const { signature } = makeSignature(
        doc,
        { signingKey: signer, timestampAuthority, revocation: ca.revocation, trust },
        { stamp: stampStub(artwork) },
      );
      expect(signature.canAddValidationInfo()).toBe(true);

      const result = await signature.sign({ field: SIG, mark: MARK });
      expect(result.signature).toMatchObject({ fieldName: 'sig', signed: true });
      expect(result.validationInfoError).toBeNull();
      expect(result.validationInfo).toMatchObject({ documentTimestamp: null });
      expect(result.validationInfo!.added.ocspResponses).toBeGreaterThan(0);
      expect(signature.isBusy()).toBe(false);

      const [verdict] = await signature.validate();
      expect(verdict).toMatchObject({
        summary: 'valid',
        revocation: 'good',
        longTerm: { enabled: true, documentTimestampedAt: null, missing: [] },
      });
      // Nothing is left to add: asking again stores nothing.
      const again = await signature.addValidationInfo(SIG);
      expect(total(again.added)).toBe(0);
    } finally {
      await doc.close();
    }
  });

  it('adds a document timestamp after the data with `documentTimestamp`, once', async () => {
    const doc = await openDoc();
    try {
      const { ca, signer, timestampAuthority, trust } = await setUp();
      const { signature } = makeSignature(
        doc,
        {
          signingKey: signer,
          timestampAuthority,
          revocation: ca.revocation,
          documentTimestamp: true,
          trust,
        },
        { stamp: stampStub(artwork) },
      );
      const result = await signature.sign({ field: SIG, mark: MARK });
      expect(result.validationInfoError).toBeNull();
      expect(result.validationInfo!.documentTimestamp).not.toBeNull();

      const fields = (await doc.signatures.list()).signatures;
      expect(fields.map((field) => [field.fieldName, field.kind, field.signed])).toEqual([
        ['sig', 'signature', true],
        ['Timestamp1', 'timestamp', true],
      ]);
      const verdicts = await signature.validate();
      const signed = verdicts.find((verdict) => verdict.signature.fieldName === 'sig')!;
      expect(signed.longTerm.enabled).toBe(true);
      expect(signed.longTerm.documentTimestampedAt).not.toBeNull();

      // The answers are in the file and a timestamp covers them: a second call adds neither.
      const again = await signature.addValidationInfo();
      expect(again).toEqual({
        added: { certificates: 0, ocspResponses: 0, crls: 0 },
        documentTimestamp: null,
      });
      expect((await doc.signatures.list()).signatures).toHaveLength(2);
    } finally {
      await doc.close();
    }
  });

  it('never undoes the signature: a failure is in the result, and the data can be added later', async () => {
    const doc = await openDoc();
    try {
      const { ca, signer, timestampAuthority, trust } = await setUp();
      const { signature } = makeSignature(
        doc,
        { signingKey: signer, timestampAuthority, revocation: silent, trust },
        { stamp: stampStub(artwork) },
      );
      const result = await signature.sign({ field: SIG, mark: MARK });
      expect(result.signature.signed).toBe(true);
      expect(result.validationInfo).toBeNull();
      // The address that did not answer is named, as for a timestamp authority.
      const unanswered = {
        code: 'operation-failed',
        details: { source: expect.stringContaining('test-authority.example') },
        cause: { code: 'Network' },
      };
      expect(result.validationInfoError).toMatchObject(unanswered);
      expect((await doc.signatures.getValidationInfo()).ocspResponses).toHaveLength(0);
      expect((await signature.validate())[0]!.longTerm.enabled).toBe(false);
      await expect(signature.addValidationInfo(SIG)).rejects.toMatchObject(unanswered);

      // The authority answers again: the same call now covers the signature.
      signature.updateSettings({ revocation: ca.revocation });
      const added = await signature.addValidationInfo(SIG);
      expect(added.added.ocspResponses).toBeGreaterThan(0);
      expect((await signature.validate())[0]!.longTerm.enabled).toBe(true);
    } finally {
      await doc.close();
    }
  });

  it('says what is in the file when the document timestamp fails after the data', async () => {
    const doc = await openDoc();
    try {
      const { ca, signer, timestampAuthority, trust } = await setUp();
      const down: CmsSigner = {
        kind: 'cms',
        sign: async () => {
          throw new Error('the authority is down');
        },
      };
      const { signature } = makeSignature(
        doc,
        {
          signingKey: signer,
          timestampAuthority: down,
          revocation: ca.revocation,
          documentTimestamp: true,
          trust,
        },
        { stamp: stampStub(artwork) },
      );
      // The signature's own timestamp comes from an authority that answers.
      const result = await signature.sign({ field: SIG, mark: MARK, timestampAuthority });
      expect(result.signature.signed).toBe(true);
      expect(result.validationInfo).toMatchObject({ documentTimestamp: null });
      expect(result.validationInfo!.added.ocspResponses).toBeGreaterThan(0);
      expect(result.validationInfoError).toMatchObject({ code: 'operation-failed' });
      expect((await doc.signatures.list()).signatures).toHaveLength(1);
    } finally {
      await doc.close();
    }
  });

  it('is skipped for a signer of one group, and refused by name', async () => {
    const doc = await openDoc();
    try {
      const { ca, signer, timestampAuthority, trust } = await setUp();
      // The session of someone who may sign this field's group and has no `doc.sign`.
      const asGroupSigner = new Proxy(doc, {
        get(target, key) {
          if (key === 'security') {
            return {
              allows: (permission: string) =>
                permission !== 'doc.sign' && target.security.allows(permission as never),
              allowsAnnotation: () => true,
              allowsField: () => true,
            };
          }
          const value = Reflect.get(target, key) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const { signature } = makeSignature(
        asGroupSigner,
        { signingKey: signer, timestampAuthority, revocation: ca.revocation, trust },
        { stamp: stampStub(artwork), form: { get: () => ({ groupId: 'buyer' }) } },
      );
      expect(signature.canSign(SIG)).toBe(true);
      expect(signature.canAddValidationInfo()).toBe(false);
      const result = await signature.sign({ field: SIG, mark: MARK });
      expect(result.signature.signed).toBe(true);
      expect(result).toMatchObject({ validationInfo: null, validationInfoError: null });
      await expect(signature.addValidationInfo(SIG)).rejects.toMatchObject({
        code: 'permission-denied',
        permission: 'doc.sign',
      });
    } finally {
      await doc.close();
    }
  });

  it('needs its settings, and a signed field', async () => {
    const doc = await openDoc();
    try {
      const { ca, signer, timestampAuthority, trust } = await setUp();
      const { signature } = makeSignature(
        doc,
        { signingKey: signer, timestampAuthority },
        { stamp: stampStub(artwork) },
      );
      await signature.refresh();
      expect(signature.canAddValidationInfo()).toBe(false);
      // Without `revocation` nothing follows a seal, and nothing is reported.
      const result = await signature.sign({ field: SIG, mark: MARK });
      expect(result).toMatchObject({ validationInfo: null, validationInfoError: null });
      await expect(signature.addValidationInfo(SIG)).rejects.toMatchObject({
        code: 'invalid-input',
      });

      signature.updateSettings({ revocation: ca.revocation });
      // Someone to ask, and nobody to trust: still not.
      expect(signature.canAddValidationInfo()).toBe(false);
      signature.updateSettings({ trust });
      expect(signature.canAddValidationInfo()).toBe(true);
      await expect(
        signature.addValidationInfo({ kind: 'fqn', name: 'no-such-field' }),
      ).rejects.toMatchObject({ code: 'not-found' });

      signature.updateSettings({ documentTimestamp: true, timestampAuthority: null });
      await expect(signature.addValidationInfo(SIG)).rejects.toMatchObject({
        code: 'invalid-input',
        message: expect.stringContaining('timestampAuthority'),
      });
      expect((await doc.signatures.getValidationInfo()).ocspResponses).toHaveLength(0);
    } finally {
      await doc.close();
    }
  });

  it('judges again when anyone adds validation data', async () => {
    const doc = await openDoc();
    try {
      const { ca, signer, timestampAuthority, trust } = await setUp();
      const { signature } = makeSignature(
        doc,
        { signingKey: signer, timestampAuthority, trust },
        { stamp: stampStub(artwork) },
      );
      await signature.sign({ field: SIG, mark: MARK });
      expect((await signature.validate())[0]!.longTerm.enabled).toBe(false);

      // Not through the plugin: another part of the app, or another session.
      const enabled = new Promise<void>((done) => {
        signature.onValidated(({ verdicts }) => {
          if (verdicts[0]?.longTerm.enabled) done();
        });
      });
      await addValidationInfo(doc, { trust, revocation: ca.revocation });
      await enabled;
      expect(signature.getVerdict(SIG)!.longTerm.enabled).toBe(true);
    } finally {
      await doc.close();
    }
  });
});
