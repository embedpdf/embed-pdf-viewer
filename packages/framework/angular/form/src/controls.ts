/**
 * The controls `<epdf-form-layer>` puts over a page's fields, one per widget. Each is a
 * component whose host element is the widget's box (`widget-box.ts`), with a real HTML control
 * inside. The field's own picture (the engine's drawing of its value, borders and fonts) is
 * drawn below, by the form layer's `<epdf-field-pictures>`; the controls add what people work
 * with on top of it:
 *
 *   text       the picture at rest; focus shows an editor in the field's own font (the plugin
 *              keeps what's typed, so a download writes it); blur or Enter commits, Escape
 *              puts the value back
 *   toggle     the picture is the control; a click writes the toggled value
 *   combo      an invisible native <select> over the picture: the browser owns the dropdown,
 *              the engine the pixels at rest
 *   list       a visible native <select> (`list-box.ts`): one surface owns the rows, the
 *              keyboard and the scrolling
 *   button     a native click target over the picture, which runs the widget's action
 *   signature  with the signature plugin, "sign here" on an empty field, and the signature's
 *              details on a signed one
 *
 * An empty text box, dropdown or signature field with a purpose shows the purpose's name
 * (`item.placeholder`), as the layer's paint over the picture.
 *
 * Whichever control holds the cursor shows the form's focus ring, however the cursor got there
 * (Tab, `focus()`, `focusNext()`, a press): each control hears its element's focus and blur and
 * draws the ring while it has the focus, and the browser's own outline never shows.
 *
 * The text-editing, toggle and list policies, the field looks, the controls' styles and the
 * colors are `@embedpdf/web`'s, the same for every framework.
 */
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  CapabilityBinding,
  injectFontMounts,
  injectKernelHost,
  injectPage,
} from '@embedpdf/angular/runtime';
import { FontsToken } from '@embedpdf/plugin-fonts/contract';
import type { FormWidgetItem } from '@embedpdf/plugin-form';
import { FormToken as FormHostToken } from '@embedpdf/plugin-form/contract/host';
import { SignatureToken } from '@embedpdf/plugin-signature/contract';
import {
  autocompleteOf,
  createTextFieldEditor,
  fieldPlaceholderStyleOf,
  FORM_BUTTON_FILL,
  FORM_CONTROL_FILL,
  formFocusRingStyleOf,
  listBoxControlStyleOf,
  pressToggle,
  rectInPixels,
  textFieldEditorStyleOf,
  toggleSaysRequired,
  type TextFieldEditorState,
} from '@embedpdf/web';
import { FormListBox } from './list-box';
import { FormWidgetBox, type WidgetOf } from './widget-box';

/**
 * The focus ring of a field whose control is see-through or is the box itself: painted above
 * the field's picture, because an outline on the box would sit under an opaque child, and a
 * checkbox or a dropdown would look unfocused while it has the focus. Every control but the
 * text box draws it while its element has the focus; the text box's editor draws the same line.
 */
@Component({
  selector: 'span[epdfFormFocusRing]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'aria-hidden': 'true',
    'data-embedpdf-form-focus-ring': '',
    '[style]': 'ringStyle()',
  },
  template: '',
})
export class FormFocusRing {
  /** The ring's CSS color: the form's `focus.color` setting, through its CSS variable. */
  readonly color = input.required<string>();

  protected readonly ringStyle = computed(() => formFocusRingStyleOf(this.color()));
}

/**
 * What an empty field shows for its purpose: the layer's paint over the field's picture, never
 * the field's value. Mounted only for a box that has a placeholder, so a form without purposes
 * draws what it drew before. Its color is the form's `fields.placeholder`.
 */
@Component({
  selector: 'span[epdfFormPlaceholder]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'aria-hidden': 'true',
    'data-epdf-placeholder': '',
    '[style]': 'placeholderStyle()',
  },
  template: '{{ item().placeholder }}',
})
export class FormFieldPlaceholder {
  /** The widget whose field is empty: its box, its look and the words. */
  readonly item = input.required<FormWidgetItem>();

