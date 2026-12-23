import { Component } from '@angular/core';
import { EpdfPdfViewer } from '@embedpdf/viewer-angular';

@Component({
  selector: 'app-report',
  imports: [EpdfPdfViewer],
  template: `
    @defer (on viewport) {
      <epdf-pdf-viewer src="https://www.embedpdf.com/pdfs/welcome.pdf" [style.height.vh]="100" />
    } @placeholder {
      <div [style.height.vh]="100"></div>
    }
  `,
})
export class Report {}
