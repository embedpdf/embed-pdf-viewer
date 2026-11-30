import { Component, computed, inject } from '@angular/core';
import { EpdfForm } from '@embedpdf/angular/form';
import { FinishButton } from './finish';

@Component({
  selector: 'app-guide',
  imports: [FinishButton],
  template: `
    <div class="guide">
      {{ check().required.length - check().missing.length }} of {{ check().required.length }}
      <button
        [disabled]="check().missing.length === 0"
        (click)="form.focusNext({ required: true, empty: true, wrap: true })"
      >
        Next
      </button>
      <app-finish-button />
    </div>
  `,
})
export class Guide {
  protected readonly form = inject(EpdfForm);

  protected readonly check = computed(() => {
    this.form.fields(); // again when a field is filled in
    return this.form.validate();
  });

  constructor() {
    // The signer starts: their name, their email address and today's date are written.
    void this.form.prefill();
  }
}