  private readonly page = injectPage('<epdf-form-layer>');
  /** The form's `fields.placeholder` setting, for the page's own document. */
  private readonly color = new CapabilityBinding(
    injectKernelHost('<epdf-form-layer>'),
    () => FormHostToken,
    () => this.page.documentId,
  ).select((form): string | undefined => form.getSettings().fields.placeholder, undefined);

  protected readonly placeholderStyle = computed(() => {
    const item = this.item();
    return fieldPlaceholderStyleOf(
      item,
      rectInPixels(item.box, this.page.transform()),
      this.color(),
    );
  });
}

/** A text box: the picture at rest, an editor in the field's own font while focused. */
@Component({
  selector: 'div[epdfFormText]',
  imports: [FormFieldPlaceholder],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // A click runs the widget's action too, as in Acrobat: the editor's focus click bubbles
  // here, and a read-only field's lands here directly. A field's hint is the box's tooltip.
  host: { '(click)': 'activate()', '[attr.title]': 'item().hint' },
  template: `
    @if (item().multiline) {
      <textarea
        #field
        [value]="state().draft"
        [attr.maxlength]="item().maxLength"
        [attr.aria-label]="item().label"
        [attr.autocomplete]="autocomplete()"
        [attr.aria-placeholder]="item().placeholder"
        [attr.aria-description]="item().hint"
        [attr.aria-required]="item().required ? 'true' : null"
        [disabled]="item().disabled"
        [style]="editorStyle()"
        (focus)="editor()?.focus($event)"
        (input)="editor()?.input(field.value)"
        (blur)="editor()?.blur()"
        (keydown)="keyDown($event, field)"
      ></textarea>
    } @else {
      <input
        #field
        [type]="item().password ? 'password' : 'text'"
        [value]="state().draft"
        [attr.maxlength]="item().maxLength"
        [attr.aria-label]="item().label"
        [attr.autocomplete]="autocomplete()"
        [attr.aria-placeholder]="item().placeholder"
        [attr.aria-description]="item().hint"
        [attr.aria-required]="item().required ? 'true' : null"
        [disabled]="item().disabled"
        [style]="editorStyle()"
        (focus)="editor()?.focus($event)"
        (input)="editor()?.input(field.value)"
        (blur)="editor()?.blur()"
        (keydown)="keyDown($event, field)"
      />
    }
    <!-- Above the editor, which is opaque while focused; gone with the first character typed. -->
    @if (item().placeholder !== null && state().draft === '') {
      <span epdfFormPlaceholder [item]="item()"></span>
    }
  `,
})
export class FormTextControl extends FormWidgetBox<WidgetOf<'text'>> {
  /**
   * The editing policy of this field. The editor is always there, see-through at rest and
   * shown while focused: the DOM is the focus manager, so Tab reaches every field. A control is
   * one widget for its whole life (the layer tracks widgets by field and widget), so one
   * editor per form.
   */
  protected readonly editor = computed(() => {
    const form = this.form();
    return form
      ? untracked(() => createTextFieldEditor(form, this.item().fieldRef, this.item().value))
      : null;
  });

  protected readonly state = signal<TextFieldEditorState>({ focused: false, draft: '' });

  /**
   * What the field is for, as the web names it, so the browser may offer the person's saved
   * value; left out for any other purpose. A screen reader hears what an empty box asks for
   * in `aria-placeholder`.
   */
  protected readonly autocomplete = computed(() => autocompleteOf(this.item().purpose));

  /** The fonts plugin's epoch: the field's fonts were found, so it's laid out again. */
  private readonly paintFonts = new CapabilityBinding(
    injectKernelHost('<epdf-form-layer>'),
    () => FontsToken,
    () => this.page.documentId,
  ).select((fonts) => fonts.getPaintFontsEpoch(), 0, Object.is);

  /** The text being typed, where the engine will draw it, in its fonts. */
  private readonly layout = computed(() => {
    this.paintFonts();
    const form = this.form();
    const widget = this.item().annotationRef;
    return form && widget ? form.getTextEditorLayout(widget, this.state().draft) : null;
  });

