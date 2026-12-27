import { Component, inject } from '@angular/core';
import { EpdfDocuments } from '@embedpdf/angular/runtime';

@Component({
  selector: 'app-save-button',
  template: `<button (click)="documents.save()">Save</button>`,
})
export class SaveButton {
  protected readonly documents = inject(EpdfDocuments);
}
