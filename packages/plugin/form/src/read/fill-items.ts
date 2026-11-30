/**
 * The widget projection: what a framework draws for one page's fields. Pure
 * data in page space (top-left origin, y-down PDF points), the same space
 * annotation render items use, so layers position with the page transform
 * and never re-derive scale.
 *
 * Where a widget is and how it looks come from the form's widget rows (`/Rect`
 * and `/MK`), identity, value and behavior from its field. A widget's place is
 * its frame, its quarter turn and the rect it stands in (`WidgetPlace`): a
 * layer puts its control in the frame and turns it about its middle, so the
 * control reads the way the field does.
 *
 * A widget's `label` is its accessible name. A radio button's names its option too, the way
 * screen readers read a PDF radio button: the group's tooltip, then the button's own choice
 * (`Plan: monthly`). Its buttons are placed apart on the page, so no group element can hold them:
 * each says where it comes in the group itself (`inGroup`). A field of a group the app gave a
 * label (`setGroups()`) says whose it is last: `Signature, Dana Smith`; a field anyone fills in
 * says so the same way: `Return by, Anyone`.
 *
 * A field is `yours` while the user fills it in: the session may, the box takes input (it isn't
 * read-only, and the `fillable` setting lets people), and the field still takes a value. A
 * field a signature locked isn't yours, whoever signed: the session may no longer fill it in
 * (`canFill`), with or without the read-only flag a signing here also sets. The viewer paints
 * only such a box: its tint (`accent`: its group's color, else `fields.anyoneTintColor` for a
 * field anyone fills in, else `fields.tintColor`), an edge where it has no border of its own,
 * and its placeholder. Every other box looks as the PDF has it. None of it is ever written into
 * the PDF.
 *
 * A widget's `purpose` and `format` are its field's, as the engine reads them: what the value
 * means, and what shape it has. Its `placeholder` is what an empty field shows, by one rule
 * (`placeholderOf`): the field's own placeholder, the text its author wrote, as written; else
 * its purpose's label, in the viewer's language; else nothing. The layer paints it, and the
 * painting is never written into the PDF. A signature field with a mark drawn in it shows none:
 * the mark is what it holds, and the field is filled in with it, signed or not (`isEmpty`). Nor
 * does a box an armed stamp's preview sits in (the signature plugin's mark over a field it goes
 * into): the preview shows what a click puts there. The day of signing tells the person whose
 * date it is that it is filled in when they sign (`hint`).
 */
import type { RecordAccent } from '@embedpdf/core-annotation';
import {
  takesFormat,
  type AnnotationRef,
  type FieldAssignment,
  type FormField,
  type FormFieldFormat,
  type FormFieldOption,
  type FormFieldRef,
} from '@embedpdf/engine-core/runtime';

import { isEmpty } from './fields';
import type { GroupLook } from '../services/groups';
import {
  fieldKeyOf,
  holdsMark,
  isImageField,
  type FieldIndex,
  type FieldKey,
  type FormWidgetLook,
  type PageWidget,
  type PageWidgets,
  type WidgetPlace,
} from '../model';

export type { Box, FormWidgetLook, WidgetPlace } from '../model';

/** Where a radio button comes among its group's buttons: `position` from 1, of `size`. */
export interface GroupPosition {
  readonly position: number;
  readonly size: number;
}

