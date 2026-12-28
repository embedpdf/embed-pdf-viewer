import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  ViewEncapsulation,
} from '@angular/core';
import { EpdfDocument, EpdfDocumentGate, provideEmbedPdf } from '@embedpdf/angular/runtime';
import type { OpenInput, PageDestination, PageInfo } from '@embedpdf/angular/runtime';
import { EpdfPageTemplate, EpdfStage, withStage } from '@embedpdf/angular/stage';
import { EpdfRenderLayer, withRender } from '@embedpdf/angular/render';
import { localEngine } from '@embedpdf/engine';

// [!doc-source welcome]
const welcome = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/welcome.pdf');
  return { kind: 'bytes', id: 'welcome', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

// A short table of contents. Each entry is a destination, as a bookmark or a link gives one.
const contentsOf = (pages: readonly PageInfo[]) =>
  [
    // The title in the top-left corner, at 100%.
    { label: 'Title', destination: { kind: 'xyz', page: pages[0].ref, x: 40, y: 120, zoom: 1 } },
    // The quote, filling the view.
    {
      label: 'Quote',
      destination: { kind: 'fitR', page: pages[1].ref, x: 310, y: 473, width: 262, height: 123 },
    },
    // The page's full width, from the first row of the timeline.
    { label: 'Timeline', destination: { kind: 'fitH', page: pages[2].ref, y: 242 } },
    // The whole page, since it's one diagram.
    { label: 'Workflows', destination: { kind: 'fit', page: pages[3].ref } },
  ] satisfies { label: string; destination: PageDestination }[];

@Component({
  selector: 'demo-root',
  imports: [EpdfDocumentGate, EpdfStage, EpdfPageTemplate, EpdfRenderLayer],
  providers: [
    provideEmbedPdf(
      { engine: () => localEngine(), initialDocuments: [{ source: welcome }] },
      withStage(),
      withRender(),
    ),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './destination.css',
  encapsulation: ViewEncapsulation.None,
  template: `
    <ng-container *epdfDocumentGate="let document; fallback: loading">
      <div class="toolbar">
        @for (item of contents(); track item.label) {
          <button type="button" class="button" (click)="stage.goToDestination(item.destination)">
            {{ item.label }} <code>{{ item.destination.kind }}</code>
          </button>
        }
        <output class="badge">
          page <strong>{{ stage.currentPageIndex() + 1 }}</strong> ·
          <strong>{{ percent(stage.zoomLevel()) }}%</strong>
        </output>
      </div>

      <epdf-stage #stage="epdfStage" class="stage">
        <ng-template epdfPage>
          <epdf-render-layer />
        </ng-template>
      </epdf-stage>
    </ng-container>

    <ng-template #loading><p class="loading">Loading…</p></ng-template>
  `,
})
export class App {
  private readonly document = inject(EpdfDocument);
  protected readonly contents = computed(() => contentsOf(this.document.pages()));

  protected percent(zoomLevel: number): number {
    return Math.round(zoomLevel * 100);
  }
}
