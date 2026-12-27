import { Component, inject } from '@angular/core';
import { provideEmbedPdf } from '@embedpdf/angular/runtime';
import { withActions } from '@embedpdf/angular/actions';
import { engine } from './pdf';
import { Messages } from './messages';

@Component({
  selector: 'app-contract-viewer',
  providers: [
    provideEmbedPdf(
      {
        engine,
        // Called in an injection context, so it can use your services
        alert: (message) => inject(Messages).add(message),
      },
      /* … */
      withActions(),
    ),
  ],
  template: `<!-- your viewer -->`,
})
export class ContractViewer {}
