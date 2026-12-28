/**
 * `<epdf-stage [document]>`: the Stage shows the document it opened and no other, from the
 * moment it opens it: while it loads, when it fails, when a retry opens it after all, and when
 * it's locked. It closes that document when the source changes or the Stage goes, whatever id
 * the document has by then.
 */
import { Component, inject, input, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DocumentHandle, Engine, OpenSource } from '@embedpdf/core';
import { EpdfDocument, EpdfDocumentScope } from '@embedpdf/angular/runtime';
import { EpdfPageTemplate, EpdfStage, withStage } from '@embedpdf/angular/stage';
import { handleFor, kernelOf, mount, viewerHost } from './fixtures';

// happy-dom lays nothing out, so every element measures as a 800 × 600 box: enough for the
// Stage to place pages.
const measured = ['clientWidth', 'clientHeight'] as const;
const originals = measured.map((name) =>
  Object.getOwnPropertyDescriptor(HTMLElement.prototype, name),
);
beforeAll(() => {
  measured.forEach((name, index) =>
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get: () => [800, 600][index],
    }),
  );
});
afterAll(() => {
  measured.forEach((name, index) => {
    const original = originals[index];
    if (original) Object.defineProperty(HTMLElement.prototype, name, original);
  });
});
afterEach(() => TestBed.resetTestingModule());

const bytesOf = (name: string) => new TextEncoder().encode(name);

/** The three kinds of source: with an id, without one, and a function. The file is its name. */
const sources: readonly (readonly [string, (name: string) => OpenSource])[] = [
  ['a source with an id', (name) => ({ kind: 'bytes', id: name, bytes: bytesOf(name) })],
  ['a source without an id', (name) => ({ kind: 'bytes', bytes: bytesOf(name) })],
  ['a function', (name) => () => ({ kind: 'bytes', id: name, bytes: bytesOf(name) })],
];

/**
 * An engine that names each document after its file, and opens "slow" and "locked" ones only
 * when the test says so.
 */
function heldEngine() {
  const held: { open(): void; fail(): void }[] = [];
  const opened = (name: string): DocumentHandle => {
    const handle = handleFor(name);
    if (!name.startsWith('locked')) return handle;
    const security = {
      ...handle.security,
      passwordPrompt: { state: 'required', incorrect: false },
      unlock: () => Promise.resolve(),
    };
    return { ...handle, security } as unknown as DocumentHandle;
  };
  const engine = {
    open: ({ bytes }: { bytes: Uint8Array }) => {
      const name = new TextDecoder().decode(bytes);
      if (!name.startsWith('slow')) return Promise.resolve(opened(name));
      return new Promise<DocumentHandle>((resolve, reject) =>
        held.push({
          open: () => resolve(opened(name)),
          fail: () => reject(new Error('network down')),
        }),
      );
    },
    destroy: () => Promise.resolve(),
  } as unknown as Engine;
  /** The one open that waits for the test's answer. */
  const next = () => vi.waitFor(() => held.splice(0, 1)[0] ?? Promise.reject(new Error('no open')));
  return { engine, next };
}

/** The document what's inside a Stage talks to. */
@Component({
  selector: 'test-shown',
  template: '{{ document.status() }} {{ document.id() }}',
})
class Shown {
  readonly document = inject(EpdfDocument);
}

@Component({
  selector: 'test-own-stage',
  imports: [EpdfStage, EpdfPageTemplate, Shown],
  template: `
    <epdf-stage [document]="source()">
      <ng-template epdfPage><i class="page"></i></ng-template>
      <test-shown />
    </epdf-stage>
  `,
})
class OwnStage {
  readonly source = input<OpenSource>();
}

/** Two Stages, each with a document of its own; the first can go. */
@Component({
  selector: 'test-two',
  imports: [OwnStage],
  template: `
    @if (firstShown()) {
      <test-own-stage [source]="first()" />
    }
    <test-own-stage [source]="second()" />
  `,
})
class Two {
  readonly first = signal<OpenSource | undefined>(undefined);
  readonly firstShown = signal(true);
  readonly second = signal<OpenSource | undefined>(undefined);
}

