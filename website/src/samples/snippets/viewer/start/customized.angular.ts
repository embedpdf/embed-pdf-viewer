import { Component } from '@angular/core';
import { EpdfPdfViewer } from '@embedpdf/viewer-angular';
import { config } from './viewer-config';

@Component({
  selector: 'app-root',
  imports: [EpdfPdfViewer],
  template: `<epdf-pdf-viewer
    src="https://www.embedpdf.com/pdfs/welcome.pdf"
    [config]="config"
    [style.height.vh]="100"
  />`,
})
export class App {
  readonly config = config;
}