interface FormWidgetItemBase extends WidgetPlace {
  key: FieldKey;
  /** The field this widget belongs to: what the write verbs take. */
  fieldRef: FormFieldRef;
  /** The widget's annotation object number. */
  annotObjectNumber: number;
  /** The widget's annotation address (null until the engine has placed it). */
  annotationRef: AnnotationRef | null;
  /** The box's own address: what `getWidget()` takes, and what UI anchored to the box is given. */
  ref: AnnotationRef;
  /** The group the field is in, as `assignment` says: its id for a group's field, `null` for any other. */
  groupId: string | null;
  /**
   * Who fills the field in, as its field says (`field.assignment`): one group's signers
   * (`{ kind: 'group', groupId }`), anyone (`{ kind: 'anyone' }`), or no one in particular
   * (`{ kind: 'unassigned' }`). `groupId` alone reads the same for the last two.
   */
  assignment: FieldAssignment;
  /**
   * The session may fill the field in, or sign it for a signature field: its permissions, and
   * no signed signature locked the field (`lockedBy`). The `fillable` setting and the field's
   * read-only flag don't change it.
   */
  canFill: boolean;
  /**
   * The field is the user's to fill in: the session may fill it in (`canFill`), the box takes
   * input (the `fillable` setting lets people, so it isn't `disabled`), and the field still
   * takes a value (it isn't a push button, unless an image field, nor read-only, nor a signed
   * signature). A field a signature locked is none: `canFill` is `false` for it. The viewer
   * paints only such a box: its tint, its edge and its placeholder. Every other box looks as
   * the PDF has it.
   */
  yours: boolean;
  /**
   * The form asks for a value: the field's Required flag. The layer's control says so
   * (`aria-required`), and a box that is `yours`, `required` and `empty` has its edge in the
   * `fields.required` color once that setting gives one.
   */
  required: boolean;
  /**
   * The field holds nothing yet, by the rule `validate()` checks a required field with. A
   * signature field holds something once it is signed, or once a mark is drawn in one of its
   * boxes.
   */
  empty: boolean;
  /** What the field is for, the word the PDF holds (`'name'`, `'email'`, an app's own), or `null`. */
  purpose: string | null;
  /**
   * The shape of the field's value, as the engine reads it from the field's format script: a
   * date or a time with its pattern, `{ kind: 'other' }` for a format only its script knows, or
   * `null` for none. Always `null` for a widget whose field is no text field or dropdown.
   */
  format: FormFieldFormat | null;
  /**
   * What the box shows while its field is empty and `yours`, on a text field, a dropdown, a
   * signature field and an image field: the field's own placeholder (`field.placeholder`, the
   * text its author wrote, shown as written), else the label of the field's purpose, in the
   * viewer's language. `null` for a field that holds something (a signature field with a mark
   * drawn in it among them), a box an armed stamp's preview sits in (the annotation plugin's
   * `getImageGhost(page).into`), another kind of field, one that isn't `yours`, and one with
   * neither: no placeholder of its own, and no purpose or a purpose the plugin has no label for.
   */
  placeholder: string | null;
  /**
   * Where the placeholder sits across the box: where the value will. A text field and a
   * dropdown align it as they align their text (`look.textAlign`); a signature field and an
   * image field centre it, where the mark and the picture go.
   */
  placeholderAlign: 'left' | 'center' | 'right';
  /**
   * A sentence about the field for people, as its tooltip and for screen readers
   * (`aria-description`), in the viewer's language; `null` for none. The day of signing has one
   * for the person whose date it is: it is filled in when they sign.
   */
  hint: string | null;
  /**
   * The box's tint while it's `yours`: its group's color, else `fields.anyoneTintColor` for a
   * field anyone fills in (`anyone`), else `fields.tintColor` (`base`), a CSS color, and how
   * strongly it shows (the `fields.tint` setting). `null` for a box that isn't yours, when the
   * setting it falls to is `null`, and while the tint is `0`: the box shows as the PDF has it.
   * The same shape a lent field has on the annotation layer.
   */
  accent: RecordAccent | null;
  /** How the widget looks in the PDF. */
  look: FormWidgetLook;
  /**
   * A read-only field, no permission to fill, a field a signature locked, filling it turned off
   * (`fillable`), or a write on its way: draw it, don't take input.
   */
  disabled: boolean;
  /**
   * Accessible name: the field's tooltip (`/TU`) when it has one, else its full name. A radio
   * button adds the option it stands for, its export value: `Plan: monthly`. A field of a group
   * the app gives a label says whose it is last: `Plan: monthly, Dana Smith`; a field anyone
   * fills in says `Anyone`, in the viewer's language.
   */
  label: string;
}