  protected readonly editorStyle = computed(() =>
    textFieldEditorStyleOf(
      this.item(),
      this.frame(),
      this.colors(),
      this.state().focused,
      this.layout(),
    ),
  );

  constructor() {
    super();
    injectFontMounts(() => this.layout()?.programs ?? []);
    effect((onCleanup) => {
      const editor = this.editor();
      if (!editor) return;
      untracked(() => this.state.set(editor.getState()));
      onCleanup(editor.subscribe(() => this.state.set(editor.getState())));
    });
    // Take the field's value whenever it changes under us; the editor never takes it mid-edit.
    effect(() => {
      const editor = this.editor();
      const value = this.item().value;
      if (editor) untracked(() => editor.setValue(value));
    });
  }

  protected keyDown(event: KeyboardEvent, field: HTMLInputElement | HTMLTextAreaElement): void {
    if (this.editor()?.keyDown(event.key, this.item().multiline)) field.blur();
  }
}

/**
 * A checkbox or a radio button: the picture is the control, a click writes the toggled value. A
 * radio button's label names its option, and it says where it comes in its group: its buttons
 * are placed apart, so no group element can.
 */
@Component({
  selector: 'div[epdfFormToggle]',
  imports: [FormFocusRing],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.role]': "item().kind === 'checkbox' ? 'checkbox' : 'radio'",
    '[attr.aria-checked]': 'item().checked',
    '[attr.aria-label]': 'item().label',
    '[attr.aria-posinset]': 'inGroup()?.position',
    '[attr.aria-setsize]': 'inGroup()?.size',
    '[attr.aria-required]': "saysRequired() ? 'true' : null",
    '[attr.tabindex]': 'item().disabled ? -1 : 0',
    '[style.cursor]': "item().disabled ? 'default' : 'pointer'",
    '[style.outline]': "'none'",
    '(click)': 'press()',
    '(keydown)': 'keyDown($event)',
    '(focus)': 'focused.set(true)',
    '(blur)': 'focused.set(false)',
  },
  template: `
    @if (focused()) {
      <span epdfFormFocusRing [color]="colors().focus"></span>
    }
  `,
})
export class FormToggleControl extends FormWidgetBox<WidgetOf<'toggle'>> {
  protected readonly focused = signal(false);
  protected readonly inGroup = computed(() => {
    const item = this.item();
    return item.kind === 'radio' ? item.inGroup : null;
  });
  protected readonly saysRequired = computed(() => toggleSaysRequired(this.item()));

  /** The value first, then the widget's action (Acrobat's order), so its script reads the new state. */
  protected press(): void {
    const form = this.form();
    if (form) pressToggle(form, this.item(), () => this.activate());
  }

  protected keyDown(event: KeyboardEvent): void {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    this.press();
  }
}

/** A dropdown: an invisible native select over the field's picture. */
@Component({
  selector: 'div[epdfFormCombo]',
  imports: [FormFocusRing, FormFieldPlaceholder],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(click)': 'activate()', '[attr.title]': 'item().hint' },
  template: `
    <select
      #select
      [attr.aria-label]="item().label"
      [attr.aria-description]="item().hint"
      [attr.aria-required]="item().required ? 'true' : null"
      [disabled]="item().disabled"
      [style]="selectStyle()"
      (focus)="focused.set(true)"
      (blur)="focused.set(false)"
      (change)="choose(select.value)"
    >
      @if (item().selected.length === 0) {
        <option value=""></option>
      }
      @for (option of item().options; track $index) {
        <option [value]="option.value">{{ option.label }}</option>
      }
    </select>
    @if (item().placeholder !== null) {
      <span epdfFormPlaceholder [item]="item()"></span>
    }
    @if (focused()) {
      <span epdfFormFocusRing [color]="colors().focus"></span>
    }
  `,
})
export class FormComboControl extends FormWidgetBox<WidgetOf<'choice'>> {
  protected readonly focused = signal(false);
  private readonly select = viewChild.required<ElementRef<HTMLSelectElement>>('select');
  /** The field's choice, and its options, by value: what the select is set to show. */
  private readonly choice = computed(() => this.item().selected[0] ?? '');
  private readonly optionValues = computed(() =>
    this.item()
      .options.map((option) => option.value)
      .join('\0'),
  );

