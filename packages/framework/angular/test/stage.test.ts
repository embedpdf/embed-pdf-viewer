/**
 * `<epdf-stage>` as Angular code uses it: its State table as signals through a template
 * reference, read empty without a document; a second view through `[token]`; its settings;
 * each visible page drawn with the page and chrome templates; `inject(EpdfStage)` inside it;
 * `[(page)]` both ways; `[document]` opening and closing; and its events as streams. And
 * `inject(EpdfStageRef)`: inside a Stage that Stage, anywhere else the main view of the document
 * in scope. And `[epdfDocumentScope]` on the Stage itself: the Stage and all that's inside it
 * are on one document.
 */
import { Component, inject, signal, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createCapabilityToken } from '@embedpdf/core';
import {
  EpdfDocument,
  EpdfDocumentScope,
  injectPage,
  type EpdfPageContext,
} from '@embedpdf/angular/runtime';
import {
  DEFAULT_SETTINGS,
  EpdfPageChrome,
  EpdfPageTemplate,
  EpdfScrollbar,
  EpdfStage,
  EpdfStageRef,
  StageToken,
  withStage,
  type StageCapability,
} from '@embedpdf/angular/stage';
import { bytesInput, fakeEngine, kernelOf, mount, viewerHost } from './fixtures';

const ThumbsToken = createCapabilityToken<StageCapability>('stage-thumbs');
const features = [
  withStage({ scrollBehavior: 'instant' }),
  withStage({ id: 'stage-thumbs', token: ThumbsToken, layout: 'grid', interaction: false }),
];

// happy-dom lays nothing out, so every element measures as a 800 × 600 box: enough for the
// Stage to place pages.
const measured = ['clientWidth', 'clientHeight'] as const;
const originals = measured.map((name) =>
  Object.getOwnPropertyDescriptor(HTMLElement.prototype, name),
);
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 800,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 600,
  });
});
afterAll(() => {
  measured.forEach((name, index) => {
    const original = originals[index];
    if (original) Object.defineProperty(HTMLElement.prototype, name, original);
  });
});
afterEach(() => TestBed.resetTestingModule());

const text = (element: HTMLElement) => element.textContent?.replace(/\s+/g, ' ').trim();
const settle = async (fixture: { whenStable(): Promise<unknown> }) => {
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await fixture.whenStable();
};

describe('the Stage’s signals', () => {
  it('read empty with no document, then the view, through a template reference', async () => {
    const fixture = await mount(
      viewerHost({
        imports: [EpdfStage],
        config: { engine: fakeEngine(5).engine },
        features,
        template: `
          <epdf-stage #stage="epdfStage" />
          {{ stage.currentPageIndex() }}/{{ stage.pageCount() }} at {{ stage.zoomLevel() > 0 }}
        `,
      }),
    );
    expect(text(fixture.nativeElement)).toBe('0/0 at true');
    await kernelOf(fixture).documents.open(bytesInput('a'));
    await settle(fixture);
    expect(text(fixture.nativeElement)).toBe('0/5 at true');
  });

  it('read the view [token] names', async () => {
    const fixture = await mount(
      viewerHost({
        imports: [EpdfStage],
        features,
        template: `
          <epdf-stage #main="epdfStage" />
          <epdf-stage #thumbs="epdfStage" [token]="thumbsToken" />
          {{ main.viewRotation() }} {{ thumbs.viewRotation() }} {{ thumbs.settings().layout }}
        `,
      }),
    );
    (fixture.componentInstance as unknown as { thumbsToken: unknown }).thumbsToken = ThumbsToken;
    const kernel = kernelOf(fixture);
    await kernel.documents.open(bytesInput('a'));
    await settle(fixture);
    const [main, thumbs] = fixture.debugElement
      .queryAll(By.directive(EpdfStage))
      .map((element) => element.componentInstance as EpdfStage);
    thumbs.setViewRotation(180);
    await settle(fixture);
    expect(main.viewRotation()).toBe(0);
    expect(thumbs.viewRotation()).toBe(180);
    expect(kernel.capability(ThumbsToken).getViewRotation()).toBe(180);
  });

  it('settings() reads the defaults with no document, then the view’s settings as they change', async () => {
    const fixture = await mount(
      viewerHost({ imports: [EpdfStage], features, template: '<epdf-stage />' }),
    );
    const stage = fixture.debugElement.query(By.directive(EpdfStage))
      .componentInstance as EpdfStage;
    expect(stage.settings()).toBe(DEFAULT_SETTINGS);
    expect(() => stage.zoomIn()).toThrow('no document is open');

    await kernelOf(fixture).documents.open(bytesInput('a'));
    stage.updateSettings({ layout: 'horizontal' });
    expect(stage.settings().layout).toBe('horizontal');
    expect(kernelOf(fixture).capability(StageToken).getSettings().layout).toBe('horizontal');
  });
});