/** One widget as a fill control draws it: where, how it looks, its control and its value. */
export type FormWidgetItem = FormWidgetItemBase &
  (
    | {
        control: 'text';
        value: string;
        multiline: boolean;
        password: boolean;
        maxLength: number | null;
        comb: boolean;
      }
    | {
        control: 'toggle';
        kind: 'checkbox';
        checked: boolean;
        /** The export value that checks this widget. */
        exportValue: string;
      }
    | {
        control: 'toggle';
        kind: 'radio';
        checked: boolean;
        /** The export value that checks this widget: the option it stands for. */
        exportValue: string;
        /**
         * Where the button comes among its group's buttons, in the order the arrow keys go round
         * (Tab's): for `aria-posinset` and `aria-setsize`. Null while that order isn't known.
         */
        inGroup: GroupPosition | null;
      }
    | {
        control: 'choice';
        kind: 'combo' | 'list';
        edit: boolean;
        multi: boolean;
        options: FormFieldOption[];
        selected: string[];
      }
    | { control: 'button' }
    /**
     * An image field's box: a box of a push button that takes an image (the field's
     * `takesImage`, the engine's reading of Acrobat's import-icon script on every box's press).
     * Every box of such a button is one, and no box of any other button: a button that only
     * shows a picture is `control: 'button'`. `hasImage`: the field holds an image, which the
     * box shows. With the signature plugin, a press makes the field the target; it runs no
     * script.
     */
    | { control: 'image'; hasImage: boolean }
    /**
     * A signature field's widget. `signed`: it carries a `/V` (a signature
     * dictionary), so the field is final and its appearance sealed, and the
     * control shows what the signature says rather than signing. Unsigned, it
     * is "sign here": signing belongs to the signature plugin.
     */
    | { control: 'signature'; signed: boolean }
  );

/** A radio button's accessible name: its group's, then the option it stands for. */
const radioLabel = (group: string, option: string): string =>
  option === '' ? group : `${group}: ${option}`;

/** A box's accessible name, then whose field it is, when the app says who the group is. */
const ownedLabel = (name: string, owner: string | null): string =>
  owner === null ? name : `${name}, ${owner}`;

/**
 * Whether a field's box has room for a few words, so it shows a placeholder while it is empty:
 * a text field, a dropdown, a signature field and an image field (`isImageField`). The engine
 * keeps a placeholder with every kind of field; these are the ones that show it.
 */
export const showsPlaceholder = (field: FormField): boolean =>
  field.kind === 'text' ||
  field.kind === 'combobox' ||
  field.kind === 'signature' ||
  isImageField(field);

/**
 * What a box shows while its field is empty, the one rule for filling, for design mode and for
 * a tool's ghost: the field's own placeholder, the text its author wrote, as written; else the
 * label of its purpose (`purposeLabel`, in the viewer's language); else nothing. `null` too for
 * a field that holds something (`isEmpty`, with `marked`: a mark is drawn in one of the field's
 * boxes, which fills a signature field in before it is signed), and a kind of field that shows
 * none ({@link showsPlaceholder}).
 */
export function placeholderOf(
  field: FormField,
  purposeLabel: string | null,
  marked: boolean,
): string | null {
  const text = field.placeholder ?? purposeLabel;
  if (text === null || !isEmpty(field, marked)) return null;
  return showsPlaceholder(field) ? text : null;
}

/**
 * Where a box's placeholder sits across it: where the value will. A field of typed text keeps
 * its own alignment (`textAlign`, the field's `/Q`); a signature field and an image field
 * (`isImageField`) centre it, as the mark and the picture are centred. The form layer and
 * design mode both read it; design mode passes no `textAlign`, so a lent field of typed text
 * follows its record's alignment as it is restyled.
 */
export function placeholderAlignOf<Align extends 'left' | 'center' | 'right' | undefined>(
  field: FormField,
  textAlign: Align,
): 'center' | Align {
  return field.kind === 'signature' || isImageField(field) ? 'center' : textAlign;
}

/**
 * Whether the field still takes a value: it holds one (a push button doesn't, but an image
 * field, `isImageField`, holds its image), it isn't read-only, nor a signed signature.
 */
export const takesValue = (field: FormField): boolean =>
  (field.kind !== 'pushbutton' || isImageField(field)) &&
  !field.readOnly &&
  !(field.kind === 'signature' && field.valueEntry.kind !== 'none');