  protected readonly selectStyle = computed(() => {
    const { disabled } = this.item();
    return {
      ...FORM_CONTROL_FILL,
      opacity: '0',
      cursor: disabled ? 'default' : 'pointer',
      'pointer-events': disabled ? 'none' : null,
    };
  });

  constructor() {
    super();
    // The select shows the field's choice whenever that changes, and is the user's otherwise:
    // a write on its way (which disables the field for a moment) leaves their choice alone.
    afterRenderEffect({
      write: () => {
        const choice = this.choice();
        this.optionValues();
        this.select().nativeElement.value = choice;
      },
    });
  }

  protected choose(value: string): void {
    void this.form()?.setValue(this.item().fieldRef, { value: value || null });
  }
}

/**
 * A list: a visible native select in the field's own look, the settings where it has none, in
 * the widget's font as the engine picks it.
 */
@Component({
  selector: 'div[epdfFormList]',
  imports: [FormFocusRing, FormListBox],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(click)': 'activate()' },
  template: `
    <select
      epdfFormListBox
      [label]="item().label"
      [required]="item().required"
      [disabled]="item().disabled"
      [multi]="item().multi"
      [options]="item().options"
      [selected]="item().selected"
      [write]="write"
      [style]="listStyle()"
      (focus)="focused.set(true)"
      (blur)="focused.set(false)"
    ></select>
    @if (focused()) {
      <span epdfFormFocusRing [color]="colors().focus"></span>
    }
  `,
})
export class FormListControl extends FormWidgetBox<WidgetOf<'choice'>> {
  protected override readonly drawsEdge = false;
  protected readonly focused = signal(false);

  /** The fonts plugin's epoch: the widget's font is read again once its fonts are read or loaded. */
  private readonly fontsEpoch = new CapabilityBinding(
    injectKernelHost('<epdf-form-layer>'),
    () => FontsToken,
    () => this.page.documentId,
  ).select((fonts) => fonts.getPaintFontsEpoch(), 0, Object.is);

  /** The rows' font, as the engine picks it. */
  private readonly font = computed(() => {
    this.fontsEpoch();
    const form = this.form();
    const widget = this.item().annotationRef;
    return form && widget ? form.getWidgetFontCss(widget) : null;
  });

  protected readonly listStyle = computed(() =>
    listBoxControlStyleOf(this.item(), this.frame(), this.colors(), this.font()),
  );

  constructor() {
    super();
    injectFontMounts(() => this.font()?.programs ?? []);
  }

  /** The list's write: the selection it shows at once, and the engine's once this resolves. */
  protected readonly write = (values: string[]) =>
    this.form()?.setValue(this.item().fieldRef, { selectedValues: values });
}

/** A push button: a native click target over its picture that runs its action. */
@Component({
  selector: 'div[epdfFormButton]',
  imports: [FormFocusRing],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[style.cursor]': "item().disabled ? 'default' : 'pointer'" },
  template: `
    <button
      type="button"
      [attr.aria-label]="item().label"
      [disabled]="item().disabled"
      [style]="buttonStyle()"
      (click)="activate()"
      (focus)="focused.set(true)"
      (blur)="focused.set(false)"
    ></button>
    <!-- A button that turns disabled keeps no cursor, and may tell no blur. -->
    @if (focused() && !item().disabled) {
      <span epdfFormFocusRing [color]="colors().focus"></span>
    }
  `,
})
export class FormButtonControl extends FormWidgetBox<WidgetOf<'button'>> {
  protected override readonly drawsEdge = false;
  protected readonly focused = signal(false);

  protected readonly buttonStyle = computed(() => ({
    ...FORM_BUTTON_FILL,
    // The box is the event surface; a disabled button must not swallow the pointer.
    'pointer-events': this.item().disabled ? 'none' : 'auto',
  }));
}

/**
 * A signature field: with the signature plugin, an empty field is "sign here" (it becomes the
 * target the next mark goes to), and a signed one asks your UI to show its details. Without
 * the plugin, the field is only its picture.
 */
