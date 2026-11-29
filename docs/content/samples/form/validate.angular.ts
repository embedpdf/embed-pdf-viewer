import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  untracked,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { EpdfDocumentGate, provideEmbedPdf } from '@embedpdf/angular/runtime';
import type { OpenInput } from '@embedpdf/angular/runtime';
import { EpdfPageTemplate, EpdfStage, withStage } from '@embedpdf/angular/stage';
import { EpdfRenderLayer, withRender } from '@embedpdf/angular/render';
import { withInteraction } from '@embedpdf/angular/interaction';
import { EpdfForm, EpdfFormLayer, toFieldRef, withForm } from '@embedpdf/angular/form';
import { localEngine } from '@embedpdf/engine';

// [!doc-source forms]
const forms = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/forms.pdf');
  return { kind: 'bytes', id: 'forms', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

@Component({
  selector: 'demo-root',
  imports: [EpdfDocumentGate, EpdfStage, EpdfPageTemplate, EpdfRenderLayer, EpdfFormLayer],
  providers: [
    provideEmbedPdf(
      { engine: () => localEngine(), initialDocuments: [{ source: forms }] },
      withStage(),
      withRender(),
      withInteraction(),
      // A required field that is still empty has an edge in this color.
      withForm({ fields: { required: '#b45309' } }),
    ),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './validate.css',
  encapsulation: ViewEncapsulation.None,
  template: `
    <ng-container *epdfDocumentGate="let document; fallback: loading">
      <div class="toolbar">
        <button type="button" class="button" (click)="submit()">Submit</button>
        <output class="readout" [class.missing]="!check().valid">
          {{ check().required.length - check().missing.length }} of
          {{ check().required.length }} required fields filled in
        </output>
      </div>
      <epdf-stage class="stage">
        <ng-template epdfPage>
          <epdf-render-layer />
          <epdf-form-layer />
        </ng-template>
      </epdf-stage>
    </ng-container>

    <ng-template #loading><p class="loading">Loading…</p></ng-template>
  `,
})
export class App {
  private readonly form = inject(EpdfForm);
  private readonly stage = viewChild(EpdfStage);
  private started = false;

  /** The required fields, and the ones still empty. */
  protected readonly check = computed(() => {
    this.form.fields(); // again when a field is filled in
    return this.form.validate();
  });

  constructor() {
    // Fill in a name once the form is read, so one of its required fields is done.
    effect(() => {
      if (this.form.status() !== 'ready' || !this.stage() || this.started) return;
      this.started = true;
      untracked(() => {
        void this.form.setValue(toFieldRef('name'), { value: 'Ada Lovelace' });
      });
    });
  }

  /** Submit: put the cursor in the first field the form still asks for. */
  protected submit() {
    const first = this.check().missing[0];
    if (first) this.form.focus(first.ref);
  }
}