describe('the pages', () => {
  it('draw each visible page with the page and chrome templates, and give it its context', async () => {
    const contexts: EpdfPageContext[] = [];
    @Component({ selector: 'test-layer', template: 'layer' })
    class Layer {
      constructor() {
        contexts.push(injectPage());
      }
    }
    const fixture = await mount(
      viewerHost({
        imports: [EpdfStage, EpdfPageTemplate, EpdfPageChrome, Layer],
        config: { engine: fakeEngine(2).engine },
        features: [withStage({ zoom: { pageWidth: 100 } })],
        template: `
          <epdf-stage>
            <ng-template epdfPage let-page><test-layer /></ng-template>
            <ng-template epdfPageChrome let-page>
              <span class="label">{{ page.pageIndex() + 1 }}</span>
            </ng-template>
          </epdf-stage>
        `,
      }),
    );
    await kernelOf(fixture).documents.open(bytesInput('a'));
    await settle(fixture);
    const labels = [...fixture.nativeElement.querySelectorAll('.label')].map(
      (label) => (label as HTMLElement).textContent,
    );
    expect(labels).toEqual(['1', '2']);
    expect(contexts.map((page) => page.ref.objectNumber)).toEqual([1, 2]);
    expect(contexts[0].documentId).toBe('a');
    expect(contexts[0].transform().contentWidth).toBeGreaterThan(0);
  });

  it('let what’s inside the Stage inject it', async () => {
    let injected: EpdfStage | null = null;
    @Component({ selector: 'test-navigation', template: '' })
    class Navigation {
      constructor() {
        injected = inject(EpdfStage);
      }
    }
    const fixture = await mount(
      viewerHost({
        imports: [EpdfStage, Navigation],
        features,
        template: '<epdf-stage><test-navigation /></epdf-stage>',
      }),
    );
    expect(injected).toBe(fixture.debugElement.query(By.directive(EpdfStage)).componentInstance);
  });
});

describe('[(page)]', () => {
  it('goes to the parent’s page, and reports the page the view moves to', async () => {
    @Component({
      selector: 'test-reader',
      imports: [EpdfStage],
      template: '<epdf-stage [(page)]="page" />',
    })
    class Reader {
      readonly page = signal(2);
    }
    const fixture = await mount(
      viewerHost({
        imports: [Reader],
        config: { engine: fakeEngine(6).engine },
        features,
        template: '<test-reader />',
      }),
    );
    const reader = fixture.debugElement.query(By.directive(Reader)).componentInstance as Reader;
    const stage = fixture.debugElement.query(By.directive(EpdfStage))
      .componentInstance as EpdfStage;
    await kernelOf(fixture).documents.open(bytesInput('a'));
    await vi.waitFor(async () => {
      await settle(fixture);
      expect(stage.currentPageIndex()).toBe(2);
    });

    stage.goToPage(4);
    await vi.waitFor(async () => {
      await settle(fixture);
      expect(reader.page()).toBe(4);
    });

    reader.page.set(1);
    await vi.waitFor(async () => {
      await settle(fixture);
      expect(stage.currentPageIndex()).toBe(1);
    });
  });

  it('pageChanged$ streams every page change', async () => {
    const fixture = await mount(
      viewerHost({
        imports: [EpdfStage],
        config: { engine: fakeEngine(6).engine },
        features,
        template: '<epdf-stage />',
      }),
    );
    const stage = fixture.debugElement.query(By.directive(EpdfStage))
      .componentInstance as EpdfStage;
    const pages: number[] = [];
    stage.pageChanged$.subscribe(({ pageIndex }) => pages.push(pageIndex));
    await kernelOf(fixture).documents.open(bytesInput('a'));
    await settle(fixture);
    stage.goToPage(3);
    await vi.waitFor(() => expect(pages).toContain(3));
  });
});

