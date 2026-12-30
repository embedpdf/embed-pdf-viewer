import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  Injectable,
  signal,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { EpdfDocumentGate, openExternalUri, provideEmbedPdf } from '@embedpdf/angular/runtime';
import type { OpenInput } from '@embedpdf/angular/runtime';
import { EpdfPageTemplate, EpdfStage, withStage } from '@embedpdf/angular/stage';
import { EpdfRenderLayer, withRender } from '@embedpdf/angular/render';
import { withInteraction } from '@embedpdf/angular/interaction';
import { withActions } from '@embedpdf/angular/actions';
import { EpdfLinkLayer, withLink } from '@embedpdf/angular/link';
import { localEngine } from '@embedpdf/engine';

// [!doc-source links]
const links = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/links.pdf');
  return { kind: 'bytes', id: 'links', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

/** The website the document wants to open, while the user decides. */
@Injectable()
export class LinkPrompt {
  readonly asking = signal<string | null>(null);

  answer(open: boolean) {
    const uri = this.asking();
    // The viewer's own way to open a website: a new tab.
    if (open && uri) openExternalUri(uri);
    this.asking.set(null);
  }
}

// Asks before a website opens.
@Component({
  selector: 'demo-open-prompt',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="prompt" role="alertdialog" aria-label="Open a website">
      <p class="prompt-text">
        This document wants to open <strong>{{ prompt.asking() }}</strong
        >.
      </p>
      <div class="prompt-actions">
        <button #stay type="button" class="button" (click)="prompt.answer(false)">Stay here</button>
        <button type="button" class="button primary" (click)="prompt.answer(true)">
          Open in a new tab
        </button>
      </div>
    </div>
  `,
})
export class OpenPrompt {
  protected readonly prompt = inject(LinkPrompt);
  private readonly stay = viewChild.required<ElementRef<HTMLButtonElement>>('stay');

  constructor() {
    afterNextRender(() => this.stay().nativeElement.focus());
  }
}

@Component({
  selector: 'demo-root',
  imports: [
    EpdfDocumentGate,
    EpdfStage,
    EpdfPageTemplate,
    EpdfRenderLayer,
    EpdfLinkLayer,
    OpenPrompt,
  ],
  providers: [
    LinkPrompt,
    provideEmbedPdf(
      {
        engine: () => localEngine(),
        initialDocuments: [{ source: links }],
        // Called in an injection context, so it can use your services.
        openUri: (uri) => inject(LinkPrompt).asking.set(uri),
      },
      withStage(),
      withRender(),
      withInteraction(),
      // The actions plugin runs a link that names a viewer command, such as the footer's Next.
      withActions(),
      withLink(),
    ),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './ask-first.css',
  encapsulation: ViewEncapsulation.None,
  template: `
    <ng-container *epdfDocumentGate="let document; fallback: loading">
      <p class="hint">Click a link to a website: your app asks before it opens.</p>
      <div class="pages">
        <epdf-stage class="stage">
          <ng-template epdfPage>
            <epdf-render-layer />
            <epdf-link-layer />
          </ng-template>
        </epdf-stage>
        @if (prompt.asking()) {
          <demo-open-prompt />
        }
      </div>
    </ng-container>

    <ng-template #loading><p class="loading">Loading…</p></ng-template>
  `,
})
export class App {
  protected readonly prompt = inject(LinkPrompt);
}
