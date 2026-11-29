import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
  ViewEncapsulation,
} from '@angular/core';
import { EpdfDocumentGate, provideEmbedPdf } from '@embedpdf/angular/runtime';
import type { OpenInput } from '@embedpdf/angular/runtime';
import { EpdfPageTemplate, EpdfStage, withStage } from '@embedpdf/angular/stage';
import { EpdfRenderLayer, withRender } from '@embedpdf/angular/render';
import { withInteraction } from '@embedpdf/angular/interaction';
import { withActions } from '@embedpdf/angular/actions';
import { EpdfForm, EpdfFormLayer, withForm } from '@embedpdf/angular/form';
import type { FormValuesValidation } from '@embedpdf/angular/form';
import { localEngine } from '@embedpdf/engine';

// [!doc-source invoice]
const invoice = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/invoice.pdf');
  return { kind: 'bytes', id: 'invoice', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

// An order as a backend might send it: a quantity that is no number, a date that is no date.
const ORDER = { 'billing.name': 'Ada Lovelace', 'invoice.license.qty': 'two', date: 'next week' };

@Component({
  selector: 'demo-root',
  imports: [EpdfDocumentGate, EpdfStage, EpdfPageTemplate, EpdfRenderLayer, EpdfFormLayer],
  providers: [
    provideEmbedPdf(
      { engine: () => localEngine(), initialDocuments: [{ source: invoice }] },
      withStage(),
      withRender(),
      withInteraction(),
      withForm(),
      // The form's own rules are scripts: they run with JavaScript on in the actions plugin.
      withActions({ javascript: { enabled: true } }),
    ),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './validate-values.css',
  encapsulation: ViewEncapsulation.None,
  template: `
    <ng-container *epdfDocumentGate="let document; fallback: loading">
      <div class="toolbar">
        <button type="button" class="button" (click)="importOrder()">Import an order</button>
        <button type="button" class="button" (click)="checkValues()">Check the values</button>
      </div>
      @if (check(); as check) {
        @if (check.valid) {
          <output class="readout passed">Every value passes its field’s rules</output>
        } @else {
          <ul class="problems">
            @for (field of check.missing; track field.name) {
              <li>
                <b>{{ field.name }}</b
                >: the form asks for a value
              </li>
            }
            @for (problem of check.invalid; track problem.field.name) {
              <li>
                <b>{{ problem.field.name }}</b
                >: {{ problem.message ?? 'its rule refuses the value' }}
              </li>
            }
          </ul>
        }
      } @else {
        <output class="readout">Not checked yet</output>
      }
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
  protected readonly check = signal<FormValuesValidation | null>(null);

  /** importValues() writes the values as one change. It runs no field's own rule. */
  protected async importOrder() {
    await this.form.importValues(ORDER);
    this.check.set(null);
  }

  /** Check every value against its field's own rules, and go to the first problem. */
  protected async checkValues() {
    const result = await this.form.validateValues();
    this.check.set(result);
    const first = result.missing[0] ?? result.invalid[0]?.field;
    if (first) this.form.focus(first.ref);
  }
}
