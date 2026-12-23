import { Component, input } from '@angular/core';
import { EpdfPdfViewer, type Layout } from '@cloudpdf/viewer-angular';

@Component({
  selector: 'app-report',
  imports: [EpdfPdfViewer],
  template: `
    <!-- Each branch mounts its own viewer with its own config. -->
    @if (toolbarBelow()) {
      <epdf-pdf-viewer
        [src]="{ grant: 'shr_gvpJcG1ULUMon19C0D1wODSY' }"
        [layout]="toolbarAtBottom"
        [style.height.vh]="100"
      />
    } @else {
      <epdf-pdf-viewer [src]="{ grant: 'shr_gvpJcG1ULUMon19C0D1wODSY' }" [style.height.vh]="100" />
    }
  `,
})
export class Report {
  readonly toolbarBelow = input(false);
  readonly toolbarAtBottom = (layout: Layout) => layout.place('main', 'bottom');
}
