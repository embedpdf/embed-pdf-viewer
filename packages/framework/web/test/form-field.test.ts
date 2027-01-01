import { describe, expect, it, vi } from 'vitest';

import {
  ariaRequiredOf,
  toggleSaysRequired,
  autocompleteOf,
  bindWidgetEvents,
  createOptimisticSelection,
  createTextFieldEditor,
  fieldPlaceholderStyleOf,
  fieldTintOf,
  formColorsOf,
  listBoxStyleOf,
  pressToggle,
  recordAccentStyleOf,
  recordOutlineStyleOf,
  recordPlaceholderStyleOf,
  requiredEdgeOf,
  showSelectedOptions,
  textFieldStyleOf,
  type FieldLook,
  type FormColors,
} from '../src/form-field';
import { asElement, fakeElement } from './helpers/fake-element';

const colors: FormColors = { focus: 'F', border: 'B', background: 'BG', text: 'T' };

const look: FieldLook = {
  border: null,
  borderWidth: 1,
  borderStyle: 'dashed',
  background: null,
  color: null,
  fontFamily: 'times-bold',
  fontSize: 10,
  textAlign: 'right',
};

describe('formColorsOf', () => {
  it('paints the focus ring in the accent and an unset edge in the accent at 55%', () => {
    const painted = formColorsOf(
      { focus: { color: null }, fields: { border: null, background: '#fff', color: '#000' } },
      '#123456',
    );
    expect(painted.focus).toBe('var(--epdf-form-focus, var(--epdf-accent, #123456))');
    expect(painted.border).toContain('color-mix(in srgb');
    expect(painted.background).toBe('var(--epdf-form-field-background, #fff)');
    expect(painted.text).toBe('var(--epdf-form-field-color, #000)');
    // No `fields.required` at all, as settings read before the setting existed: no color.
    expect(painted.required).toBeNull();
  });

  it('paints the required edge only once `fields.required` gives a color', () => {
    const fields = { border: null, background: '#fff', color: '#000' };
    const off = formColorsOf(
      { focus: { color: null }, fields: { ...fields, required: null } },
      '#1',
    );
    // The variable changes a color the setting gives; it doesn't give one itself.
    expect(off.required).toBeNull();
    const on = formColorsOf(
      { focus: { color: null }, fields: { ...fields, required: '#b45309' } },
      '#1',
    );
    expect(on.required).toBe('var(--epdf-form-field-required, #b45309)');
  });
});

describe('a required field that is still empty', () => {
  const asked = { yours: true, required: true, empty: true };

  it('has its edge in the required color: the user’s own, required and empty', () => {
    expect(requiredEdgeOf(asked, { required: 'R' })).toBe('R');
    // A box that doesn't say whose it is counts as the user's.
    expect(requiredEdgeOf({ required: true, empty: true }, { required: 'R' })).toBe('R');
  });

  it('has none once it holds something, when it isn’t required, or isn’t the user’s', () => {
    expect(requiredEdgeOf({ ...asked, empty: false }, { required: 'R' })).toBeNull();
    expect(requiredEdgeOf({ ...asked, required: false }, { required: 'R' })).toBeNull();
    expect(requiredEdgeOf({ ...asked, yours: false }, { required: 'R' })).toBeNull();
    // A box that says nothing about itself is asked for nothing.
    expect(requiredEdgeOf({}, { required: 'R' })).toBeNull();
  });

  it('has none while the setting gives no color', () => {
    expect(requiredEdgeOf(asked, { required: null })).toBeNull();
    expect(requiredEdgeOf(asked, {})).toBeNull();
    expect(requiredEdgeOf(asked, colors)).toBeNull();
  });

  it('says so to a screen reader, and says nothing for a field that isn’t required', () => {
    expect(ariaRequiredOf(true)).toEqual({ 'aria-required': true });
    expect(ariaRequiredOf(false)).toEqual({});
  });

  it('a checkbox says it, and a radio button doesn’t: the state is a radio group’s', () => {
    expect(toggleSaysRequired({ kind: 'checkbox', required: true })).toBe(true);
    expect(toggleSaysRequired({ kind: 'checkbox', required: false })).toBe(false);
    expect(toggleSaysRequired({ kind: 'radio', required: true })).toBe(false);
    expect(toggleSaysRequired({ kind: 'radio', required: false })).toBe(false);
  });
});

