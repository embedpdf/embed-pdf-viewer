// @vitest-environment happy-dom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent } from '@testing-library/react';
import { CommandsToken, commandsPlugin } from '../src/commands';
import type { ResolvedCommand } from '../src/commands';
import { Toolbar, custom, group, item, useStripView } from '../src/toolbar';
import type { BarSchema, StripView } from '../src/toolbar';
import { CounterToken, bytesInput, counterPlugin, viewerWith } from './counter-plugin';

/**
 * `<Toolbar>`: the render props draw the parts, the fit decides which show, what didn't fit goes
 * into the "More" menu, and command state stays live. happy-dom lays nothing out, so an element
 * here is as wide as its text (10px a character) and 20px tall, and the toolbar as wide as `room`
 * and as tall as `roomHeight`.
 */

let room = 1000;
let roomHeight = 1000;
beforeEach(() => {
  room = 1000;
  roomHeight = 1000;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const width = (this.textContent ?? '').trim().length * 10;
    return { width, height: 20, x: 0, y: 0, top: 0, left: 0, right: width, bottom: 20 } as DOMRect;
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => room);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => roomHeight);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const run = { one: vi.fn(), two: vi.fn(), three: vi.fn() };
let pressed = false;
const commands = () =>
  commandsPlugin({
    commands: [
      { id: 'one', label: 'One', run: run.one },
      { id: 'two', label: 'Two', run: run.two, active: () => pressed },
      { id: 'three', label: 'Three', run: run.three },
      { id: 'off', label: 'Off', run: () => {}, enabled: () => false },
      { id: 'page:go-to', label: 'Go to', run: () => {} },
    ],
  });

const bar: BarSchema = {
  id: 'main',
  sections: { start: [group('a', ['one', 'two'])], end: [group('b', ['three'])] },
};

/** The command renderer used below: a button with the command's label, pressed when active. */
const renderCommand = (command: ResolvedCommand, _variant: string, runIt: () => void) => (
  <button className="cmd" aria-pressed={command.active} onClick={runIt}>
    {command.label}
  </button>
);

async function mountToolbar(toolbar: React.ReactNode) {
  const { kernel } = await viewerWith([counterPlugin, commands()], toolbar);
  await act(() => kernel.documents.open(bytesInput('a')));
  return kernel;
}

/** What the live row shows: the elements outside the hidden measurement layer. */
const live = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter(
    (element) => !element.closest('[aria-hidden="true"]'),
  );

