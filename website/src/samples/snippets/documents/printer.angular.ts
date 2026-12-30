import { Component } from '@angular/core';
import { browserPrinter, provideEmbedPdf } from '@embedpdf/angular/runtime';
import type { HostPrinter } from '@embedpdf/angular/runtime';
import { withStage } from '@embedpdf/angular/stage';
import { desktop } from './desktop'; // your app's own
import { engine } from './pdf';

const browser = browserPrinter();
const printer: HostPrinter = {
  ...browser, // pictures print as they do in the browser
  stagePdf: async (pdf, { name }) => ({
    print: () => desktop.printPdf(pdf, name),
    destroy: () => {},
  }),
};

@Component({
  selector: 'app-reader',
  providers: [provideEmbedPdf({ engine, printer }, withStage() /* … */)],
  template: `<!-- your pages -->`,
})
export class Reader {}