describe('a group’s color on a field', () => {
  it('is a fill of the color as strong as the accent says, with the variable over it', () => {
    expect(fieldTintOf({ color: '#2563eb', strength: 0.2 }).fill).toBe(
      'color-mix(in srgb, #2563eb calc(var(--epdf-form-field-tint, 0.2) * 100%), transparent)',
    );
    expect(fieldTintOf({ color: 'var(--signer-1)', strength: 0.16 }).fill).toBe(
      'color-mix(in srgb, var(--signer-1) calc(var(--epdf-form-field-tint, 0.16) * 100%), transparent)',
    );
  });

  it('is an edge of the color itself, whatever the strength', () => {
    expect(fieldTintOf({ color: '#2563eb', strength: 0.2 }).edge).toBe('#2563eb');
    expect(fieldTintOf({ color: 'var(--signer-1)', strength: 1 }).edge).toBe('var(--signer-1)');
  });

  it('lets `--epdf-form-field-tint-color` win over the color of a field in no group', () => {
    const tint = fieldTintOf({
      color: '#0ea5e9',
      strength: 0.16,
      setting: 'form.fields.tintColor',
    });
    expect(tint.edge).toBe('var(--epdf-form-field-tint-color, #0ea5e9)');
    expect(tint.fill).toBe(
      'color-mix(in srgb, var(--epdf-form-field-tint-color, #0ea5e9) calc(var(--epdf-form-field-tint, 0.16) * 100%), transparent)',
    );
    // A group's color is the app's, and no variable stands in for it; nor for a color of a
    // setting no variable overrides.
    expect(fieldTintOf({ color: '#2563eb', strength: 0.16 }).edge).toBe('#2563eb');
    expect(
      fieldTintOf({ color: '#2563eb', strength: 0.16, setting: 'form.fields.unknown' }).edge,
    ).toBe('#2563eb');
  });

  it('lets `--epdf-form-field-anyone-tint-color` win over the color of a field anyone fills in', () => {
    const tint = fieldTintOf({
      color: '#0891b2',
      strength: 0.16,
      setting: 'form.fields.anyoneTintColor',
    });
    expect(tint.edge).toBe('var(--epdf-form-field-anyone-tint-color, #0891b2)');
    expect(tint.fill).toBe(
      'color-mix(in srgb, var(--epdf-form-field-anyone-tint-color, #0891b2) calc(var(--epdf-form-field-tint, 0.16) * 100%), transparent)',
    );
  });

  it('outlines a lent record with no look and no tint in the form’s edge color', () => {
    expect(recordOutlineStyleOf({ color: null }, '#3858e9')).toEqual({
      position: 'absolute',
      inset: '0',
      boxSizing: 'border-box',
      boxShadow:
        'inset 0 0 0 1px var(--epdf-form-field-border, color-mix(in srgb, var(--epdf-accent, #3858e9) 55%, transparent))',
      pointerEvents: 'none',
    });
    expect(recordOutlineStyleOf({ color: '#64748b' }, '#3858e9').boxShadow).toBe(
      'inset 0 0 0 1px var(--epdf-form-field-border, #64748b)',
    );
  });

  it('fills a lent record’s frame, above its drawing, with the variable over its strength', () => {
    expect(recordAccentStyleOf({ color: '#2563eb', strength: 0.4 })).toEqual({
      position: 'absolute',
      inset: '0',
      boxSizing: 'border-box',
      background:
        'color-mix(in srgb, #2563eb calc(var(--epdf-form-field-tint, 0.4) * 100%), transparent)',
      boxShadow: 'inset 0 0 0 1px #2563eb',
      pointerEvents: 'none',
    });
  });
});

