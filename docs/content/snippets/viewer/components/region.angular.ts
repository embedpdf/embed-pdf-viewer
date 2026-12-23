import { Component } from '@angular/core';
import { EpdfPdfViewer, EpdfRegion } from '@embedpdf/viewer-angular';
import { Header, RecentFiles } from './app'; // your app

@Component({
  selector: 'app-workspace',
  imports: [EpdfPdfViewer, EpdfRegion, Header, RecentFiles],
  template: `
    <epdf-pdf-viewer [style.height.vh]="100">
      <ng-template epdfRegion="header"><app-header /></ng-template>
      <ng-template epdfRegion="empty"><app-recent-files /></ng-template>
    </epdf-pdf-viewer>
  `,
})
export class Workspace {}