async function twoStages() {
  const { engine, next } = heldEngine();
  const fixture = await mount(
    viewerHost({
      imports: [Two],
      features: [withStage()],
      config: { engine },
      template: '<test-two />',
    }),
  );
  const stages = () => fixture.debugElement.queryAll(By.directive(OwnStage));
  /** What a Stage shows: its document's status, and how many pages it draws. */
  const shownBy = (index: number) => {
    const element = stages()[index].nativeElement as HTMLElement;
    const { document } = stages()[index].query(By.directive(Shown)).componentInstance as Shown;
    return {
      id: document.id(),
      status: document.status(),
      pages: element.querySelectorAll('.page').length,
    };
  };
  return {
    two: fixture.debugElement.query(By.directive(Two)).componentInstance as Two,
    documents: kernelOf(fixture).documents,
    next,
    /** Wait until a Stage shows a document this way. */
    shows: (index: number, expected: { id?: string; status?: string; pages?: number }) =>
      vi.waitFor(async () => {
        await fixture.whenStable();
        expect(shownBy(index)).toMatchObject(expected);
      }),
  };
}

describe.each(sources)('<epdf-stage [document]> with %s', (_kind, sourceOf) => {
  it('shows its own document while it loads, when it fails, and when a retry opens it', async () => {
    const { two, documents, next, shows } = await twoStages();
    two.first.set(sourceOf('slow'));
    two.second.set(sourceOf('other'));
    await shows(1, { id: 'other', status: 'ready', pages: 1 });
    documents.setActive('other');
    await shows(0, { status: 'loading', pages: 0 });

    (await next()).fail();
    await shows(0, { status: 'error', pages: 0 });

    const failed = documents.list().find((document) => document.status === 'error')!;
    const retried = documents.retry(failed.id);
    await shows(0, { status: 'loading', pages: 0 });
    (await next()).open();
    await retried;
    await shows(0, { id: 'slow', status: 'ready', pages: 1 });
    await shows(1, { id: 'other', status: 'ready', pages: 1 });
  });

  it('closes its document when it goes, after a retry too', async () => {
    const { two, documents, next, shows } = await twoStages();
    two.first.set(sourceOf('slow'));
    two.second.set(sourceOf('other'));
    await shows(1, { id: 'other', status: 'ready' });
    (await next()).fail();
    await vi.waitFor(() =>
      expect(documents.list().map(({ status }) => status)).toEqual(['error', 'ready']),
    );
    const retried = documents.retry(documents.getOrder()[0]);
    (await next()).open();
    await retried;

    two.firstShown.set(false);
    await vi.waitFor(() => expect(documents.getOrder()).toEqual(['other']));
  });

  it('closes a document whose retry is still on its way', async () => {
    const { two, documents, next, shows } = await twoStages();
    two.first.set(sourceOf('slow'));
    two.second.set(sourceOf('other'));
    await shows(1, { id: 'other', status: 'ready' });
    (await next()).fail();
    await vi.waitFor(() =>
      expect(documents.list().map(({ status }) => status)).toEqual(['error', 'ready']),
    );
    const retried = documents.retry(documents.getOrder()[0]);
    retried.catch(() => {});
    await next();

    two.firstShown.set(false);
    await vi.waitFor(() => expect(documents.getOrder()).toEqual(['other']));
    await expect(retried).rejects.toMatchObject({ code: 'operation-cancelled' });
  });

  it('shows the new document at once when its source changes, and closes the one before', async () => {
    const { two, documents, next, shows } = await twoStages();
    two.first.set(sourceOf('first'));
    two.second.set(sourceOf('other'));
    await shows(0, { id: 'first', status: 'ready', pages: 1 });
    await shows(1, { id: 'other', status: 'ready' });

    two.first.set(sourceOf('slow'));
    await shows(0, { status: 'loading', pages: 0 });
    documents.setActive('other');
    await shows(0, { status: 'loading', pages: 0 });
    (await next()).open();
    await shows(0, { id: 'slow', status: 'ready', pages: 1 });
    expect([...documents.getOrder()].sort()).toEqual(['other', 'slow']);
  });

  it('changes its source while the document before is still loading', async () => {
    const { two, documents, next, shows } = await twoStages();
    two.first.set(sourceOf('slow'));
    two.second.set(sourceOf('other'));
    await shows(1, { id: 'other', status: 'ready' });
    await next();

    two.first.set(sourceOf('next'));
    await shows(0, { id: 'next', status: 'ready', pages: 1 });
    await vi.waitFor(() => expect([...documents.getOrder()].sort()).toEqual(['next', 'other']));
  });

  it('opens its document again when its source changes to a new one for the same document', async () => {
    const { two, documents, next, shows } = await twoStages();
    two.first.set(sourceOf('slow'));
    two.second.set(sourceOf('other'));
    (await next()).open();
    await shows(0, { id: 'slow', status: 'ready', pages: 1 });
    await shows(1, { id: 'other', status: 'ready' });

    two.first.set(sourceOf('slow'));
    await shows(0, { status: 'loading', pages: 0 });
    (await next()).open();
    await shows(0, { id: 'slow', status: 'ready', pages: 1 });
    expect([...documents.getOrder()].sort()).toEqual(['other', 'slow']);
  });

  it('leaves a document open that got the id after its own was closed', async () => {
    const { two, documents, shows } = await twoStages();
    two.first.set(sourceOf('first'));
    two.second.set(sourceOf('other'));
    await shows(0, { id: 'first', status: 'ready' });
    await shows(1, { id: 'other', status: 'ready' });

    const closing = documents.close('first');
    const replacement = documents.open({ kind: 'bytes', id: 'first', bytes: bytesOf('first') });
    two.firstShown.set(false);
    await Promise.all([closing, replacement]);
    await shows(0, { id: 'other', status: 'ready' });
    expect([...documents.getOrder()].sort()).toEqual(['first', 'other']);
  });

  it('shows that its document is locked, and its pages once it is unlocked', async () => {
    const { two, documents, shows } = await twoStages();
    two.first.set(sourceOf('locked'));
    two.second.set(sourceOf('other'));
    await shows(1, { id: 'other', status: 'ready' });
    documents.setActive('other');
    await shows(0, { id: 'locked', status: 'locked', pages: 0 });

    await documents.unlock('locked', { password: 'hunter2' });
    await shows(0, { id: 'locked', status: 'ready', pages: 1 });
  });
});

