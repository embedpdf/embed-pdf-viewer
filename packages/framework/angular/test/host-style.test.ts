/**
 * `hostStyle()`: a component's own style is on its element, and what the app writes there wins over
 * it, however it's written. That it takes no `style` attribute is for the browser tests to see:
 * they run under a policy that refuses one.
 */
import { Component, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { hostStyle } from '@embedpdf/angular/runtime';

@Component({ selector: 'epdf-box', host: { '[style]': 'hostStyle' }, template: '' })
class Box {
  protected readonly hostStyle = hostStyle('display: block; position: absolute; inset: 0');
}

/** The style of the `<epdf-box>` that `template` puts on the page. */
async function boxStyle(template: string, fields: object = {}) {
  @Component({ selector: 'app-root', imports: [Box], template })
  class App {
    constructor() {
      Object.assign(this, fields);
    }
  }
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  const fixture = TestBed.createComponent(App);
  await fixture.whenStable();
  const { style } = fixture.nativeElement.querySelector('epdf-box') as HTMLElement;
  return { style, settle: () => fixture.whenStable() };
}

afterEach(() => TestBed.resetTestingModule());

describe('hostStyle', () => {
  it("sets the component's own style", async () => {
    const { style } = await boxStyle('<epdf-box />');
    expect(style.display).toBe('block');
    expect(style.position).toBe('absolute');
  });

  it.each([
    ['style attribute', '<epdf-box style="display: flex; height: 100vh" />'],
    ['style bindings', `<epdf-box [style.display]="'flex'" [style.height.vh]="100" />`],
    ['style map', `<epdf-box [style]="{ display: 'flex', height: '100vh' }" />`],
  ])("lets the app's %s win, and keeps what it leaves out", async (_how, template) => {
    const { style } = await boxStyle(template);
    expect(style.display).toBe('flex');
    expect(style.height).toBe('100vh');
    expect(style.position).toBe('absolute');
  });

  it("comes back when the app's binding is undefined, which leaves the style to the component", async () => {
    const display = signal<string | undefined>('none');
    const { style, settle } = await boxStyle('<epdf-box [style.display]="display()" />', {
      display,
    });
    expect(style.display).toBe('none');
    display.set(undefined);
    await settle();
    expect(style.display).toBe('block');
  });
});
