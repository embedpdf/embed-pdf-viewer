import { Component, inject } from '@angular/core';
import { withAnnotation } from '@embedpdf/angular/annotation';
import { pickFile, provideEmbedPdf } from '@embedpdf/angular/runtime';
import { engine } from './pdf';
import { StampPicker } from './stamp-picker';

@Component({
  selector: 'app-review',
  providers: [
    provideEmbedPdf(
      {
        engine,
        // Called in an injection context, so it can use your services
        pickFile: (request) =>
          request.kind === 'stamp'
            ? inject(StampPicker).pick() // your own dialog: a File, or null
            : pickFile(request), // the browser's dialog
      },
      /* … */
      withAnnotation(),
    ),
  ],
  template: `<!-- your viewer -->`,
})
export class Review {}
