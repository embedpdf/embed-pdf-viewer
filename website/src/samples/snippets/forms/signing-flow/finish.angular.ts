import { Component, inject } from '@angular/core';
import { EpdfForm } from '@embedpdf/angular/form';
import { EpdfSignature } from '@embedpdf/angular/signature';
import { askConsent, showProblems } from './dialogs'; // your own

@Component({
  selector: 'app-finish-button',
  template: `
    <!-- Nothing here is this person's to sign, or they finished already. -->
    @if (signature.canFinish()) {
      <button [disabled]="signature.busy()" (click)="finish()">Finish</button>
    }
  `,
})
export class FinishButton {
  private readonly form = inject(EpdfForm);
  protected readonly signature = inject(EpdfSignature);

  protected async finish() {
    if (!(await askConsent())) return;

    const result = await this.signature.finish();
    if (result.status === 'incomplete') {
      showProblems(result.missing, result.invalid);
      const first = result.missing[0] ?? result.invalid[0]?.field;
      if (first) this.form.focus(first.ref);
    }
  }
}
