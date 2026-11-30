import { Component } from '@angular/core';
import { withForm } from '@embedpdf/angular/form';
import { provideEmbedPdf } from '@embedpdf/angular/runtime';
import { withSignature } from '@embedpdf/angular/signature';
import { signingKey } from './keys';
import { engine } from './pdf';

@Component({
  selector: 'app-signing',
  providers: [
    provideEmbedPdf(
      { engine },
      /* … */
      withForm(),
      // A mark placed in a signature field is drawn in: nothing is sealed until finish().
      withSignature({ signingKey, mode: 'finish' }),
    ),
  ],
  template: `<!-- … -->`,
})
export class Signing {}