/** What a box says beside its field and its place, each from the form's services. */
export interface WidgetDress {
  /**
   * A mark is drawn in one of the field's boxes (the form's `holdsMark`), which fills a
   * signature field in. Left out, the box's own mark counts: the same for a field with one box.
   */
  readonly marked?: boolean;
  /** Where a radio button comes among its group's buttons. */
  readonly inGroup?: GroupPosition | null;
  /** Who fills the field in, for people: its group's label, or Anyone's; `null` for none. */
  readonly owner?: string | null;
  /** The field's tint (`FormGroups.tintOf`), shown while the field is `yours`. */
  readonly tint?: RecordAccent | null;
  /** The label of the field's purpose, `null` for one with none or one nobody named. */
  readonly purposeLabel?: string | null;
  /** What the day of signing tells the person whose date it is, in the viewer's language. */
  readonly signingDateHint?: string | null;
  /**
   * An armed stamp's preview sits in this box, where a click puts the stamp: the box shows no
   * placeholder under it.
   */
  readonly previewed?: boolean;
}

const UNDRESSED: WidgetDress = Object.freeze({});

/**
 * Project one widget of a field into a fill control. `fillable`: people fill
 * the field in by hand (a signature field: sign it), which the box is
 * `disabled` and not `yours` without; `canFill`: the session's permission
 * and no lock on the field, which the `fillable` setting doesn't change; `dress`: what the box
 * shows beside its field ({@link WidgetDress}). Null for kinds with no fill
 * control.
 */
export function projectWidget(
  field: FormField,
  annotObjectNumber: number,
  widget: PageWidget,
  fillable: boolean,
  canFill: boolean,
  dress: WidgetDress = UNDRESSED,
): FormWidgetItem | null {
  const key = fieldKeyOf(field);
  const owner = dress.owner ?? null;
  const inGroup = dress.inGroup ?? null;
  const marked = dress.marked ?? widget.hasMark;
  // `fillable` holds `canFill`: the session may fill it in, and people do by hand.
  const yours = fillable && takesValue(field);
  const base: FormWidgetItemBase = {
    key,
    fieldRef: field.ref,
    annotObjectNumber,
    annotationRef:
      field.widgets.find((candidate) => candidate.objectNumber === annotObjectNumber)?.ref ?? null,
    ref: widget.ref,
    groupId: field.groupId,
    assignment: field.assignment,
    canFill,
    yours,
    required: field.required,
    empty: isEmpty(field, marked),
    purpose: field.purpose,
    format: takesFormat(field.kind) ? (field as { format: FormFieldFormat | null }).format : null,
    placeholder:
      yours && !dress.previewed ? placeholderOf(field, dress.purposeLabel ?? null, marked) : null,
    placeholderAlign: placeholderAlignOf(field, widget.look.textAlign),
    hint: canFill && field.purpose === 'date-signed' ? (dress.signingDateHint ?? null) : null,
    accent: yours ? (dress.tint ?? null) : null,
    box: widget.box,
    rotation: widget.rotation,
    rect: widget.rect,
    look: widget.look,
    disabled: field.readOnly || !fillable,
    label: ownedLabel(field.alternateName ?? field.name, owner),
  };
  switch (field.kind) {
    case 'text':
      return {
        ...base,
        control: 'text',
        value: field.value,
        multiline: field.multiline,
        password: field.password,
        maxLength: field.maxLength,
        comb: field.comb,
      };
    case 'checkbox': {
      const toggle = field.widgets.find(
        (candidate) => candidate.objectNumber === annotObjectNumber,
      );
      return {
        ...base,
        control: 'toggle',
        kind: 'checkbox',
        checked: field.checked,
        exportValue: toggle && 'exportValue' in toggle ? toggle.exportValue : field.exportValue,
      };
    }
    case 'radio': {
      const toggle = field.widgets.find(
        (candidate) => candidate.objectNumber === annotObjectNumber,
      );
      const exportValue = toggle && 'exportValue' in toggle ? toggle.exportValue : '';
      return {
        ...base,
        label: ownedLabel(radioLabel(field.alternateName ?? field.name, exportValue), owner),
        control: 'toggle',
        kind: 'radio',
        checked: toggle && 'checked' in toggle ? toggle.checked : false,
        exportValue,
        inGroup,
      };
    }
    case 'combobox':
      return {
        ...base,
        control: 'choice',
        kind: 'combo',
        edit: field.edit,
        multi: false,
        options: field.options,
        selected: field.value === '' ? [] : [field.value],
      };
    case 'listbox':
      return {
        ...base,
        control: 'choice',
        kind: 'list',
        edit: false,
        multi: field.multiSelect,
        options: field.options,
        selected: field.selectedValues,
      };
    case 'pushbutton':
      return isImageField(field)
        ? { ...base, control: 'image', hasImage: field.hasImage }
        : { ...base, control: 'button' };
    case 'signature':
      return { ...base, control: 'signature', signed: field.valueEntry.kind !== 'none' };
    default:
      return null;
  }
}

