/**
 * A required field in the form layer: its control says so to a screen reader, whatever the
 * settings, and once `fields.required` gives a color, one of the user's that is still empty has
 * its edge in it, until it holds something. A signature field holds something with a mark drawn
 * in it, before it is signed.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Engine, PageRef } from '@embedpdf/core';
import { pageTransform } from '@embedpdf/core-geometry';
import { createLocalEngine } from '@embedpdf/engine';
import { createPageContext, EPDF_PAGE } from '@embedpdf/angular/runtime';
import { withInteraction } from '@embedpdf/angular/interaction';
import { EpdfForm, EpdfFormLayer, FormToken, withForm } from '@embedpdf/angular/form';
import { EpdfSignature, withSignature } from '@embedpdf/angular/signature';
import { kernelOf, mount, viewerHost } from './fixtures';

const here = dirname(fileURLToPath(import.meta.url));
const blank = resolve(here, '../../../engine/main/test/fixtures/hello_world.pdf');
const wasm = resolve(here, '../../../engine/runtime/npm/wasm32/lib/embedpdf.wasm');
/** A one-page PDF to draw into a signature field as its mark. */
const artwork = resolve(here, '../../../engine/main/test/fixtures/signature_artwork.pdf');

/** The edge a box shows, as the layer writes it. */
const edge = (color: string) => `inset 0 0 0 1px ${color}`;
const REQUIRED = '#b45309';
const REQUIRED_EDGE = edge(`var(--epdf-form-field-required, ${REQUIRED})`);

/**
 * The real engine. happy-dom's browser-shaped globals would steer the wasm toward fetch(): hand
 * it over.
 */
async function realEngine(): Promise<Engine> {
  const wasmBinary = new Uint8Array(await readFile(wasm));
  return createLocalEngine({ runtime: { prefer: 'wasm', wasmBinary } });
}

const LETTER = { width: 612, height: 792 };

/** The page, at scale 1 from the top-left corner of the screen, once the test names it. */
const shownPage = signal<{ documentId: string; ref: PageRef } | null>(null);

/** A page with the form layer on it, as a Stage's page has it. */
@Component({
  selector: 'test-required-page',
  imports: [EpdfFormLayer],
  providers: [
    {
      provide: EPDF_PAGE,
      useFactory: () =>
        createPageContext({
          documentId: () => shownPage()!.documentId,
          ref: () => shownPage()!.ref,
          view: () => 'test-view',
          pageIndex: signal(0),
          frame: signal({ top: 0, right: 0, bottom: 0, left: 0 }),
          transform: signal(
            pageTransform({ pageSize: LETTER, rotation: 0, scale: 1, baseScale: 1, dpr: 1 }),
          ),
          getRect: () => new DOMRect(0, 0, LETTER.width, LETTER.height),
        }),
    },
  ],
  template: `<div data-layer="form"><epdf-form-layer /></div>`,
})
class RequiredPage {}

@Component({
  selector: 'test-required-shell',
  imports: [RequiredPage],
  template: `
    @if (page()) {
      <test-required-page />
    }
  `,
})
class RequiredShell {
  protected readonly page = shownPage;
}

afterEach(() => {
  shownPage.set(null);
  TestBed.resetTestingModule();
});

