import { Component } from '@angular/core';
import { EpdfPdfViewer, type Viewer } from '@embedpdf/viewer-angular';

@Component({
  selector: 'app-report',
  imports: [EpdfPdfViewer],
  template: `
    <epdf-pdf-viewer
      src="https://www.embedpdf.com/pdfs/welcome.pdf"
      theme="system"
      [features]="{ forms: false }"
      [style.height.vh]="100"
      (ready)="onReady($event)"
    />
  `,
})
export class Report {
  onReady(viewer: Viewer) {
    console.log('ready', viewer);
  }
}