/** Who fills a field in, for people: its group's label, or Anyone's; `null` for none. */
const ownerOf = ({ assignment }: FormField, sources: WidgetDressSources): string | null =>
  assignment.kind === 'group'
    ? (sources.groupLookOf?.(assignment.groupId)?.label ?? null)
    : assignment.kind === 'anyone'
      ? (sources.anyoneLabel ?? null)
      : null;

/** Where each box's dress comes from: the form's services, each asked per field or widget. */
export interface WidgetDressSources {
  /** Where a radio button comes among its group's buttons, by its widget's object number. */
  readonly groupPositionOf?: (widget: number) => GroupPosition | null;
  /** How a group shows: its label. */
  readonly groupLookOf?: (groupId: string) => GroupLook | null;
  /**
   * A field's tint, by who fills it in: its group's color, else `fields.anyoneTintColor` for a
   * field anyone fills in, else `fields.tintColor`.
   */
  readonly tintOf?: (field: { readonly assignment: FieldAssignment }) => RecordAccent | null;
  /** What a field anyone fills in reads as after its name: "Anyone", in the viewer's language. */
  readonly anyoneLabel?: string | null;
  /** The label of a purpose. */
  readonly purposeLabelOf?: (purpose: string | null) => string | null;
  /** What the day of signing tells the person whose date it is. */
  readonly signingDateHint?: string | null;
  /**
   * The widget an armed stamp's preview sits in on this page, by its object number, or `null`:
   * what the annotation plugin's ghost says it goes into.
   */
  readonly previewedWidget?: number | null;
}

/**
 * Project one page's widgets into fill controls, each disabled when people
 * don't fill its field in by hand (`mayFillByHand`), each saying whether the
 * session may fill it in, or sign it (`mayFill`: its permissions, and no lock on the field), and
 * each dressed from `sources`: a radio button's place in its group, who fills
 * the field in (its group's label, or Anyone's) and its tint, its purpose's
 * label, the signing date's hint, and whether an armed stamp's preview sits in it.
 * Widgets whose page has not loaded (or that are direct objects with no join
 * key) are skipped; the projection runs again when the page's widgets land.
 */
export function fillItems(
  index: FieldIndex,
  pageObjectNumber: number,
  widgets: PageWidgets | undefined,
  mayFillByHand: (field: FormField) => boolean,
  mayFill: (field: FormField) => boolean,
  sources: WidgetDressSources = {},
): FormWidgetItem[] {
  if (!index.snapshot || !widgets) return [];
  const items: FormWidgetItem[] = [];
  for (const field of index.snapshot.fields) {
    for (const widget of field.widgets) {
      if (widget.page?.objectNumber !== pageObjectNumber) continue;
      const placed = widgets[widget.objectNumber];
      if (!placed) continue;
      const item = projectWidget(
        field,
        widget.objectNumber,
        placed,
        mayFillByHand(field),
        mayFill(field),
        {
          // The field's boxes on every page: a mark on another page fills the field in too.
          marked: holdsMark(index, field),
          inGroup: sources.groupPositionOf?.(widget.objectNumber) ?? null,
          owner: ownerOf(field, sources),
          tint: sources.tintOf?.(field) ?? null,
          purposeLabel: sources.purposeLabelOf?.(field.purpose) ?? null,
          signingDateHint: sources.signingDateHint ?? null,
          previewed: sources.previewedWidget === widget.objectNumber,
        },
      );
      if (item) items.push(item);
    }
  }
  return items;
}
