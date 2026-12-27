import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { withLink } from '@embedpdf/angular/link';
import { openExternalUri, provideEmbedPdf } from '@embedpdf/angular/runtime';
import { engine } from './pdf';

const APP = 'https://app.acme.com';

@Component({
  selector: 'app-reader',
  providers: [
    provideEmbedPdf(
      {
        engine,
        // Called in an injection context, so it can use your services
        openUri: (uri) =>
          uri.startsWith(`${APP}/`)
            ? inject(Router).navigateByUrl(uri.slice(APP.length))
            : openExternalUri(uri),
      },
      /* … */
      withLink(),
    ),
  ],
  template: `<!-- your pages -->`,
})
export class Reader {}