@Component({
  selector: 'div[epdfFormSignature]',
  imports: [FormFocusRing, FormFieldPlaceholder],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[style.cursor]': "actionable() ? 'pointer' : 'default'" },
  template: `
    @if (actionable()) {
      <button
        type="button"
        [attr.aria-label]="item().label"
        [attr.data-signed]="signed() ? '' : null"
        [style]="buttonStyle"
        (click)="open()"
        (focus)="focused.set(true)"
        (blur)="focused.set(false)"
      ></button>
    }
    @if (item().placeholder !== null) {
      <span epdfFormPlaceholder [item]="item()"></span>
    }
    @if (focused() && actionable()) {
      <span epdfFormFocusRing [color]="colors().focus"></span>
    }
  `,
})
export class FormSignatureControl extends FormWidgetBox<WidgetOf<'signature'>> {
  private readonly signature = new CapabilityBinding(
    injectKernelHost('<epdf-form-layer>'),
    () => SignatureToken,
    () => this.page.documentId,
  );

  private readonly signedByPlugin = this.signature.select(
    (signature) => signature.getSignature(this.item().fieldRef)?.signed ?? null,
    null,
  );
  /**
   * Whether the field is signed: the signature plugin knows best (it reads again after every
   * new version), the field's own value is the fallback.
   */
  protected readonly signed = computed(() => this.signedByPlugin() ?? this.item().signed);

  protected readonly actionable = computed(
    () => this.signature.capability() !== null && (this.signed() || !this.item().disabled),
  );
  // Without the signature plugin the box has nothing to focus: the cursor passes over it.
  protected override readonly focusable = this.actionable;
  protected readonly focused = signal(false);

  protected readonly buttonStyle = FORM_BUTTON_FILL;

  constructor() {
    super();
    // A button that goes away while it holds the cursor tells no blur: its focus ends with it.
    effect(() => {
      if (!this.actionable()) this.focused.set(false);
    });
  }

  protected open(): void {
    const signature = this.signature.capability();
    if (!signature) return;
    const field = this.item().fieldRef;
    if (this.signed()) signature.requestInspection(field);
    else signature.setTarget(field);
  }
}

/**
 * An image field: with the signature plugin, a press makes the field the target, where the next
 * mark the person picks goes in as its picture, empty or filled, as a signature field's press
 * does. It runs no script. Without the plugin, the field is only its picture.
 */
@Component({
  selector: 'div[epdfFormImage]',
  imports: [FormFocusRing, FormFieldPlaceholder],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[style.cursor]': "actionable() ? 'pointer' : 'default'" },
  template: `
    @if (actionable()) {
      <button
        type="button"
        [attr.aria-label]="item().label"
        [attr.data-has-image]="item().hasImage ? '' : null"
        [style]="buttonStyle"
        (click)="open()"
        (focus)="focused.set(true)"
        (blur)="focused.set(false)"
      ></button>
    }
    @if (item().placeholder !== null) {
      <span epdfFormPlaceholder [item]="item()"></span>
    }
    @if (focused() && actionable()) {
      <span epdfFormFocusRing [color]="colors().focus"></span>
    }
  `,
})
export class FormImageControl extends FormWidgetBox<WidgetOf<'image'>> {
  private readonly signature = new CapabilityBinding(
    injectKernelHost('<epdf-form-layer>'),
    () => SignatureToken,
    () => this.page.documentId,
  );

  protected readonly actionable = computed(
    () => this.signature.capability() !== null && !this.item().disabled,
  );
  // Without the signature plugin the box has nothing to focus: the cursor passes over it.
  protected override readonly focusable = this.actionable;
  protected readonly focused = signal(false);

  protected readonly buttonStyle = FORM_BUTTON_FILL;

  constructor() {
    super();
    // A button that goes away while it holds the cursor tells no blur: its focus ends with it.
    effect(() => {
      if (!this.actionable()) this.focused.set(false);
    });
  }

  protected open(): void {
    this.signature.capability()?.setTarget(this.item().fieldRef);
  }
}