/** A Stage with a document of its own, and a scope that names a document, on it or around it. */
@Component({
  selector: 'test-scoped',
  imports: [EpdfStage, EpdfPageTemplate, EpdfDocumentScope, Shown],
  template: `
    @if (around()) {
      <div [epdfDocumentScope]="scope()">
        <epdf-stage [document]="source()">
          <ng-template epdfPage><i class="page"></i></ng-template>
          <test-shown />
        </epdf-stage>
      </div>
    } @else {
      <epdf-stage [epdfDocumentScope]="scope()" [document]="source()">
        <ng-template epdfPage><i class="page"></i></ng-template>
        <test-shown />
      </epdf-stage>
    }
  `,
})
class Scoped {
  readonly around = signal(false);
  readonly scope = signal('slow');
  readonly source = signal<OpenSource | undefined>(undefined);
}

describe.each(sources)('<epdf-stage [document]> with %s, and a scope', (_kind, sourceOf) => {
  it.each([
    ['on the Stage that names its document', false, 'slow'],
    ['around the Stage that names its document', true, 'slow'],
    ['on the Stage that names another', false, 'other'],
    ['around the Stage that names another', true, 'other'],
  ] as const)('%s, stays on its own when another is active', async (_place, around, scope) => {
    const { engine, next } = heldEngine();
    const fixture = await mount(
      viewerHost({
        imports: [Scoped],
        features: [withStage()],
        config: { engine },
        template: '<test-scoped />',
      }),
    );
    const { documents } = kernelOf(fixture);
    const scoped = fixture.debugElement.query(By.directive(Scoped)).componentInstance as Scoped;
    const shows = (expected: { id?: string; status: string; pages: number }) =>
      vi.waitFor(async () => {
        await fixture.whenStable();
        const { document } = fixture.debugElement.query(By.directive(Shown))
          .componentInstance as Shown;
        const pages = (fixture.nativeElement as HTMLElement).querySelectorAll('.page').length;
        expect({ id: document.id(), status: document.status(), pages }).toMatchObject(expected);
      });
    scoped.around.set(around);
    scoped.scope.set(scope);
    scoped.source.set(sourceOf('slow'));
    const opening = await next();
    await documents.open({ kind: 'bytes', id: 'other', bytes: bytesOf('other') });
    expect(documents.getActiveId()).toBe('other');
    await shows({ status: 'loading', pages: 0 });

    opening.fail();
    await shows({ status: 'error', pages: 0 });

    const failed = documents.list().find((document) => document.status === 'error')!;
    const retried = documents.retry(failed.id);
    await shows({ status: 'loading', pages: 0 });
    (await next()).open();
    await retried;
    await shows({ id: 'slow', status: 'ready', pages: 1 });
    expect(documents.getActiveId()).toBe('other');
  });
});