describe('a required field', () => {
  it(
    'says so on its control, and shows the required edge while it is empty, once a color is given',
    { timeout: 60_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(blank));
      const fixture = await mount(
        viewerHost({
          template: '<test-required-shell />',
          imports: [RequiredShell],
          // The viewer's own engine: destroyed after the kernel, when the test's module goes.
          config: {
            engine: realEngine,
            initialDocuments: [{ source: { kind: 'bytes', id: 'blank', bytes } }],
          },
          features: [withInteraction(), withForm(), withSignature()],
        }),
      );
      await vi.waitFor(() => expect(kernelOf(fixture).tryCapability(FormToken)).toBeTruthy(), {
        timeout: 20_000,
      });
      const form = fixture.debugElement.injector.get(EpdfForm);
      await form.refresh();
      const page = kernelOf(fixture).documents.getPage(0, 'blank')!.ref;
      const at = (y: number, width = 160, height = 20) => ({ x: 72, y, width, height });
      const text = (name: string, y: number, required: boolean) =>
        form.create({ kind: 'text', name, required, widgets: [{ page: page, rect: at(y) }] });
      await text('who', 100, true);
      await text('mail', 130, true);
      await text('plain', 160, false);
      await form.create({
        kind: 'checkbox',
        name: 'agree',
        required: true,
        widgets: [{ page: page, rect: at(190, 18, 18) }],
      });
      await form.create({
        kind: 'radio',
        name: 'plan',
        required: true,
        widgets: [
          { page: page, rect: at(220, 18, 18), exportValue: 'monthly' },
          { page: page, rect: { ...at(220, 18, 18), x: 120 }, exportValue: 'yearly' },
        ],
      });
      const options = [
        { label: 'Netherlands', value: 'NL' },
        { label: 'Belgium', value: 'BE' },
      ];
      await form.create({
        kind: 'combobox',
        name: 'country',
        required: true,
        options,
        widgets: [{ page: page, rect: at(250) }],
      });
      await form.create({
        kind: 'listbox',
        name: 'regions',
        required: true,
        options,
        widgets: [{ page: page, rect: at(280, 160, 40) }],
      });
      await form.create({
        kind: 'signature',
        name: 'sign',
        required: true,
        widgets: [{ page: page, rect: at(340, 160, 48) }],
      });
      await form.setValue({ kind: 'fqn', name: 'mail' }, { value: 'dana@fernquill.example' });

      shownPage.set({ documentId: 'blank', ref: page });
      await fixture.whenStable();
      const layer = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
        '[data-layer="form"]',
      )!;
      const control = (label: string) =>
        layer.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
      const boxOf = (label: string) => control(label).parentElement as HTMLElement;
      const required = (label: string) => control(label).getAttribute('aria-required');

      // The control of a required field says so: a text box, filled in or not, a checkbox, a
      // dropdown and a list.
      await vi.waitFor(async () => {
        await fixture.whenStable();
        expect(control('who')).not.toBeNull();
      });
      for (const label of ['who', 'mail', 'agree', 'country', 'regions']) {
        expect(required(label)).toBe('true');
      }
      // A radio button doesn't: the state is a radio group's, and the buttons have no group
      // element around them.
      expect(control('plan: monthly').hasAttribute('aria-required')).toBe(false);
      expect(control('plan: yearly').hasAttribute('aria-required')).toBe(false);
      // One that isn't required says nothing, and a button has no such state.
      expect(control('plain').hasAttribute('aria-required')).toBe(false);
      expect(control('sign').tagName).toBe('BUTTON');
      expect(control('sign').hasAttribute('aria-required')).toBe(false);

      // With no color given, a required field has the edge every field of the user's has.
      const plainEdge = boxOf('plain').style.boxShadow;
      expect(plainEdge).toContain('--epdf-form-field-border');
      expect(boxOf('who').style.boxShadow).toBe(plainEdge);
      expect(control('agree').style.boxShadow).toBe(plainEdge);
      expect(layer.innerHTML).not.toContain('--epdf-form-field-required');

      // A color is given: the required fields that are still empty have their edge in it.
      form.updateSettings({ fields: { required: REQUIRED } });
      await vi.waitFor(async () => {
        await fixture.whenStable();
        expect(boxOf('who').style.boxShadow).toBe(REQUIRED_EDGE);
      });
      // A checkbox and a radio button are their own box.
      expect(control('agree').style.boxShadow).toBe(REQUIRED_EDGE);
      expect(control('plan: monthly').style.boxShadow).toBe(REQUIRED_EDGE);
      expect(control('plan: yearly').style.boxShadow).toBe(REQUIRED_EDGE);
      expect(boxOf('country').style.boxShadow).toBe(REQUIRED_EDGE);
      expect(boxOf('sign').style.boxShadow).toBe(REQUIRED_EDGE);
      // A list draws its own border in the same color (`listBoxStyleOf`, tested in
      // `@embedpdf/web`): happy-dom keeps no border color that holds a `var()`.
      // One that holds a value, and one that isn't required, keep the edge they had.
      expect(boxOf('mail').style.boxShadow).toBe(plainEdge);
      expect(boxOf('plain').style.boxShadow).toBe(plainEdge);

      // Filled in, each loses the edge: the name, the checkbox, the whole radio group.
      await form.setValue({ kind: 'fqn', name: 'who' }, { value: 'Dana Smith' });
      await form.setValue({ kind: 'fqn', name: 'agree' }, { checked: true });
      await form.setValue({ kind: 'fqn', name: 'plan' }, { value: 'yearly' });
      await vi.waitFor(async () => {
        await fixture.whenStable();
        expect(boxOf('who').style.boxShadow).toBe(plainEdge);
      });
      expect(control('agree').style.boxShadow).toBe(plainEdge);
      expect(control('plan: monthly').style.boxShadow).toBe(plainEdge);
      // Still required, so still said.
      expect(required('who')).toBe('true');

      // A mark drawn into the signature field, without signing, fills it in: the edge goes, and
      // the form asks no more of it. Taken out, both are back.
      const signature = fixture.debugElement.injector.get(EpdfSignature);
      const signField = { kind: 'fqn' as const, name: 'sign' };
      const missing = () => form.validate().missing.map((field) => field.name);
      expect(missing()).toEqual(['country', 'regions', 'sign']);
      await signature.fillField(signField, { source: new Uint8Array(await readFile(artwork)) });
      await vi.waitFor(async () => {
        await fixture.whenStable();
        expect(boxOf('sign').style.boxShadow).toBe(plainEdge);
      });
      expect(missing()).toEqual(['country', 'regions']);
      await signature.clearField(signField);
      await vi.waitFor(async () => {
        await fixture.whenStable();
        expect(boxOf('sign').style.boxShadow).toBe(REQUIRED_EDGE);
      });
      expect(missing()).toEqual(['country', 'regions', 'sign']);

      // The color taken away again, no field shows the edge.
      form.updateSettings({ fields: { required: null } });
      await vi.waitFor(async () => {
        await fixture.whenStable();
        expect(boxOf('sign').style.boxShadow).toBe(plainEdge);
      });
      expect(boxOf('country').style.boxShadow).toBe(plainEdge);
    },
  );
});
