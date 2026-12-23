import { Component } from '@angular/core';
import { EpdfPdfViewer, type Viewer } from '@cloudpdf/viewer-angular';

@Component({
  selector: 'app-root',
  imports: [EpdfPdfViewer],
  template: `<epdf-pdf-viewer
    [src]="{ grant: 'shr_gvpJcG1ULUMon19C0D1wODSY' }"
    [style.height.vh]="100"
    (ready)="onReady($event)"
  />`,
})
export class App {
  onReady(viewer: Viewer) {
    viewer.documents.onOpened(() => viewer.get('search').search({ text: 'total' }));
  }
}
