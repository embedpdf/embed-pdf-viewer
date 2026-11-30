import { Component, computed, inject } from '@angular/core';
import { EpdfForm } from '@embedpdf/angular/form';
import { EpdfToolbar, EpdfToolbarCommandTemplate } from '@embedpdf/angular/toolbar';
import { formBar, mainBar } from './bars';
import { ToolbarButton } from './toolbar-button';

@Component({
  selector: 'app-mode-toolbar',
  imports: [EpdfToolbar, EpdfToolbarCommandTemplate, ToolbarButton],
  template: `
    <epdf-toolbar [bar]="bar()">
      <ng-template epdfToolbarCommand let-command let-variant="variant" let-run="run">
        <app-toolbar-button [command]="command" [variant]="variant" (click)="run()" />
      </ng-template>
    </epdf-toolbar>
  `,
})
export class ModeToolbar {
  private readonly form = inject(EpdfForm);

  // The form bar while the form is designed: under `form-edit` and every field tool.
  protected readonly bar = computed(() => (this.form.designing() ? formBar : mainBar));
}
