import { afterEach, describe, expect, it, vi } from 'vitest';

import { attachPagePointer } from '../src/page-pointer';
import type { PagePointerPage } from '../src/page-pointer';
import { createStageSurface } from '../src/stage-surface';
import type { StageSurfaceHost } from '../src/stage-surface';
import { asElement, fakeElement } from './helpers/fake-element';

/**
 * The rules both pointer sources follow, played against each: the Stage's own
 * (`createStageSurface`) and a page's (`attachPagePointer`). A row is what a
 * person does, one step a line; the hub hears the same from either source.
 * The Stage has a drawing tool armed, so a finger on it presses as on a page.
 */

const PAGE = { kind: 'objectNumber', objectNumber: 3 } as const;

type Fake = ReturnType<typeof fakeElement>;
interface Source {
  element: Fake;
  window: Fake;
  /** Each sample the hub got: its phase, and `off` when it has no page. */
  heard: string[];
}

const heardOf = (sample: { phase: string; page?: unknown }) =>
  sample.page ? sample.phase : `${sample.phase} off`;

function stageSource(): Source {
  const heard: string[] = [];
  const win = fakeElement({
    devicePixelRatio: 1,
    matchMedia: () => ({ addEventListener() {}, removeEventListener() {} }),
  });
  vi.stubGlobal('window', win);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('performance', { now: () => 0 });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const element = fakeElement({
    clientWidth: 800,
    clientHeight: 600,
    scrollLeft: 0,
    scrollTop: 0,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600 }),
  });
  const stage: StageSurfaceHost = {
    panBy: () => {},
    zoomAround: () => {},
    beginGesture: () => {},
    endGesture: () => {},
    fling: () => {},
    isMoving: () => false,
    doubleTapZoom: () => {},
    setViewportSize: () => {},
    setDevicePixelRatio: () => {},
    getPageAt: (point) => ({ ref: PAGE, point }),
    viewportToPage: (_, point) => point,
  };
  createStageSurface(asElement(element), stage, {
    hub: {
      dispatchPointer: (sample) => heard.push(heardOf(sample)),
      getActiveTool: () => ({ touch: 'draw' }),
      wouldClaimTouch: () => false,
    },
  });
  return { element, window: win, heard };
}

function pageSource(): Source {
  const heard: string[] = [];
  const win = fakeElement();
  vi.stubGlobal('window', win);
  const element = fakeElement({ getBoundingClientRect: () => ({ left: 0, top: 0 }) });
  const page: PagePointerPage = {
    ref: PAGE,
    transform: { viewScale: 1, rotation: 0, zoom: 1 },
    toPagePoint: (x, y) => ({ x, y }),
  };
  attachPagePointer(
    asElement(element),
    { dispatchPointer: (sample) => heard.push(heardOf(sample)) },
    () => page,
  );
  return { element, window: win, heard };
}

/**
 * Play steps such as `pen 1 down`, `finger 2 up off` or `mouse 1 leave`. A
 * step over the page reaches the page and then the window, as the event
 * bubbles; `off` is a step outside the page, which only the window hears.
 */
function play(source: Source, steps: string[]): string[] {
  let x = 100;
  for (const step of steps) {
    const [who, id, what, where] = step.split(' ');
    x += 10;
    const event = {
      pointerId: Number(id),
      pointerType: who === 'finger' ? 'touch' : who,
      button: 0,
      clientX: x,
      clientY: 100,
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      preventDefault() {},
    };
    if (what === 'leave' || what === 'enter') {
      source.element.dispatch(`pointer${what}`, event);
      continue;
    }
    if (where !== 'off') source.element.dispatch(`pointer${what}`, event);
    source.window.dispatch(`pointer${what}`, event);
  }
  return source.heard;
}

const rows: Array<{ rule: string; steps: string[]; hub: string[] }> = [
  {
    rule: 'leaving the page ends the hover, with a move over no page',
    steps: ['mouse 1 move', 'mouse 1 move', 'mouse 1 leave'],
    hub: ['move', 'move', 'move off'],
  },
  {
    rule: 'a drag goes on outside the page, and ending there ends the hover',
    steps: [
      'mouse 1 move',
      'mouse 1 down',
      'mouse 1 move',
      'mouse 1 leave',
      'mouse 1 move off',
      'mouse 1 up off',
    ],
    hub: ['move', 'down', 'move', 'move', 'up', 'move off'],
  },
  {
    rule: 'a drag that comes back before it ends leaves a hover in place',
    steps: [
      'mouse 1 down',
      'mouse 1 leave',
      'mouse 1 move off',
      'mouse 1 enter',
      'mouse 1 move',
      'mouse 1 up',
    ],
    hub: ['down', 'move', 'move', 'up'],
  },
  {
    rule: 'another pointer leaving during a drag is not the drag ending outside',
    steps: ['pen 1 down', 'mouse 2 leave', 'pen 1 up'],
    hub: ['down', 'up'],
  },
  {
    rule: 'a finger leaves only when it lifts, so its leave says nothing',
    steps: ['finger 1 down', 'finger 1 up', 'finger 1 leave'],
    hub: ['down', 'up'],
  },
  {
    rule: "a finger outside the page neither moves nor ends a pen's drag",
    steps: [
      'pen 1 down',
      'pen 1 move',
      'finger 2 down off',
      'finger 2 move off',
      'finger 2 up off',
      'pen 1 move',
      'pen 1 up',
    ],
    hub: ['down', 'move', 'move', 'up'],
  },
  {
    rule: "a finger on the page during a pen's drag is ignored, its hover too",
    steps: [
      'pen 1 down',
      'finger 2 down',
      'finger 2 move',
      'finger 2 up',
      'pen 1 move',
      'pen 1 up',
    ],
    hub: ['down', 'move', 'up'],
  },
  {
    rule: "a second finger cancels a finger's press, and nothing starts until both lift",
    steps: [
      'finger 1 down',
      'finger 1 move',
      'finger 2 down',
      'finger 1 move',
      'finger 2 move',
      'pen 3 down',
      'pen 3 up',
      'finger 2 up',
      'finger 1 move',
      'finger 1 up',
      'finger 4 down',
    ],
    hub: ['down', 'move', 'cancel', 'down'],
  },
  {
    rule: "a cancelled pointer ends its press without a release; another's cancel does not",
    steps: ['pen 1 down', 'finger 2 cancel off', 'pen 1 move', 'pen 1 cancel', 'pen 1 up'],
    hub: ['down', 'move', 'cancel'],
  },
];

afterEach(() => vi.unstubAllGlobals());

describe.each([
  ['the Stage', stageSource],
  ['a page', pageSource],
])('the pointer source of %s', (_, source) => {
  it.each(rows)('$rule', ({ steps, hub }) => {
    expect(play(source(), steps)).toEqual(hub);
  });
});
