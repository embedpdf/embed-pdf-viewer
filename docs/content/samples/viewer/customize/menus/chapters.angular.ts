import { Component } from '@angular/core';
import { EpdfPdfViewer, type ViewerConfig } from '@embedpdf/viewer-angular';

// [!doc-source welcome]
const welcome = 'https://www.embedpdf.com/pdfs/welcome.pdf';
// [!/doc-source]

@Component({
  selector: 'demo-root',
  imports: [EpdfPdfViewer],
  template: `<epdf-pdf-viewer [src]="welcome" [config]="config" [style.height.%]="100" />`,
})
export class App {
  readonly welcome = welcome;
  readonly config: ViewerConfig = {
    commands: [
      { id: 'acme:chapters', label: 'Chapters', icon: 'book', menu: 'chapters' },
      { id: 'acme:origins', label: 'Origins', run: ({ get }) => get('stage').goToPage(1) },
      { id: 'acme:timeline', label: 'Timeline', run: ({ get }) => get('stage').goToPage(2) },
      { id: 'acme:workflows', label: 'Workflows', run: ({ get }) => get('stage').goToPage(3) },
      { id: 'acme:cover', label: 'Back to the cover', run: ({ get }) => get('stage').goToPage(0) },
    ],
    layout: (layout) =>
      layout
        .addMenu('chapters', [['acme:origins', 'acme:timeline', 'acme:workflows'], ['acme:cover']])
        .add('acme:chapters', { to: 'main', section: 'end' }),
  };
}