describe('<epdf-stage [document]>', () => {
  const [[, withId]] = sources;

  it('wins over a scope around it from the start', async () => {
    @Component({
      selector: 'test-scoped',
      imports: [EpdfDocumentScope, OwnStage],
      template: `<div [epdfDocumentScope]="'other'"><test-own-stage [source]="source()" /></div>`,
    })
    class Scoped {
      readonly source = signal<OpenSource | undefined>(undefined);
    }
    const { engine, next } = heldEngine();
    const fixture = await mount(
      viewerHost({
        imports: [Scoped],
        features: [withStage()],
        config: { engine, initialDocuments: [{ source: withId('other') }] },
        template: '<test-scoped />',
      }),
    );
    const shown = () => {
      const { document } = fixture.debugElement.query(By.directive(Shown))
        .componentInstance as Shown;
      return [document.id(), document.status()];
    };
    await vi.waitFor(() => expect(shown()).toEqual(['other', 'ready']));

    const scoped = fixture.debugElement.query(By.directive(Scoped)).componentInstance as Scoped;
    scoped.source.set(withId('slow'));
    await vi.waitFor(() => expect(shown()).toEqual(['slow', 'loading']));
    (await next()).open();
    await vi.waitFor(() => expect(shown()).toEqual(['slow', 'ready']));
  });

  it('without another document reads its own from the start', async () => {
    const { two, documents, next, shows } = await twoStages();
    two.first.set(withId('slow'));
    await shows(0, { id: 'slow', status: 'loading', pages: 0 });
    (await next()).open();
    await shows(0, { id: 'slow', status: 'ready', pages: 1 });
    expect(documents.getActiveId()).toBe('slow');
  });

  it('shows no pages once its document is closed elsewhere', async () => {
    const { two, documents, shows } = await twoStages();
    two.first.set(withId('own'));
    two.second.set(withId('other'));
    await shows(0, { id: 'own', status: 'ready', pages: 1 });
    await shows(1, { id: 'other', status: 'ready', pages: 1 });

    await documents.close('own');
    await shows(0, { pages: 0 });
    await shows(1, { id: 'other', status: 'ready', pages: 1 });
  });

  it('never closes a document it did not open', async () => {
    const { two, documents, shows } = await twoStages();
    two.second.set(withId('same'));
    await shows(1, { id: 'same', status: 'ready', pages: 1 });
    // Another Stage has that document open, so this one shows it and opens nothing.
    two.first.set(withId('same'));
    await shows(0, { id: 'same', status: 'ready', pages: 1 });

    two.firstShown.set(false);
    await shows(0, { id: 'same', status: 'ready', pages: 1 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(documents.getOrder()).toEqual(['same']);
  });
});