describe('[document]', () => {
  it('opens the document for the Stage, and closes it when the value changes', async () => {
    @Component({
      selector: 'test-contract',
      imports: [EpdfStage],
      template: '<epdf-stage [document]="source()" />',
    })
    class Contract {
      readonly source = signal(bytesInput('first'));
    }
    const fixture = await mount(
      viewerHost({ imports: [Contract], features, template: '<test-contract />' }),
    );
    const kernel = kernelOf(fixture);
    await vi.waitFor(async () => {
      await settle(fixture);
      expect(kernel.documents.get('first')?.status).toBe('ready');
    });

    const contract = fixture.debugElement.query(By.directive(Contract))
      .componentInstance as Contract;
    contract.source.set(bytesInput('second'));
    await vi.waitFor(async () => {
      await settle(fixture);
      expect(kernel.documents.list().map((document) => document.id)).toEqual(['second']);
    });
    const stage = fixture.debugElement.query(By.directive(EpdfStage))
      .componentInstance as EpdfStage;
    expect(stage.documentScope.id()).toBe('second');
  });

  it('opens it again when the value changes to a new source with the same id', async () => {
    @Component({
      selector: 'test-same-id',
      imports: [EpdfStage],
      template: '<epdf-stage [document]="source()" />',
    })
    class SameId {
      readonly source = signal(bytesInput('a'));
    }
    const { engine, opened } = fakeEngine();
    const fixture = await mount(
      viewerHost({ imports: [SameId], config: { engine }, features, template: '<test-same-id />' }),
    );
    const kernel = kernelOf(fixture);
    const shown = async (openCount: number) => {
      await settle(fixture);
      expect(opened.length).toBe(openCount);
      expect(kernel.documents.list().map(({ id, status }) => `${id} ${status}`)).toEqual([
        'a ready',
      ]);
      const stage = fixture.debugElement.query(By.directive(EpdfStage))
        .componentInstance as EpdfStage;
      expect(stage.documentScope.id()).toBe('a');
      expect(stage.pageCount()).toBe(1);
    };
    await vi.waitFor(() => shown(1));

    const { source } = fixture.debugElement.query(By.directive(SameId)).componentInstance as SameId;
    source.set(bytesInput('a'));
    await vi.waitFor(() => shown(2));
  });
});

