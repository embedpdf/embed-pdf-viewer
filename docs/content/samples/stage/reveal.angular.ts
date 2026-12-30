import {
  ChangeDetectionStrategy,
  Component,
  effect,
  signal,
  untracked,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { EpdfDocumentGate, provideEmbedPdf } from '@embedpdf/angular/runtime';
import type { OpenInput } from '@embedpdf/angular/runtime';
import { EpdfPageChrome, EpdfPageTemplate, EpdfStage, withStage } from '@embedpdf/angular/stage';
import { EpdfRenderLayer, withRender } from '@embedpdf/angular/render';
import { localEngine } from '@embedpdf/engine';

// [!doc-source welcome]
const welcome = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/welcome.pdf');
  return { kind: 'bytes', id: 'welcome', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

// Three facts, each with the passage it comes from: a page index and a box in
// page coordinates (points from the page's top-left).
const SPOTS = [
  { label: "John Warnock's idea", page: 1, rect: { x: 40, y: 482, width: 262, height: 130 } },
  { label: 'Launched in 1993', page: 2, rect: { x: 40, y: 307, width: 532, height: 67 } },
  { label: 'Used everywhere', page: 3, rect: { x: 40, y: 630, width: 532, height: 91 } },
];

@Component({
  selector: 'demo-root',
  imports: [EpdfDocumentGate, EpdfStage, EpdfPageTemplate, EpdfPageChrome, EpdfRenderLayer],
  providers: [
    provideEmbedPdf(
      { engine: () => localEngine(), initialDocuments: [{ source: welcome }] },
      withStage(),
      withRender(),
    ),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './reveal.css',
  encapsulation: ViewEncapsulation.None,
  template: `
    <ng-container *epdfDocumentGate="let document; fallback: loading">
      <div class="toolbar">
        @for (spot of spots; track spot.label) {
          <button
            type="button"
            class="button"
            [attr.aria-pressed]="$index === active()"
            (click)="reveal(stage, $index)"
          >
            {{ spot.label }}
          </button>
        }
      </div>

      <epdf-stage #stage="epdfStage" class="stage">
        <ng-template epdfPage>
          <epdf-render-layer />
        </ng-template>
        <ng-template epdfPageChrome let-page>
          @for (spot of spots; track spot.label) {
            @if (spot.page === page.pageIndex()) {
              <!-- Page coordinates become pixels only here, as the spot is drawn. -->
              @let box = page.transform().pageToViewRect(spot.rect);
              <div
                class="spot"
                [attr.data-active]="$index === active()"
                [style.left.px]="box.x"
                [style.top.px]="box.y"
                [style.width.px]="box.width"
                [style.height.px]="box.height"
              ></div>
            }
          }
        </ng-template>
      </epdf-stage>
    </ng-container>

    <ng-template #loading><p class="loading">Loading…</p></ng-template>
  `,
})
export class App {
  protected readonly spots = SPOTS;
  protected readonly active = signal(0);
  private readonly stage = viewChild(EpdfStage);

  constructor() {
    // Open on the first spot, once the document is there.
    effect(() => {
      const stage = this.stage();
      if (!stage || stage.pageCount() === 0) return;
      untracked(() => this.reveal(stage, 0));
    });
  }

  protected reveal(stage: EpdfStage, index: number) {
    const spot = SPOTS[index];
    // The box spans the view and lands in the middle of it.
    stage.reveal(spot.page, { rect: spot.rect, zoom: 'fit-width', align: { y: 'center' } });
    this.active.set(index);
  }
}