describe('what an empty field shows for its purpose', () => {
  const frame = { left: 10, top: 20, width: 320, height: 40 };
  // A box 160 points wide drawn 320 pixels wide: two pixels per point.
  const field = { box: { width: 160 }, look };

  it('fills the box as the layer’s own paint: no pointer, no selection, its own text rules', () => {
    const style = fieldPlaceholderStyleOf(field, frame, '#64748b');
    expect(style).toMatchObject({
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      userSelect: 'none',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      // The page's own text rules don't reach it, nor its direction.
      direction: 'ltr',
      fontStyle: 'normal',
      fontWeight: '400',
      letterSpacing: 'normal',
      textTransform: 'none',
    });
  });

  it('is written in the placeholder color: the variable first, then the setting, then the built-in one', () => {
    expect(fieldPlaceholderStyleOf(field, frame, '#64748b').color).toBe(
      'var(--epdf-form-field-placeholder, #64748b)',
    );
    expect(fieldPlaceholderStyleOf(field, frame, 'var(--muted)').color).toBe(
      'var(--epdf-form-field-placeholder, var(--muted))',
    );
    expect(fieldPlaceholderStyleOf(field, frame).color).toBe(
      'var(--epdf-form-field-placeholder, rgb(31 42 68 / 0.55))',
    );
  });

  it('takes the field’s own text size and alignment, scaled with the page', () => {
    // 10 pt at two pixels per point, aligned as the field's text is.
    expect(fieldPlaceholderStyleOf(field, frame)).toMatchObject({
      fontSize: '20px',
      textAlign: 'right',
      padding: '0 4px',
    });
    expect(
      fieldPlaceholderStyleOf({ ...field, look: { ...look, textAlign: 'center' } }, frame)
        .textAlign,
    ).toBe('center');
    expect(
      fieldPlaceholderStyleOf({ ...field, look: { ...look, textAlign: 'left' } }, frame).textAlign,
    ).toBe('left');
  });

  it('sits where the form plugin says the value will be, over the field’s own alignment', () => {
    // A signature or image field's box: the plugin says the middle, whatever `/Q` says.
    expect(fieldPlaceholderStyleOf({ ...field, placeholderAlign: 'center' }, frame).textAlign).toBe(
      'center',
    );
    // A text field's box: the plugin says its own alignment.
    expect(fieldPlaceholderStyleOf({ ...field, placeholderAlign: 'left' }, frame).textAlign).toBe(
      'left',
    );
  });

  it('on a lent field sits where the placeholder says, else where the record aligns its text', () => {
    const box = { width: 160 };
    const pixels = { width: 320, height: 40 };
    const record = { fontSize: 10, textAlign: 'right' };
    expect(
      recordPlaceholderStyleOf(
        { text: 'Initials', color: 'tomato', align: 'center' },
        record,
        box,
        pixels,
      ).textAlign,
    ).toBe('center');
    expect(
      recordPlaceholderStyleOf({ text: 'Name', color: 'tomato' }, record, box, pixels).textAlign,
    ).toBe('right');
  });

  it('sits on a side of the screen, whatever direction the page writes in', () => {
    const box = { width: 160 };
    const pixels = { width: 320, height: 40 };
    for (const side of ['left', 'center', 'right'] as const) {
      // The side by its name, in a block whose direction is pinned: nothing in it is the start
      // or the end of a writing direction, which a right-to-left page would turn round.
      const pinned = { display: 'block', textAlign: side, direction: 'ltr' };
      const filling = fieldPlaceholderStyleOf(
        { ...field, look: { ...look, textAlign: side } },
        frame,
      );
      expect(filling).toMatchObject(pinned);
      expect(filling).not.toHaveProperty('justifyContent');
      expect(filling).not.toHaveProperty('alignItems');
      const lent = recordPlaceholderStyleOf(
        { text: 'Name', color: 'tomato' },
        { fontSize: 10, textAlign: side },
        box,
        pixels,
      );
      expect(lent).toMatchObject(pinned);
      expect(lent).not.toHaveProperty('justifyContent');
      // A signature field's placeholder says its own side, over the record's.
      expect(
        recordPlaceholderStyleOf(
          { text: 'Signature', color: 'tomato', align: side },
          { fontSize: 10, textAlign: 'left' },
          box,
          pixels,
        ),
      ).toMatchObject(pinned);
    }
  });

  it('reads by its own words: their first strong character, left to right with none', () => {
    // The browser picks the direction from the text itself, so a Hebrew label reads from the
    // right on a left-to-right page and an English one from the left on a right-to-left page.
    expect(fieldPlaceholderStyleOf(field, frame).unicodeBidi).toBe('plaintext');
    expect(fieldPlaceholderStyleOf({ ...field, multiline: true }, frame).unicodeBidi).toBe(
      'plaintext',
    );
    expect(
      recordPlaceholderStyleOf(
        { text: 'שם מלא:', color: 'tomato' },
        { fontSize: 10, textAlign: 'left' },
        { width: 160 },
        { width: 320, height: 40 },
      ),
    ).toMatchObject({ unicodeBidi: 'plaintext', direction: 'ltr', textAlign: 'left' });
  });

  it('puts one line in the middle of its box: a line as tall as the box', () => {
    expect(fieldPlaceholderStyleOf(field, frame)).toMatchObject({
      lineHeight: '40px',
      padding: '0 4px',
    });
    expect(fieldPlaceholderStyleOf(field, { ...frame, height: 27.5 }).lineHeight).toBe('27.5px');
    // A lent field's record says nothing about lines: its placeholder is one line.
    expect(
      recordPlaceholderStyleOf(
        { text: 'Name', color: 'tomato' },
        { fontSize: 10, textAlign: 'right' },
        { width: 160 },
        { width: 320, height: 40 },
      ),
    ).toMatchObject({ lineHeight: '40px', padding: '0 4px' });
    expect(
      recordPlaceholderStyleOf(
        { text: 'Name', color: 'tomato' },
        null,
        { width: 160 },
        {
          width: 80,
          height: 10,
        },
      ).lineHeight,
    ).toBe('10px');
  });

  it('is 12 pt for a size that fits the box, and never taller than the box has room for', () => {
    const fitted = { ...field, look: { ...look, fontSize: 0 } };
    expect(fieldPlaceholderStyleOf(fitted, frame).fontSize).toBe('24px');
    // A box 20 pixels tall has room for 14.
    expect(fieldPlaceholderStyleOf(fitted, { ...frame, height: 20 }).fontSize).toBe('14px');
    expect(
      fieldPlaceholderStyleOf({ ...field, look: { ...look, fontSize: 30 } }, frame).fontSize,
    ).toBe('28px');
  });

  it('starts at the top of a box for several lines, on the same side', () => {
    // Lines of their own height, under the box's padding, instead of one line as tall as the box.
    expect(fieldPlaceholderStyleOf({ ...field, multiline: true }, frame)).toMatchObject({
      lineHeight: '1.2',
      padding: '4px',
      textAlign: 'right',
    });
    expect(
      fieldPlaceholderStyleOf(
        { ...field, multiline: true, look: { ...look, textAlign: 'left' } },
        frame,
      ),
    ).toMatchObject({ lineHeight: '1.2', padding: '4px', textAlign: 'left' });
  });

  it('on a lent field takes the record’s own text and the placeholder’s own color', () => {
    const placeholder = { text: 'Name', color: 'tomato' };
    // The same field, lent: its frame in page points, and that frame in pixels.
    const box = { width: 160 };
    const pixels = { width: 320, height: 40 };
    expect(
      recordPlaceholderStyleOf(placeholder, { fontSize: 10, textAlign: 'right' }, box, pixels),
    ).toEqual(fieldPlaceholderStyleOf(field, frame, 'tomato'));
    // A record that says nothing about its text is drawn as 12 pt from the left.
    expect(recordPlaceholderStyleOf(placeholder, null, box, pixels)).toMatchObject({
      fontSize: '24px',
      textAlign: 'left',
      color: 'var(--epdf-form-field-placeholder, tomato)',
    });
    expect(
      recordPlaceholderStyleOf(placeholder, { textAlign: 'justify' }, box, pixels).textAlign,
    ).toBe('left');
    // The size follows the pixels the frame has, whatever the zoom is called.
    expect(
      recordPlaceholderStyleOf(placeholder, { fontSize: 10 }, box, { width: 80, height: 10 })
        .fontSize,
    ).toBe('5px');
  });
});