describe('<epdf-scrollbar>', () => {
  it('is a track and thumb for the Stage it’s in, shown while there is something to scroll', async () => {
    const fixture = await mount(
      viewerHost({
        imports: [EpdfStage, EpdfScrollbar],
        config: { engine: fakeEngine(20).engine },
        features,
        template: `
          <epdf-stage>
            <epdf-scrollbar axis="y" class="bar" thumbClass="thumb" />
          </epdf-stage>
        `,
      }),
    );
    const bar = fixture.nativeElement.querySelector('.bar') as HTMLElement;
    expect(bar.style.display).toBe('none');
    await kernelOf(fixture).documents.open(bytesInput('a'));
    await vi.waitFor(async () => {
      await settle(fixture);
      expect(bar.style.display).toBe('block');
    });
    expect(bar.getAttribute('role')).toBe('scrollbar');
    expect(bar.getAttribute('data-axis')).toBe('y');
    expect(bar.querySelector('.thumb')).not.toBeNull();
  });

  it('keeps a press on the bar from the page below it, and still drags and pages', async () => {
    const fixture = await mount(
      viewerHost({
        imports: [EpdfStage, EpdfScrollbar],
        config: { engine: fakeEngine(20).engine },
        features,
        template: `
          <div class="below">
            <epdf-stage>
              <epdf-scrollbar axis="y" [autoHide]="false" class="bar" thumbClass="thumb" />
            </epdf-stage>
          </div>
        `,
      }),
    );
    const bar = fixture.nativeElement.querySelector('.bar') as HTMLElement;
    await kernelOf(fixture).documents.open(bytesInput('a'));
    await vi.waitFor(async () => {
      await settle(fixture);
      expect(bar.style.display).toBe('block');
    });
    const thumb = bar.querySelector('.thumb') as HTMLElement;
    const pressesBelow: Event[] = [];
    (fixture.nativeElement.querySelector('.below') as HTMLElement).addEventListener(
      'pointerdown',
      (event) => pressesBelow.push(event),
    );
    const pointer = (type: string, init: PointerEventInit = {}) =>
      new PointerEvent(type, { bubbles: true, button: 0, ...init });

    thumb.dispatchEvent(pointer('pointerdown'));
    await settle(fixture);
    expect(pressesBelow).toHaveLength(0);
    expect(bar.hasAttribute('data-dragging')).toBe(true);
    bar.dispatchEvent(pointer('pointerup'));
    await settle(fixture);
    expect(bar.hasAttribute('data-dragging')).toBe(false);

    const stage = fixture.debugElement.query(By.directive(EpdfStage))
      .componentInstance as EpdfStage;
    expect(stage.scrollMetrics().scrollTop).toBe(0);
    bar.dispatchEvent(pointer('pointerdown', { clientY: 500 }));
    bar.dispatchEvent(pointer('pointerup'));
    await settle(fixture);
    expect(pressesBelow).toHaveLength(0);
    expect(stage.scrollMetrics().scrollTop).toBeGreaterThan(0);
  });

  it('outside a Stage is EPDF-104', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      mount(
        viewerHost({ imports: [EpdfScrollbar], features, template: '<epdf-scrollbar axis="y" />' }),
      ),
    ).rejects.toThrow('EPDF-104');
    quiet.mockRestore();
  });
});

