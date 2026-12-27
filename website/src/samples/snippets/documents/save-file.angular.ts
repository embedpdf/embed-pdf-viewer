import { HttpClient } from '@angular/common/http';
import { Component, inject } from '@angular/core';
import { provideEmbedPdf, saveFile } from '@embedpdf/angular/runtime';
import { withStage } from '@embedpdf/angular/stage';
import { firstValueFrom } from 'rxjs';
import { engine } from './pdf';

@Component({
  selector: 'app-reader',
  providers: [
    provideEmbedPdf(
      {
        engine,
        // Called in an injection context, so it can use your services
        saveFile: (file, { purpose, documentId }) =>
          purpose === 'document:download'
            ? firstValueFrom(inject(HttpClient).put(`/api/documents/${documentId}`, file))
            : saveFile(file), // the browser's download
      },
      withStage(),
      /* … */
    ),
  ],
  template: `<!-- your pages -->`,
})
export class Reader {}