describe('<Toolbar>', () => {
  it('draws every command through renderCommand when there is room', async () => {
    await mountToolbar(<Toolbar bar={bar} renderCommand={renderCommand} />);
    expect(live('button.cmd').map((button) => button.textContent)).toEqual(['One', 'Two', 'Three']);
    expect(live('button[title="More"]')).toHaveLength(0);

    fireEvent.click(live('button.cmd')[0]!);
    expect(run.one).toHaveBeenCalled();
  });

  it('leaves a command that fails to onExecutionFailed, with no rejection of its own', async () => {
    const kernel = await mountToolbar(<Toolbar bar={bar} renderCommand={renderCommand} />);
    const failed = vi.fn();
    kernel.capability(CommandsToken).onExecutionFailed(failed);
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      run.one.mockRejectedValueOnce(new Error('offline'));
      fireEvent.click(live('button.cmd')[0]!);
      await vi.waitFor(() => expect(failed).toHaveBeenCalledTimes(1));
      await new Promise((done) => setTimeout(done));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('moves what does not fit into the "More" menu, whose rows run and close it', async () => {
    room = 70;
    await mountToolbar(<Toolbar bar={bar} renderCommand={renderCommand} />);
    const shown = live('button.cmd').map((button) => button.textContent);
    expect(shown.length).toBeLessThan(3);

    const more = live('button[title="More"]');
    expect(more).toHaveLength(1);
    fireEvent.click(more[0]!);
    const rows = live('[role="menu"] button');
    const hidden = rows.map((row) => row.textContent?.replace('• ', ''));
    expect([...shown, ...hidden].sort()).toEqual(['One', 'Three', 'Two']);

    fireEvent.click(rows[0]!);
    expect(live('[role="menu"]')).toHaveLength(0);
  });

  it('closes the "More" menu on a press outside it, not on one inside it or on its button', async () => {
    room = 70;
    await mountToolbar(<Toolbar bar={bar} renderCommand={renderCommand} />);
    const more = live('button[title="More"]')[0]!;
    fireEvent.click(more);
    fireEvent.pointerDown(live('[role="menu"] button')[0]!);
    fireEvent.pointerDown(more);
    expect(live('[role="menu"]')).toHaveLength(1);

    fireEvent.pointerDown(document.body);
    expect(live('[role="menu"]')).toHaveLength(0);
  });

  it('keeps command state live', async () => {
    pressed = false;
    const kernel = await mountToolbar(<Toolbar bar={bar} renderCommand={renderCommand} />);
    const two = () => live('button.cmd').find((button) => button.textContent === 'Two')!;
    expect(two().getAttribute('aria-pressed')).toBe('false');

    pressed = true;
    act(() => kernel.capability(CounterToken, 'a').touch());
    expect(two().getAttribute('aria-pressed')).toBe('true');
    pressed = false;
  });

  it('draws a custom item through its renderer, and its command where the renderer returns undefined', async () => {
    const schema: BarSchema = {
      id: 'main',
      sections: {
        center: [group('page', [custom('page-number', 'page:go-to'), custom('other', 'one')])],
      },
    };
    await mountToolbar(
      <Toolbar
        bar={schema}
        renderCommand={renderCommand}
        renderCustom={{
          'page-number': (variant) => <span className="page-number">Page ({variant})</span>,
          other: () => undefined,
        }}
      />,
    );
    expect(live('.page-number').map((found) => found.textContent)).toEqual(['Page (default)']);
    expect(live('button.cmd').map((button) => button.textContent)).toEqual(['One']);
  });

  it('measures a custom item that draws nothing in the measurement layer where it renders, by ctx.measure', async () => {
    room = 200;
    const schema: BarSchema = {
      id: 'main',
      sections: { center: [group('g', ['three', custom('wide', 'one')])] },
    };
    function Wide({ measure }: { measure: (length: number) => void }) {
      const report = React.useRef(measure);
      report.current = measure;
      React.useLayoutEffect(() => report.current(500), []);
      return <span className="wide">Wide</span>;
    }
    await mountToolbar(
      <Toolbar
        bar={schema}
        renderCommand={renderCommand}
        renderCustom={{
          wide: (_variant, ctx) =>
            ctx.layer === 'measure' ? null : <Wide measure={ctx.measure} />,
        }}
      />,
    );
    // The measurement layer holds nothing for it, so nothing there reports it as 0px wide.
    const layer = document.querySelector('[aria-hidden="true"]')!;
    expect([...layer.children].filter((measured) => measured.textContent === '')).toHaveLength(0);
    // 500px don't fit in 200: the item goes into "More", as its command.
    expect(document.querySelectorAll('.wide')).toHaveLength(0);
    fireEvent.click(live('button[title="More"]')[0]!);
    expect(live('[role="menu"] button').map((button) => button.textContent)).toContain('One');
  });

  it('without a renderer, a custom item is a native slot holding its command, measured live', async () => {
    const schema: BarSchema = {
      id: 'main',
      sections: { center: [group('page', [custom('page-number', 'page:go-to')])] },
    };
    await mountToolbar(<Toolbar bar={schema} renderCommand={renderCommand} />);
    const sockets = [...document.querySelectorAll('slot[name="page-number"]')];
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.closest('[aria-hidden="true"]')).toBeNull();
    expect(sockets[0]!.textContent).toBe('Go to');
  });

  /** The live row's sections, in order: the toolbar's children before the measurement layer. */
  const sections = () =>
    [...document.querySelector('[role="toolbar"]')!.children].filter(
      (child) => child.getAttribute('aria-hidden') !== 'true',
    ) as HTMLElement[];

  /** A title of your own that takes the rest of the bar, before the commands at its end. */
  const growing: BarSchema = {
    id: 'main',
    sections: {
      start: [group('title', [custom('title', undefined, { grow: true })])],
      end: [group('b', ['one', 'two', 'three'])],
    },
  };

  it('keeps each section at its items’ length, and the center balanced, while nothing grows', async () => {
    await mountToolbar(<Toolbar bar={bar} renderCommand={renderCommand} />);
    const [start, center, end] = sections();
    expect([start, center, end].map((section) => section!.style.flex)).toEqual([
      '0 0 auto',
      '0 0 auto',
      '0 0 auto',
    ]);
    expect(center!.style.marginLeft).toBe('auto');
    expect(center!.style.marginRight).toBe('auto');
    expect(
      live('[data-epdf-toolbar-item]').every((item) => item.style.display === 'contents'),
    ).toBe(true);
  });

  it('grows an item with grow and its section into the room left, a gap before the next section', async () => {
    await mountToolbar(
      <Toolbar
        bar={growing}
        renderCommand={renderCommand}
        renderCustom={{ title: () => <input className="title" style={{ flex: 1 }} /> }}
      />,
    );
    const [start, center, end] = sections();
    expect(start!.style.flex).toBe('1 0 auto');
    expect(center!.style.marginLeft).toBe('');
    expect(end!.getAttribute('style')).toContain('margin-inline-start: 8px');
    const box = live('.title')[0]!.parentElement!;
    expect(box.hasAttribute('data-epdf-toolbar-item')).toBe(true);
    expect(box.style.display).toBe('flex');
    expect(box.style.flex).toBe('1 0 auto');
  });

  it('counts a socket that grows at its own length, not the room it grew into', async () => {
    // Grown, the socket would take the whole toolbar; its own length is its text's.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const grown = this instanceof HTMLSlotElement && this.style.flexGrow === '1';
      const width = grown ? 990 : (this.textContent ?? '').trim().length * 10;
      return {
        width,
        height: 20,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: 20,
      } as DOMRect;
    });
    room = 200;
    await mountToolbar(<Toolbar bar={growing} renderCommand={renderCommand} />);
    const socket = document.querySelector<HTMLSlotElement>('slot[name="title"]')!;
    expect(socket.style.flexGrow).toBe('1');
    expect(live('button.cmd').map((button) => button.textContent)).toEqual(['One', 'Two', 'Three']);
    expect(live('button[title="More"]')).toHaveLength(0);
  });

  it('draws the default parts without render props', async () => {
    await mountToolbar(<Toolbar bar={bar} />);
    expect(live('button').map((button) => button.textContent)).toEqual(['One', 'Two', 'Three']);
  });
});