describe('autocomplete from a field’s purpose', () => {
  it('is the purpose where the purpose is one of the web’s names for a value', () => {
    for (const purpose of ['name', 'email', 'organization', 'organization-title']) {
      expect(autocompleteOf(purpose)).toBe(purpose);
    }
  });

  it('is left out for every other purpose, and for none', () => {
    for (const purpose of ['signature', 'initials', 'date-signed', 'ticket-number', 'Name', '']) {
      expect(autocompleteOf(purpose)).toBeUndefined();
    }
    expect(autocompleteOf(null)).toBeUndefined();
    expect(autocompleteOf(undefined)).toBeUndefined();
  });
});

describe('field looks', () => {
  it('sizes a text field’s font with the page, and fits an unsized one to its box', () => {
    const frame = { left: 0, top: 0, width: 200, height: 20 };
    const field = { box: { width: 100 }, look, multiline: false, comb: false, maxLength: null };
    // The font is the editor layout's: nothing is read off the font's name.
    expect(textFieldStyleOf(field, frame, colors)).toEqual({
      fontSize: '20px',
      textAlign: 'right',
      color: 'T',
      background: 'BG',
    });
    const fitted = { ...field, look: { ...look, fontSize: 0 } };
    expect(textFieldStyleOf(fitted, frame, colors).fontSize).toBe(`${20 * 0.72}px`);
    expect(textFieldStyleOf({ ...fitted, multiline: true }, frame, colors).fontSize).toBe('24px');
  });

  it('spaces a comb field’s cells', () => {
    const frame = { left: 0, top: 0, width: 100, height: 20 };
    const comb = { box: { width: 100 }, look, multiline: false, comb: true, maxLength: 5 };
    expect(textFieldStyleOf(comb, frame, colors).letterSpacing).toBe('10px');
    // Laid out twice as big: the size and the spacing double with it.
    expect(textFieldStyleOf(comb, frame, colors, 2)).toMatchObject({
      fontSize: '20px',
      letterSpacing: '20px',
    });
  });

  it('draws a list box’s border at least a pixel wide, in the field’s own style and font', () => {
    const font = {
      fontFamily: '"epdf-times", serif',
      fontWeight: 700,
      fontStyle: 'normal' as const,
    };
    const style = listBoxStyleOf(
      { box: { width: 100 }, look: { ...look, borderWidth: 0.25, fontSize: null } },
      { left: 0, top: 0, width: 200, height: 50 },
      colors,
      { ...font, programs: [] } as typeof font,
    );
    expect(style).toEqual({
      ...font,
      fontSize: '24px',
      textAlign: 'right',
      color: 'T',
      background: 'BG',
      borderWidth: '1px',
      borderStyle: 'dashed',
      borderColor: 'B',
    });
  });

  it('a list box shows its group’s color over its own background, and as its border', () => {
    const style = listBoxStyleOf(
      {
        box: { width: 100 },
        look: { ...look, background: '#fafafa' },
        accent: { color: '#2563eb', strength: 0.2 },
      },
      { left: 0, top: 0, width: 200, height: 50 },
      colors,
    );
    const tint = fieldTintOf({ color: '#2563eb', strength: 0.2 });
    expect(style.background).toBe(`linear-gradient(${tint.fill}, ${tint.fill}), #fafafa`);
    expect(style.borderColor).toBe(tint.edge);
  });

  it('a required list box that is still empty has its border in the required color', () => {
    const frame = { left: 0, top: 0, width: 200, height: 50 };
    const accent = { color: '#2563eb', strength: 0.2 };
    const list = { box: { width: 100 }, look, required: true, empty: true };
    const asked = { ...colors, required: 'R' };
    // Over the field's own border, and over its group's edge; the group's fill stays.
    expect(listBoxStyleOf(list, frame, asked).borderColor).toBe('R');
    const tinted = listBoxStyleOf({ ...list, accent }, frame, asked);
    expect(tinted.borderColor).toBe('R');
    expect(tinted.background).toContain(fieldTintOf(accent).fill);
    // Filled in, or with no color given, it is the border it was.
    expect(listBoxStyleOf({ ...list, empty: false }, frame, asked).borderColor).toBe('B');
    expect(listBoxStyleOf(list, frame, colors).borderColor).toBe('B');
  });
});