describe('inject(EpdfStageRef)', () => {
  /** What injects it: a component that keeps what it got. */
  const injected: EpdfStageRef[] = [];
  @Component({ selector: 'test-stage-ref', template: '' })
  class StageRefProbe {
    constructor() {
      injected.push(inject(EpdfStageRef));
    }
  }

  it('outside a Stage drives the main view of the document in scope, else the active one', async () => {
    injected.length = 0;
    const fixture = await mount(
      viewerHost({
        imports: [StageRefProbe, EpdfDocumentScope],
        config: { engine: fakeEngine(3).engine },
        features,
        template: `
          <test-stage-ref />
          <div [epdfDocumentScope]="'a'"><test-stage-ref /></div>
        `,
      }),
    );
    const [active, scoped] = injected;
    const kernel = kernelOf(fixture);
    await kernel.documents.open(bytesInput('a'));
    await kernel.documents.open(bytesInput('b'));
    await settle(fixture);
    expect(kernel.documents.getActiveId()).toBe('b');

    scoped!.setViewRotation(90);
    active!.setViewRotation(180);
    await settle(fixture);
    expect(kernel.capability(StageToken, 'a').getViewRotation()).toBe(90);
    expect(kernel.capability(StageToken, 'b').getViewRotation()).toBe(180);
    // The main view: the second one keeps its own.
    expect(kernel.capability(ThumbsToken, 'a').getViewRotation()).toBe(0);
    expect([scoped!.viewRotation(), active!.viewRotation()]).toEqual([90, 180]);
    expect(scoped!.pageCount()).toBe(3);
  });

  it('inside <epdf-stage [token]> is that Stage, driving its view', async () => {
    injected.length = 0;
    @Component({
      selector: 'test-thumbs-stage',
      imports: [EpdfStage, StageRefProbe],
      template: '<epdf-stage [token]="thumbs"><test-stage-ref /></epdf-stage>',
    })
    class ThumbsStage {
      readonly thumbs = ThumbsToken;
    }
    const fixture = await mount(
      viewerHost({ imports: [ThumbsStage], features, template: '<test-thumbs-stage />' }),
    );
    const kernel = kernelOf(fixture);
    await kernel.documents.open(bytesInput('a'));
    await settle(fixture);
    const stage = fixture.debugElement.query(By.directive(EpdfStage)).componentInstance;
    // Compared by identity: a component is too big to print when it isn't the one.
    expect(injected.length).toBe(1);
    expect(injected[0] === stage).toBe(true);
    injected[0]!.setViewRotation(270);
    expect(kernel.capability(ThumbsToken).getViewRotation()).toBe(270);
    expect(kernel.capability(StageToken).getViewRotation()).toBe(0);
  });

  it('reads empty values with no document, and its methods refuse with not-ready', async () => {
    injected.length = 0;
    await mount(viewerHost({ imports: [StageRefProbe], features, template: '<test-stage-ref />' }));
    const [stage] = injected;
    expect([stage!.currentPageIndex(), stage!.pageCount(), stage!.currentPage()]).toEqual([
      0,
      0,
      null,
    ]);
    expect(stage!.settings()).toBe(DEFAULT_SETTINGS);
    expect(() => stage!.zoomIn()).toThrow('no document is open');
  });
});

