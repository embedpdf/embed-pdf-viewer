import { Component } from '@angular/core';
import { EpdfFormLayer } from '@embedpdf/angular/form';
import { EpdfRenderLayer } from '@embedpdf/angular/render';
import { EpdfDocumentGate, provideEmbedPdf } from '@embedpdf/angular/runtime';
import { EpdfPageTemplate, EpdfStage } from '@embedpdf/angular/stage';
import { Guide } from './guide';
import { NextTag } from './next-tag';
import { contract, engine, features } from './setup';

@Component({
  selector: 'app-signer-viewer',
  imports: [
    EpdfDocumentGate,
    EpdfStage,
    EpdfPageTemplate,
    EpdfRenderLayer,
    EpdfFormLayer,
    Guide,
    NextTag,
  ],
  providers: [
    provideEmbedPdf(
      {
        engine,
        identity: { userId: 'u_381', displayName: 'Dana Smith', email: 'dana@example.com' },
        scope: [
          'doc.open',
          'doc.render',
          'doc.forms.read',
          'fields:fill:group=buyer',
          'fields:sign:group=buyer',
        ],
        initialDocuments: [{ source: contract }],
      },
      ...features,
    ),
  ],
  template: `
    <ng-container *epdfDocumentGate>
      <app-guide />
      <epdf-stage>
        <ng-template epdfPage>
          <epdf-render-layer />
          <epdf-form-layer />
        </ng-template>
        <app-next-tag />
      </epdf-stage>
    </ng-container>
  `,
})
export class SignerViewer {}
