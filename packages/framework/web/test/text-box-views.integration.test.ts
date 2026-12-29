import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { attachPagePointer } from '../src/page-pointer';
import {
  attachTextBoxEditor,
  type TextBoxEditorAnnotation,
  type TextBoxEditorItem,
} from '../src/text-box-editor';
import { fakeEditor } from './helpers/fake-editor';
import { asElement, fakeElement } from './helpers/fake-element';

/**
 * One text box in several views of its document, with presses through the
 * views' own pointer sources. The latest press is the module's, so a test
 * that needs it elsewhere presses a view of its own first.
 */

type Ref = { objectNumber: number };

const item = (editing: boolean): TextBoxEditorItem<Ref> => ({
  id: 'obj:7',
  ref: { objectNumber: 7 },
  richText: { paragraphs: [{ runs: [{ text: 'hello' }] }] },
  face: { family: 'Helvetica', weight: 400, italic: false },
  editing,
});

describe('a text box that several views show', () => {
  let win = fakeElement();
  beforeEach(() => {
    vi.useFakeTimers();
    win = fakeElement();
    vi.stubGlobal('window', win);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** The box in as many views of its page as named, each with its own page to press on. */
  function views<Name extends string>(...names: Name[]) {
    let editingId: string | null = null;
    const annotation: TextBoxEditorAnnotation<Ref> = {
      draftRichText: () => {},
      setTextSelection: () => {},
      text: { toggleFormat: () => {} },
      getCssFontFamily: (face) => face.family,
      getFamilyOfCss: () => undefined,
      getEditingId: () => editingId,
    };
    const shown = names.map((name) => {
      const page = {};
      const element = Object.assign(fakeEditor().el, {
        isConnected: true,
        contentEditable: 'inherit',
        inert: false,
        scrollTop: 0,
        focus: vi.fn(),
        parentNode: page,
      });
      const surface = fakeElement({
        parentElement: page,
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
      });
      attachPagePointer(asElement(surface), { dispatchPointer: () => {} }, () => ({
        ref: { kind: 'objectNumber', objectNumber: 3 },
        transform: { viewScale: 1, rotation: 0, zoom: 1 },
        toPagePoint: (x, y) => ({ x, y }),
      }));
      return {
        name,
        element,
        surface,
        editor: attachTextBoxEditor(asElement(element), annotation),
      };
    });
    const named = (name: Name) => shown.find((view) => view.name === name)!;
    return {
      press: (name: Name) => {
        named(name).surface.dispatch('pointerdown', { button: 0, pointerId: 1 });
        win.dispatch('pointerup', { button: 0, pointerId: 1 });
      },
      /** The plugin starts or ends the edit, and every view follows, in order. */
      follow: (editing: boolean) => {
        editingId = editing ? 'obj:7' : null;
        for (const { editor } of shown) editor.update(item(editing), 1);
      },
      open: () =>
        shown.filter((view) => view.element.contentEditable === 'true').map((view) => view.name),
      inert: () => shown.filter((view) => view.element.inert).map((view) => view.name),
      focused: () =>
        shown.filter((view) => view.element.focus.mock.calls.length > 0).map((view) => view.name),
      named,
      annotation,
    };
  }

  it('opens only in the view that was pressed, whichever follows first', () => {
    for (const pressed of ['first', 'second'] as const) {
      const { press, follow, open, focused, inert } = views('first', 'second');
      press(pressed);
      follow(false);
      follow(true);
      vi.runAllTimers();
      expect(open()).toEqual([pressed]);
      expect(focused()).toEqual([pressed]);
      // The other view's box lets a press through to its page, which ends the edit.
      expect(inert()).toEqual([pressed === 'first' ? 'second' : 'first']);
      follow(false);
      expect(open()).toEqual([]);
      expect(inert()).toEqual([]);
    }
  });

  it('opens in the other view once that one is pressed', () => {
    const { press, follow, open } = views('first', 'second');
    for (const pressed of ['second', 'first', 'second'] as const) {
      press(pressed);
      follow(true);
      vi.runAllTimers();
      expect(open()).toEqual([pressed]);
      follow(false);
    }
  });

  it('opens in one view when code starts the edit and the last press was in none of them', () => {
    views('elsewhere').press('elsewhere');
    const { follow, open, focused } = views('first', 'second');
    follow(true);
    vi.runAllTimers();
    expect(open()).toEqual(['first']);
    expect(focused()).toEqual(['first']);
  });

  it('waits for the pressed view when a box is new, as its editors attach one by one', () => {
    const { press, named, focused } = views('first', 'second');
    press('second');
    named('first').editor.update(item(true), 1);
    expect(focused()).toEqual([]);
    named('second').editor.update(item(true), 1);
    vi.runAllTimers();
    expect(focused()).toEqual(['second']);
  });

  it('waits for the pressed view that draws the box only once it opens, past one that always does', () => {
    const { press, named, open, focused } = views('always', 'onceOpen');
    named('always').editor.update(item(false), 1);
    press('onceOpen');
    named('always').editor.update(item(true), 1);
    named('onceOpen').editor.update(item(true), 1);
    vi.runAllTimers();
    expect(open()).toEqual(['onceOpen']);
    expect(focused()).toEqual(['onceOpen']);
  });

  it('does not open an edit that ended, or whose view went, before it could', () => {
    views('elsewhere').press('elsewhere');
    const { follow, focused, named } = views('first', 'second');
    follow(true);
    follow(false);
    vi.runAllTimers();
    expect(focused()).toEqual([]);

    follow(true);
    named('first').editor.detach();
    vi.runAllTimers();
    expect(focused()).toEqual(['second']);
  });

  it('opens again in the view that draws the page anew, and never moves to another by itself', () => {
    const { press, follow, open, focused, named, annotation } = views('first', 'second');
    press('first');
    follow(true);
    vi.runAllTimers();
    named('first').editor.detach();
    named('second').editor.update(item(true), 2);
    vi.runAllTimers();
    expect(focused()).toEqual(['first']);

    const { element } = named('first');
    element.focus.mockClear();
    const again = attachTextBoxEditor(asElement(element), annotation);
    again.update(item(true), 1);
    expect(element.focus).toHaveBeenCalledTimes(1);
    expect(open()).toEqual(['first']);
  });
});
