import { Component, input } from '@angular/core';
import { EpdfPdfViewer, type Layout } from '@embedpdf/viewer-angular';

@Component({
  selector: 'app-report',
  imports: [EpdfPdfViewer],
  template: `
    <!-- Each branch mounts its own viewer with its own config. -->
    @if (toolbarBelow()) {
      <epdf-pdf-viewer
        src="https://www.embedpdf.com/pdfs/welcome.pdf"
        [layout]="toolbarAtBottom"
        [style.height.vh]="100"
      />
    } @else {
      <epdf-pdf-viewer src="https://www.embedpdf.com/pdfs/welcome.pdf" [style.height.vh]="100" />
    }
  `,
})
export class Report {
  readonly toolbarBelow = input(false);
  readonly toolbarAtBottom = (layout: Layout) => layout.place('main', 'bottom');
}