describe('bindWidgetEvents', () => {
  it('names each pointer and focus event as the actions plugin does, until detached', () => {
    const box = fakeElement();
    const notify = vi.fn();
    const detach = bindWidgetEvents(asElement(box), notify);
    for (const type of [
      'pointerenter',
      'pointerleave',
      'pointerdown',
      'pointerup',
      'focusin',
      'focusout',
    ]) {
      box.dispatch(type);
    }
    expect(notify.mock.calls.map(([kind]) => kind)).toEqual([
      'cursorEnter',
      'cursorExit',
      'mouseDown',
      'mouseUp',
      'focus',
      'blur',
    ]);
    detach();
    expect(box.listenerCount('focusout')).toBe(0);
  });
});

describe('pressToggle', () => {
  const toggle = {
    fieldRef: 'agree',
    kind: 'checkbox' as const,
    checked: false,
    exportValue: 'Yes',
    disabled: false,
  };

  it('writes the value first, then runs the widget’s action', async () => {
    const order: string[] = [];
    const form = { setValue: vi.fn(async () => void order.push('write')) };
    await new Promise<void>((resolve) =>
      pressToggle(form, toggle, () => {
        order.push('activate');
        resolve();
      }),
    );
    expect(form.setValue).toHaveBeenCalledWith('agree', { value: 'Yes' });
    expect(order).toEqual(['write', 'activate']);
  });

  it('clears a checked checkbox, keeps a radio button on, and only runs a read-only one’s action', async () => {
    const form = { setValue: vi.fn(async () => undefined) };
    const activated = vi.fn();
    pressToggle(form, { ...toggle, checked: true }, activated);
    pressToggle(form, { ...toggle, kind: 'radio', checked: true }, activated);
    pressToggle(form, { ...toggle, disabled: true }, activated);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(form.setValue.mock.calls).toEqual([
      ['agree', { value: null }],
      ['agree', { value: 'Yes' }],
    ]);
    expect(activated).toHaveBeenCalledTimes(3);
  });
});