/** Press a key on what has focus. */
const press = (key: string) => fireEvent.keyDown(document.activeElement as HTMLElement, { key });

describe('<Toolbar> keyboard and screen readers', () => {
  it('is a toolbar to a screen reader, with its orientation and name', async () => {
    await mountToolbar(<Toolbar bar={bar} aria-label="Main" />);
    const toolbar = document.querySelector('[role="toolbar"]')!;
    expect(toolbar.getAttribute('aria-orientation')).toBe('horizontal');
    expect(toolbar.getAttribute('aria-label')).toBe('Main');
  });

  it('says whether a toggle is pressed, and leaves aria-pressed off the other buttons', async () => {
    pressed = false;
    await mountToolbar(<Toolbar bar={bar} />);
    const pressedOf = (label: string) =>
      live('button')
        .find((button) => button.textContent === label)!
        .getAttribute('aria-pressed');
    expect(pressedOf('One')).toBeNull();
    expect(pressedOf('Two')).toBe('false');
    expect(pressedOf('Three')).toBeNull();
  });

  it('is one tab stop, with arrow keys, Home and End between its buttons, past a disabled one', async () => {
    const schema: BarSchema = {
      id: 'main',
      sections: { start: [group('a', ['one', 'off', 'two'])], end: [group('b', ['three'])] },
    };
    await mountToolbar(<Toolbar bar={schema} />);
    const button = (label: string) => live('button').find((each) => each.textContent === label)!;
    const stops = ['One', 'Two', 'Three'].map(button);
    expect(stops.map((stop) => stop.tabIndex)).toEqual([0, -1, -1]);

    stops[0]!.focus();
    press('ArrowRight');
    expect(document.activeElement).toBe(button('Two'));
    press('End');
    expect(document.activeElement).toBe(button('Three'));
    press('ArrowRight');
    expect(document.activeElement).toBe(button('One'));
    press('ArrowLeft');
    expect(document.activeElement).toBe(button('Three'));
    expect(stops.map((stop) => stop.tabIndex)).toEqual([-1, -1, 0]);
  });

  it('makes the first focusable element of a custom item its stop, and leaves it its keys', async () => {
    const schema: BarSchema = {
      id: 'main',
      sections: { center: [group('page', [custom('page-number', 'page:go-to'), 'one'])] },
    };
    await mountToolbar(
      <Toolbar
        bar={schema}
        renderCustom={{
          'page-number': () => (
            <span>
              <input aria-label="Page" />
              <button type="button">Go</button>
            </span>
          ),
        }}
      />,
    );
    const input = live('input')[0]!;
    const one = live('button').find((each) => each.textContent === 'One')!;
    one.focus();
    press('ArrowLeft');
    expect(document.activeElement).toBe(input);
    // The field keeps Left and Right for its caret.
    press('ArrowRight');
    expect(document.activeElement).toBe(input);
    // The item's other controls are the item's own.
    expect(live('button').find((each) => each.textContent === 'Go')!.tabIndex).toBe(0);
  });

  it('opens "More" on its first row, moves with the arrows, and Escape gives focus back', async () => {
    room = 70;
    await mountToolbar(<Toolbar bar={bar} />);
    const more = live('button[title="More"]')[0]!;
    more.focus();
    fireEvent.click(more);
    const rows = live('[role="menu"] button');
    expect(document.activeElement).toBe(rows[0]);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    press('ArrowDown');
    expect(document.activeElement).toBe(rows[1]);

    press('Escape');
    expect(live('[role="menu"]')).toHaveLength(0);
    expect(document.activeElement).toBe(more);
    expect(more.getAttribute('aria-expanded')).toBe('false');
  });

  it('gives focus back to "More" when a row is picked', async () => {
    room = 70;
    await mountToolbar(<Toolbar bar={bar} />);
    const more = live('button[title="More"]')[0]!;
    fireEvent.click(more);
    press('Enter');
    expect(live('[role="menu"]')).toHaveLength(0);
    expect(document.activeElement).toBe(more);
  });

  it('keeps the measured copies out of focus and away from screen readers', async () => {
    await mountToolbar(<Toolbar bar={bar} />);
    const layer = document.querySelector('[aria-hidden="true"]')!;
    expect(layer.hasAttribute('inert')).toBe(true);
    expect(layer.querySelectorAll('button').length).toBeGreaterThan(0);
  });
});

