import { Component, inject } from '@angular/core';
import { EpdfDocuments } from '@embedpdf/angular/runtime';

@Component({
  selector: 'app-download-button',
  template: `<button (click)="documents.save()">Download</button>`,
})
export class DownloadButton {
  protected readonly documents = inject(EpdfDocuments);
}