describe('createTextFieldEditor', () => {
  function harness(
    commit: () => Promise<{ readonly status: string } | null> = async () => ({ status: 'applied' }),
  ) {
    const form = { draftText: vi.fn(), commitDraftText: vi.fn(commit), discardDraftText: vi.fn() };
    const editor = createTextFieldEditor(form, 'name', 'Ada');
    return { form, editor };
  }

  it('drafts each keystroke and commits a change on blur', () => {
    const { form, editor } = harness();
    editor.focus();
    editor.input('Ada L');
    expect(form.draftText).toHaveBeenCalledWith('name', 'Ada L');
    expect(editor.getState()).toEqual({ focused: true, draft: 'Ada L' });
    editor.blur();
    expect(form.commitDraftText).toHaveBeenCalledWith('name');
    // The typed text stays: a blur never shows the old value for a moment.
    expect(editor.getState()).toEqual({ focused: false, draft: 'Ada L' });
    editor.setValue('Ada L');
    expect(editor.getState().draft).toBe('Ada L');
  });

  it('keeps the typed text until the field shows it, then follows the field', async () => {
    let answer!: (result: { status: string }) => void;
    const { editor } = harness(() => new Promise((resolve) => (answer = resolve)));
    editor.focus();
    editor.input('ada');
    editor.blur();
    // A render with the field's old value, before the view shows the commit.
    editor.setValue('Ada');
    expect(editor.getState().draft).toBe('ada');
    editor.setValue('ada');
    // The form's scripts changed it: the field's value shows from now on.
    editor.setValue('ADA');
    expect(editor.getState().draft).toBe('ADA');
    answer({ status: 'applied' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editor.getState().draft).toBe('ADA');
  });

  it('keeps a value the form’s validation refuses typed, as Acrobat does', async () => {
    const { editor } = harness(async () => ({ status: 'rejected' }));
    editor.focus();
    editor.input('abc');
    editor.blur();
    editor.setValue('Ada');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editor.getState().draft).toBe('abc');
  });

  it('discards an unchanged edit, and one cancelled with Escape', () => {
    const { form, editor } = harness();
    editor.focus();
    editor.blur();
    expect(form.discardDraftText).toHaveBeenCalledTimes(1);
    editor.focus();
    editor.input('typo');
    expect(editor.keyDown('Escape', false)).toBe(true);
    editor.blur();
    expect(form.discardDraftText).toHaveBeenCalledTimes(2);
    expect(form.commitDraftText).not.toHaveBeenCalled();
    expect(editor.getState().draft).toBe('Ada');
  });

  it('commits a typed edit on blur also when the form already shows its text', () => {
    const { form, editor } = harness();
    editor.focus();
    editor.input('ada');
    // A download or a signing is writing what the box holds: the form shows the text from
    // the write's first step, and the layer hands the box what the form shows.
    editor.setValue('ada');
    expect(editor.getState()).toEqual({ focused: true, draft: 'ada' });
    editor.blur();
    // Equal strings are no sign that nothing was edited: the form may still refuse the text.
    expect(form.discardDraftText).not.toHaveBeenCalled();
    expect(form.commitDraftText).toHaveBeenCalledTimes(1);
    expect(editor.getState()).toEqual({ focused: false, draft: 'ada' });
  });

  it('keeps the typed text of such an edit when the form refuses it, and commits it once', async () => {
    const { form, editor } = harness(async () => ({ status: 'rejected' }));
    editor.focus();
    editor.input('abc');
    editor.setValue('abc'); // the write on its way, shown
    editor.blur();
    editor.setValue('Ada'); // the form took the text back
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(form.commitDraftText).toHaveBeenCalledTimes(1);
    expect(form.discardDraftText).not.toHaveBeenCalled();
  });

  it('asks the form about a box someone typed in, also when the text is the field’s value again', async () => {
    const { form, editor } = harness();
    editor.focus();
    editor.input('Ada L');
    editor.input('Ada');
    editor.blur();
    expect(form.commitDraftText).toHaveBeenCalledTimes(1);
    expect(form.discardDraftText).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The next visit, with nothing typed, gives nothing up that was not already settled.
    editor.setValue('Ada');
    editor.focus();
    editor.blur();
    expect(form.commitDraftText).toHaveBeenCalledTimes(1);
    expect(form.discardDraftText).toHaveBeenCalledTimes(1);
  });

  it('asks the form again when a box nobody typed in is left still showing refused text', async () => {
    const { form, editor } = harness(async () => ({ status: 'rejected' }));
    editor.focus();
    editor.input('abc');
    editor.blur();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editor.getState().draft).toBe('abc');
    editor.focus();
    editor.blur();
    expect(form.commitDraftText).toHaveBeenCalledTimes(2);
    expect(form.discardDraftText).not.toHaveBeenCalled();
  });

  it('blurs on Enter in a one-line field only', () => {
    const { editor } = harness();
    expect(editor.keyDown('Enter', false)).toBe(true);
    expect(editor.keyDown('Enter', true)).toBe(false);
    expect(editor.keyDown('a', false)).toBe(false);
  });

  it('never takes the field’s value mid-edit, and notifies only on a change', () => {
    const { editor } = harness();
    const listener = vi.fn();
    editor.subscribe(listener);
    editor.focus();
    editor.input('Ada L');
    editor.setValue('Grace');
    expect(editor.getState().draft).toBe('Ada L');
    const state = editor.getState();
    editor.focus();
    expect(editor.getState()).toBe(state);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('follows the field while the cursor is in the box and nobody typed', () => {
    const { form, editor } = harness();
    editor.focus();
    // A calculation that was still running when Tab came in, a focus script, an undo.
    editor.setValue('Grace');
    expect(editor.getState()).toEqual({ focused: true, draft: 'Grace' });
    editor.setValue('');
    expect(editor.getState()).toEqual({ focused: true, draft: '' });
    // From the first character on, what is typed stays; Escape shows the field's value by then.
    editor.input('G');
    editor.setValue('Ada');
    expect(editor.getState().draft).toBe('G');
    editor.keyDown('Escape', false);
    editor.blur();
    expect(editor.getState()).toEqual({ focused: false, draft: 'Ada' });
    expect(form.commitDraftText).not.toHaveBeenCalled();
    // The next visit starts without an edit again.
    editor.focus();
    editor.setValue('Grace');
    expect(editor.getState().draft).toBe('Grace');
  });

  describe('the text the cursor is in, when a new value comes', () => {
    /** A text box as a browser has it: setting another value puts the caret at its end. */
    function textBox(value: string, start: number, end: number) {
      let held = value;
      const element = {
        selectionStart: start,
        selectionEnd: end,
        get value() {
          return held;
        },
        set value(next: string) {
          if (next === held) return;
          held = next;
          element.selectionStart = element.selectionEnd = next.length;
        },
        select() {
          element.selectionStart = 0;
          element.selectionEnd = held.length;
        },
      };
      return element;
    }
    const selection = (box: ReturnType<typeof textBox>) => [box.selectionStart, box.selectionEnd];

    it('stays all selected, so typing replaces the new value too', () => {
      const { editor } = harness();
      const box = textBox('Ada', 0, 3);
      editor.focus({ currentTarget: box });
      editor.setValue('Grace');
      expect(box.value).toBe('Grace');
      expect(selection(box)).toEqual([0, 5]);
    });

    it('is all selected in a box that was empty', () => {
      const form = { draftText: vi.fn(), commitDraftText: vi.fn(), discardDraftText: vi.fn() };
      const editor = createTextFieldEditor(form, 'name', '');
      const box = textBox('', 0, 0);
      editor.focus({ currentTarget: box });
      editor.setValue('36');
      expect(selection(box)).toEqual([0, 2]);
    });

    it('leaves the caret where the browser puts it when only a part, or nothing, was selected', () => {
      const { editor } = harness();
      const box = textBox('Ada', 1, 1);
      editor.focus({ currentTarget: box });
      editor.setValue('Grace');
      expect(box.value).toBe('Grace');
      expect(selection(box)).toEqual([5, 5]);
    });

    it('is left alone once someone typed, and once the cursor left', () => {
      const { editor } = harness();
      const box = textBox('Ada', 0, 3);
      editor.focus({ currentTarget: box });
      box.value = 'G';
      editor.input('G');
      editor.setValue('Grace');
      expect(box.value).toBe('G');
      editor.keyDown('Escape', false);
      editor.blur();
      // At rest the framework draws the value.
      editor.setValue('Alan');
      expect(box.value).toBe('G');
      expect(editor.getState().draft).toBe('Alan');
    });
  });

  it('shows what the field ends up with to who came back while the commit was on its way', async () => {
    let answer!: (result: { status: string }) => void;
    const { editor } = harness(() => new Promise((resolve) => (answer = resolve)));
    editor.focus();
    editor.input('ada');
    editor.blur();
    editor.focus();
    // The field never shows the typed text: its script made it another one.
    editor.setValue('ADA');
    expect(editor.getState().draft).toBe('ada');
    answer({ status: 'applied' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editor.getState()).toEqual({ focused: true, draft: 'ADA' });
  });

  it('keeps refused text for who comes back to correct it, until the edit ends', async () => {
    const { form, editor } = harness(async () => ({ status: 'rejected' }));
    editor.focus();
    editor.input('abc');
    editor.blur();
    await new Promise((resolve) => setTimeout(resolve, 0));
    editor.focus();
    editor.setValue('Ada');
    editor.setValue('Grace');
    expect(editor.getState().draft).toBe('abc');
    // Escape gives it up: the field's value shows, and is followed again.
    editor.keyDown('Escape', false);
    editor.blur();
    expect(form.discardDraftText).toHaveBeenCalledTimes(1);
    expect(editor.getState().draft).toBe('Grace');
    editor.focus();
    editor.setValue('Alan');
    expect(editor.getState().draft).toBe('Alan');
  });

  describe('the cursor back in the box before the form has answered', () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    /** Someone typed "xx" and left the box; the form's answer is still to come. */
    function left() {
      let answer!: (result: { status: string }) => void;
      const { form, editor } = harness(() => new Promise((resolve) => (answer = resolve)));
      editor.focus();
      editor.input('xx');
      editor.blur();
      const answers = async (status: string) => {
        answer({ status });
        await settle();
      };
      return { form, editor, answers };
    }
    type Left = ReturnType<typeof left>;

    // The form shows the text from the first step of its write and takes it back when it refuses
    // it; a framework hands the box both when it renders, so in any order with the answer.
    const orders: Record<string, (box: Left) => Promise<void>> = {
      'the text shown and taken back, then the answer': async ({ editor, answers }) => {
        editor.focus();
        editor.setValue('xx');
        editor.setValue('Ada');
        await answers('rejected');
      },
      'the text shown, the answer, then taken back': async ({ editor, answers }) => {
        editor.focus();
        editor.setValue('xx');
        await answers('rejected');
        editor.setValue('Ada');
      },
      'the text shown before the cursor is back, then the answer last': async (box) => {
        box.editor.setValue('xx');
        box.editor.focus();
        box.editor.setValue('Ada');
        await box.answers('rejected');
      },
      'the text shown before the cursor is back, then taken back last': async (box) => {
        box.editor.setValue('xx');
        box.editor.focus();
        await box.answers('rejected');
        box.editor.setValue('Ada');
      },
      'the answer, with the text never shown': async ({ editor, answers }) => {
        editor.focus();
        await answers('rejected');
        editor.setValue('Ada');
      },
    };
    for (const [order, happens] of Object.entries(orders)) {
      it(`keeps refused text: ${order}`, async () => {
        const box = left();
        await happens(box);
        expect(box.editor.getState()).toEqual({ focused: true, draft: 'xx' });
        // Left again, it is asked about again.
        box.editor.blur();
        expect(box.form.commitDraftText).toHaveBeenCalledTimes(2);
        expect(box.form.discardDraftText).not.toHaveBeenCalled();
      });
    }

    it('follows the field again once the form took the text', async () => {
      const { editor, answers } = left();
      editor.focus();
      editor.setValue('xx');
      await answers('applied');
      expect(editor.getState()).toEqual({ focused: true, draft: 'xx' });
      editor.setValue('Grace');
      expect(editor.getState().draft).toBe('Grace');
    });

    it('leaves what is typed meanwhile alone, whatever the answer', async () => {
      const { editor, answers } = left();
      editor.focus();
      editor.input('Al');
      await answers('applied');
      editor.setValue('xx');
      expect(editor.getState()).toEqual({ focused: true, draft: 'Al' });
    });
  });

  it('commits text that comes without the cursor at once, then follows the field', async () => {
    const { form, editor } = harness();
    // A browser fills in a person's details: no focus came before it, and no blur follows.
    editor.input('Ada Lovelace');
    expect(form.draftText).toHaveBeenCalledWith('name', 'Ada Lovelace');
    expect(form.commitDraftText).toHaveBeenCalledTimes(1);
    editor.setValue('Ada Lovelace');
    await new Promise((resolve) => setTimeout(resolve, 0));
    editor.setValue('Grace');
    expect(editor.getState()).toEqual({ focused: false, draft: 'Grace' });
    // A visit with nothing typed writes nothing.
    editor.focus();
    editor.blur();
    expect(form.commitDraftText).toHaveBeenCalledTimes(1);
  });

  it('puts the value back when the engine refuses the commit', async () => {
    const { editor } = harness(async () => {
      throw new Error('refused');
    });
    editor.focus();
    editor.input('Bad');
    editor.blur();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editor.getState().draft).toBe('Ada');
  });
});