describe('<Toolbar orientation="vertical">', () => {
  const rail: BarSchema = {
    id: 'rail',
    sections: {
      start: [group('a', [item('one', { variants: ['icon+label', 'icon'] }), 'two'])],
      end: [group('b', ['three'])],
    },
  };

  it('fits the height it has, whatever its width, and draws every command as its icon', async () => {
    // Too narrow for a single label across, but tall enough for every button.
    room = 10;
    const variants = new Set<string>();
    await mountToolbar(
      <Toolbar
        bar={rail}
        orientation="vertical"
        renderCommand={(command, variant, runIt) => {
          variants.add(variant);
          return renderCommand(command, variant, runIt);
        }}
      />,
    );
    expect(document.querySelector('[role="toolbar"]')!.getAttribute('aria-orientation')).toBe(
      'vertical',
    );
    expect(live('button.cmd').map((button) => button.textContent)).toEqual(['One', 'Two', 'Three']);
    expect(live('button[title="More"]')).toHaveLength(0);
    expect([...variants]).toEqual(['icon']);
  });

  it('makes room when its height runs out', async () => {
    // Three 20px buttons, two 8px gaps and a separator take 85px.
    roomHeight = 50;
    await mountToolbar(<Toolbar bar={rail} orientation="vertical" renderCommand={renderCommand} />);
    expect(live('button.cmd').length).toBeLessThan(3);
    expect(live('button[title="More"]')).toHaveLength(1);
  });

  it('moves with Up and Down, and leaves Left and Right alone', async () => {
    await mountToolbar(<Toolbar bar={rail} orientation="vertical" />);
    const button = (label: string) => live('button').find((each) => each.textContent === label)!;
    button('One').focus();
    press('ArrowRight');
    expect(document.activeElement).toBe(button('One'));
    press('ArrowDown');
    expect(document.activeElement).toBe(button('Two'));
    press('ArrowUp');
    expect(document.activeElement).toBe(button('One'));
  });
});

describe('useStripView', () => {
  it('is the visible commands of a bar, and null when none is', async () => {
    const views: (StripView | null)[] = [];
    function Probe({ schema }: { schema: BarSchema | undefined }) {
      views.push(useStripView(schema));
      return null;
    }
    const { kernel, rerender } = await viewerWith(
      [counterPlugin, commands()],
      <Probe schema={bar} />,
    );
    await act(() => kernel.documents.open(bytesInput('a')));
    const latest = () => views[views.length - 1];
    expect(latest()?.groups.map((each) => each.commands.map((command) => command.id))).toEqual([
      ['one', 'two'],
      ['three'],
    ]);

    rerender(<Probe schema={undefined} />);
    expect(latest()).toBeNull();
  });
});