describe('[epdfDocumentScope] on <epdf-stage> itself', () => {
  /** On a page of the Stage: what its layers, services and Stage UI act on. */
  @Component({ selector: 'test-inside', template: '' })
  class Inside {
    readonly page = injectPage('<test-inside>');
    readonly document = inject(EpdfDocument);
    readonly stage = inject(EpdfStageRef);
  }
  const imports = [EpdfStage, EpdfPageTemplate, EpdfDocumentScope, Inside];
  const page = '<ng-template epdfPage><test-inside /></ng-template>';

  /** The Stage in `host`, with documents a and b open and b the active one. */
  const mountStage = async (host: Type<unknown>) => {
    const fixture = await mount(
      viewerHost({ imports: [host], features, template: '<test-scoped-stage />' }),
    );
    const kernel = kernelOf(fixture);
    await kernel.documents.open(bytesInput('a'));
    await kernel.documents.open(bytesInput('b'));
    kernel.documents.setActive('b');
    await settle(fixture);
    const stage = fixture.debugElement.query(By.directive(EpdfStage)).componentInstance;
    return { fixture, kernel, stage: stage as EpdfStage };
  };

  /** Holds the Stage and all that's inside it to document `id`. */
  const expectOneDocument = async (
    { fixture, kernel, stage }: Awaited<ReturnType<typeof mountStage>>,
    id: string,
    token = StageToken,
  ) => {
    stage.setViewRotation(90);
    await settle(fixture);
    const turned = kernel.documents
      .list()
      .map((document) => document.id)
      .filter((each) => kernel.capability(token, each).getViewRotation() === 90);
    const inside = fixture.debugElement.query(By.directive(Inside)).componentInstance as Inside;
    expect({
      view: turned,
      pages: inside.page.documentId,
      services: inside.document.id(),
      // Compared by identity: a component is too big to print when it isn't the one.
      stageInside: inside.stage === stage,
    }).toEqual({ view: [id], pages: id, services: id, stageInside: true });
    stage.setViewRotation(0);
  };

  it('puts the Stage and what’s inside it on that document, and follows the value', async () => {
    const id = signal('a');
    @Component({
      selector: 'test-scoped-stage',
      imports,
      template: `<epdf-stage [epdfDocumentScope]="id()">${page}</epdf-stage>`,
    })
    class ScopedStage {
      readonly id = id;
    }
    const mounted = await mountStage(ScopedStage);
    await expectOneDocument(mounted, 'a');

    mounted.kernel.documents.setActive('a');
    id.set('b');
    await settle(mounted.fixture);
    await expectOneDocument(mounted, 'b');
  });

  it('works with [token], and wins over a scope around the Stage', async () => {
    @Component({
      selector: 'test-scoped-stage',
      imports,
      template: `
        <div [epdfDocumentScope]="'b'">
          <epdf-stage [epdfDocumentScope]="'a'" [token]="thumbs">${page}</epdf-stage>
        </div>
      `,
    })
    class ScopedStage {
      readonly thumbs = ThumbsToken;
    }
    await expectOneDocument(await mountStage(ScopedStage), 'a', ThumbsToken);
  });

  it('gives way to the document [document] opens', async () => {
    @Component({
      selector: 'test-scoped-stage',
      imports,
      template: `<epdf-stage [epdfDocumentScope]="'a'" [document]="own">${page}</epdf-stage>`,
    })
    class ScopedStage {
      readonly own = bytesInput('own');
    }
    await expectOneDocument(await mountStage(ScopedStage), 'own');
  });

  it.each([
    ['on the Stage', 'own', bytesInput('own')],
    ['around the Stage', 'own', bytesInput('own')],
    // Without an id of its own, a document has a temporary one until it's open.
    ['on the Stage', 'doc', { kind: 'bytes' as const, bytes: new Uint8Array([1]) }],
    ['around the Stage', 'doc', { kind: 'bytes' as const, bytes: new Uint8Array([1]) }],
  ])(
    '%s, never stands in for [document] while it opens or after a failed open is retried (%s)',
    async (place, id, own) => {
      const source = signal<typeof own | null>(null);
      @Component({
        selector: 'test-scoped-stage',
        imports,
        template: `
          @if (around) {
            <div [epdfDocumentScope]="'a'">
              <epdf-stage [document]="source()">${page}</epdf-stage>
            </div>
          } @else {
            <epdf-stage [epdfDocumentScope]="'a'" [document]="source()">${page}</epdf-stage>
          }
        `,
      })
      class ScopedStage {
        readonly around = place === 'around the Stage';
        readonly source = source;
      }
      const { engine } = fakeEngine();
      const fixture = await mount(
        viewerHost({
          imports: [ScopedStage],
          config: { engine },
          features,
          template: '<test-scoped-stage />',
        }),
      );
      const kernel = kernelOf(fixture);
      await kernel.documents.open(bytesInput('a'));
      await settle(fixture);
      const inside = () =>
        fixture.debugElement.query(By.directive(Inside))?.componentInstance as Inside | undefined;
      expect(inside()?.page.documentId).toBe('a');

      let fail!: (error: Error) => void;
      vi.spyOn(engine, 'open').mockReturnValueOnce(
        new Promise((_, reject) => {
          fail = reject;
        }) as ReturnType<typeof engine.open>,
      );
      source.set(own);
      await settle(fixture);
      expect(kernel.documents.getActive()?.status).toBe('loading');
      expect(inside()).toBeUndefined();

      fail(new Error('offline'));
      await settle(fixture);
      expect(kernel.documents.getActive()?.status).toBe('error');
      expect(inside()).toBeUndefined();

      await kernel.documents.retry(kernel.documents.getActiveId()!);
      await settle(fixture);
      const stage = fixture.debugElement.query(By.directive(EpdfStage)).componentInstance;
      await expectOneDocument({ fixture, kernel, stage }, id);
    },
  );
});
