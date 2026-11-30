/**
 * Whether a form field holds a value: the one rule for it, which the engine
 * asks when a signing with no lock of its own locks the fields anyone fills
 * in, and which a viewer asks when it works out a lock itself. It is judged
 * from a field's kind and the one fact of that kind, so the engine answers
 * it from its own reads and a viewer from a field it has read
 * ({@link fieldValueFactsOf}). Nothing here needs zod or the runtime.
 *
 * It is not "is there something left to do here": a signature field holds
 * no value however it looks, and a push button holds one only as a picture.
 */
import type { FormField } from './field';
import type { Coordinates } from '../pageSpace/coordinates';

/** What {@link fieldHoldsValue} reads of a field: its kind, and the one fact that kind is judged by. */
export type FieldValueFacts =
  | {
      readonly kind: 'text' | 'combobox';
      /** The field's text; a dropdown's is the value its chosen option exports, or typed text. */
      readonly value: string;
    }
  | {
      readonly kind: 'checkbox' | 'radio';
      /** Whether one of its widgets is on, whatever that widget exports. */
      readonly checked: boolean;
    }
  | {
      readonly kind: 'listbox';
      /** Whether one of its options is selected. */
      readonly selected: boolean;
    }
  | {
      readonly kind: 'pushbutton';
      /** Whether it holds a picture, whether or not it takes one from the person filling in. */
      readonly hasImage: boolean;
    }
  | { readonly kind: 'signature' | 'unknown' };

/**
 * Whether the field holds a value: text that isn't empty (a text field, a
 * dropdown), a checkbox or a radio button that is on, a selected option (a
 * list), a picture (a push button). A signature field holds none, signed or
 * with a mark drawn in it, and neither does a field of a kind the engine
 * doesn't model.
 */
export function fieldHoldsValue(facts: FieldValueFacts): boolean {
  switch (facts.kind) {
    case 'text':
    case 'combobox':
      return facts.value !== '';
    case 'checkbox':
    case 'radio':
      return facts.checked;
    case 'listbox':
      return facts.selected;
    case 'pushbutton':
      return facts.hasImage;
    default:
      return false;
  }
}

/**
 * The facts {@link fieldHoldsValue} reads, from a field as a read returns
 * it. A radio group is judged by its widgets, not by its `value`: a button
 * that is on counts even when it exports nothing.
 */
export function fieldValueFactsOf(field: FormField<Coordinates>): FieldValueFacts {
  switch (field.kind) {
    case 'text':
    case 'combobox':
      return { kind: field.kind, value: field.value };
    case 'checkbox':
    case 'radio':
      return { kind: field.kind, checked: field.widgets.some((widget) => widget.checked) };
    case 'listbox':
      return { kind: 'listbox', selected: field.selectedValues.length > 0 };
    case 'pushbutton':
      return { kind: 'pushbutton', hasImage: field.hasImage };
    default:
      return { kind: field.kind };
  }
}
