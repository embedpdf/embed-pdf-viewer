/**
 * The transaction overlay: a working copy of the script field view that
 * every pass mutates, and the canonical effect list diffed from it at the
 * end (values, display, appearance text; resets folded back to one effect).
 */
import type { ScriptFieldInput, ScriptValue } from '@embedpdf/core-acrojs';
import type {
  FormEffect,
  FormField,
  FormFieldRef,
  FormFieldValue,
  FormSnapshot,
} from '@embedpdf/engine-core/runtime';

export interface Overlay {
  /** The fields as the transaction found them, in the order of `fields`. */
  original: ScriptFieldInput[];
  fields: ScriptFieldInput[];
  /** `fields` by {@link refKey}. */
  byKey: ReadonlyMap<string, ScriptFieldInput>;
  resetKeys: Set<string>;
  appearances: Map<string, { ref: FormFieldRef; text: string }>;
}

export const refKey = (ref: FormFieldRef): string =>
  ref.kind === 'objectNumber' ? `obj:${ref.objectNumber}` : `fqn:${ref.name}`;

export const cloneValue = (value: ScriptValue): ScriptValue =>
  Array.isArray(value) ? [...value] : value;

export const sameValue = (left: ScriptValue, right: ScriptValue): boolean =>
  Array.isArray(left) && Array.isArray(right)
    ? left.length === right.length && left.every((value, index) => value === right[index])
    : left === right;

export function cloneFields(fields: ScriptFieldInput[]): ScriptFieldInput[] {
  return fields.map((field) => ({
    ...field,
    ref: { ...field.ref },
    value: cloneValue(field.value),
    defaultValue: cloneValue(field.defaultValue),
    ...(field.options ? { options: field.options.map((option) => ({ ...option })) } : {}),
  }));
}

/** A working copy of `original`, with nothing changed yet. */
export function overlayOf(original: ScriptFieldInput[]): Overlay {
  const fields = cloneFields(original);
  return {
    original,
    fields,
    byKey: new Map(fields.map((field) => [refKey(field.ref), field])),
    resetKeys: new Set(),
    appearances: new Map(),
  };
}

/** Finds the field a ref names: by its own ref, or by full name for `toFieldRef(name)`. */
export function fieldFinder(
  snapshot: FormSnapshot,
): (ref: FormFieldRef | null) => FormField | undefined {
  const byKey = new Map(snapshot.fields.map((field) => [refKey(field.ref), field]));
  const byName = new Map(snapshot.fields.map((field) => [field.name, field]));
  return (ref) =>
    ref === null
      ? undefined
      : (byKey.get(refKey(ref)) ?? (ref.kind === 'fqn' ? byName.get(ref.name) : undefined));
}

/** A written value as scripts see it: a toggle's export value (`'Off'` when clear). */
export function scriptValueFromFormValue(
  field: ScriptFieldInput,
  value: FormFieldValue,
): ScriptValue {
  switch (field.kind) {
    case 'text':
    case 'combobox':
      if ('value' in value) return value.value ?? '';
      break;
    case 'radio':
      if ('value' in value) return value.value ?? 'Off';
      break;
    case 'checkbox':
      if ('value' in value) return value.value ?? 'Off';
      if ('checked' in value) {
        if (!value.checked) return 'Off';
        const first = field.exportValues?.[0];
        if (first === undefined)
          throw new Error(`Form field '${field.name}' has no widget to check`);
        return first;
      }
      break;
    case 'listbox':
      if ('selectedValues' in value) return [...value.selectedValues];
      break;
  }
  throw new Error(`Form field '${field.name}' (${field.kind}) does not take this value`);
}

/** A script value as the engine writes it, or null for a kind that holds none. */
export function formValueFromScriptValue(field: ScriptFieldInput): FormFieldValue | null {
  const value = field.value;
  switch (field.kind) {
    case 'text':
      return { value: String(value ?? '') };
    case 'checkbox':
    case 'radio':
      return { value: value === null || String(value) === 'Off' ? null : String(value) };
    case 'combobox': {
      const selected = Array.isArray(value) ? value[0] : value;
      const text = selected === null || selected === undefined ? '' : String(selected);
      return { value: text === '' ? null : text };
    }
    case 'listbox':
      if (Array.isArray(value)) return { selectedValues: [...value] };
      return { selectedValues: value === null || value === '' ? [] : [String(value)] };
    default:
      return null;
  }
}

/** A script's write to one field, as {@link FormEffect} says it. */
export type FieldEffect = Exclude<FormEffect, { kind: 'reset' }> | { kind: 'reset' };

/**
 * Take what a script did into the working copy, but for the writes `refused` refuses: the
 * scripts after it then read what the form will hold, not what it can't take.
 */
export function applyEffects(
  overlay: Overlay,
  effects: FormEffect[],
  refused: (ref: FormFieldRef, effect: FieldEffect) => boolean,
): void {
  for (const effect of effects) {
    if (effect.kind === 'reset') {
      for (const ref of effect.refs) {
        const field = overlay.byKey.get(refKey(ref));
        if (!field || refused(ref, { kind: 'reset' })) continue;
        field.value = cloneValue(field.defaultValue);
        overlay.resetKeys.add(refKey(ref));
      }
      continue;
    }

    const key = refKey(effect.ref);
    const field = overlay.byKey.get(key);
    if (!field || refused(effect.ref, effect)) continue;
    if (effect.kind === 'setValue') {
      field.value = scriptValueFromFormValue(field, effect.value);
      overlay.resetKeys.delete(key);
    } else if (effect.kind === 'setDisplay') {
      field.display = effect.display;
    } else {
      overlay.appearances.set(key, { ref: effect.ref, text: effect.text });
    }
  }
}

export function canonicalEffects(overlay: Overlay): FormEffect[] {
  const effects: FormEffect[] = [];
  const resets: FormFieldRef[] = [];
  for (const [index, field] of overlay.fields.entries()) {
    const original = overlay.original[index]!;
    if (!sameValue(original.value, field.value)) {
      const key = refKey(field.ref);
      if (overlay.resetKeys.has(key) && sameValue(field.value, field.defaultValue)) {
        resets.push(field.ref);
      } else {
        const value = formValueFromScriptValue(field);
        if (value) effects.push({ kind: 'setValue', ref: field.ref, value });
      }
    }
    if (original.display !== field.display) {
      effects.push({ kind: 'setDisplay', ref: field.ref, display: field.display });
    }
  }
  if (resets.length > 0) effects.unshift({ kind: 'reset', refs: resets });
  effects.push(
    ...Array.from(overlay.appearances.values(), ({ ref, text }) => ({
      kind: 'setAppearanceText' as const,
      ref,
      text,
    })),
  );
  return effects;
}