describe('createOptimisticSelection', () => {
  it('shows a choice at once, and rolls back when its write fails', async () => {
    const selection = createOptimisticSelection(['December']);
    let fail!: () => void;
    selection.choose(
      ['October'],
      () => new Promise((_resolve, reject) => (fail = () => reject(new Error('no')))),
    );
    expect(selection.get()).toEqual(['October']);
    fail();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(selection.get()).toEqual(['December']);
  });

  it('keeps the choice while the engine still has the old one, and adopts a new one', () => {
    const selection = createOptimisticSelection(['December']);
    const listener = vi.fn();
    selection.subscribe(listener);
    selection.choose(['November'], () => undefined);
    selection.setConfirmed(['December']);
    expect(selection.get()).toEqual(['November']);
    selection.setConfirmed(['November']);
    expect(selection.get()).toEqual(['November']);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('rolls back a write that throws', () => {
    const selection = createOptimisticSelection(['a']);
    selection.choose(['b'], () => {
      throw new Error('no');
    });
    expect(selection.get()).toEqual(['a']);
  });
});

describe('showSelectedOptions', () => {
  it('selects exactly the options whose value is shown', () => {
    const options = ['a', 'b', 'c'].map((value) => ({ value, selected: value === 'a' }));
    showSelectedOptions({ options }, ['b', 'c']);
    expect(options.map((option) => option.selected)).toEqual([false, true, true]);
    showSelectedOptions({ options }, []);
    expect(options.every((option) => !option.selected)).toBe(true);
  });
});
