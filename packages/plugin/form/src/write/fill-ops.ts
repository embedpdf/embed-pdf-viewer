/**
 * A fill's ops: how many go in one change, which of them are the user's own once the engine
 * refused them with what the scripts wrote, and which a newer edit has written over. Pure.
 */
import type { PredictedOp } from '@embedpdf/core';
import type { ChangeOp, FormField } from '@embedpdf/engine-core/runtime';

import { fieldKeyOf, type FieldIndex, type FieldKey } from '../model';
import { fieldsNamedBy } from '../sync/predict';

/** The ops that leave a field with another value; the others change how it looks. */
const VALUE_OPS: ReadonlySet<string> = new Set([
  'forms.setValue',
  'forms.reset',
  'forms.restore',
] satisfies PredictedOp['type'][]);

/** The ops that fill a field in, as the engine counts them for what a script writes beside them. */
const FILL_OPS: ReadonlySet<string> = new Set([
  'forms.setValue',
  'forms.setAppearanceText',
] satisfies ChangeOp['type'][]);

/** Whether `op` writes to fields of `keys`, and to no others. */
const onlyWritesTo = (index: FieldIndex, op: ChangeOp, keys: ReadonlySet<FieldKey>): boolean => {
  const named = fieldsNamedBy(index, [op]);
  return named.length > 0 && named.every((field) => keys.has(fieldKeyOf(field)));
};

const keysOf = (index: FieldIndex, ops: readonly PredictedOp[]): ReadonlySet<FieldKey> =>
  new Set(fieldsNamedBy(index, ops).map(fieldKeyOf));

/**
 * `ops` as the changes they go as: one, or several in a row of at most `max` ops each. What the
 * user asked for (`asked`) goes first, so a refusal of a later part never costs it.
 *
 * The engine takes what a script writes to a field the user may not fill in only beside a fill
 * of one they may. So when there are such fields, each later part starts with one of those fills
 * again, which changes nothing.
 */
export function partsOf(
  index: FieldIndex,
  ops: readonly ChangeOp[],
  {
    max = Infinity,
    asked,
    mayFill,
  }: {
    readonly max?: number;
    readonly asked: readonly ChangeOp[];
    readonly mayFill: (field: FormField) => boolean;
  },
): readonly (readonly ChangeOp[])[] {
  if (ops.length <= max) return [ops];
  const keys = keysOf(index, asked);
  const first = new Set(ops.filter((op) => onlyWritesTo(index, op, keys)));
  const ordered = [...first, ...ops.filter((op) => !first.has(op))];

  const fills = fieldsNamedBy(index, ordered).every(mayFill)
    ? []
    : ownFillIn(index, ordered, mayFill);
  const parts: ChangeOp[][] = [ordered.slice(0, max)];
  const room = Math.max(1, max - fills.length);
  for (let at = max; at < ordered.length; at += room) {
    parts.push([...fills, ...ordered.slice(at, at + room)]);
  }
  return parts;
}

/** The fills of the first field the user may fill in: its value, and the text it shows. */
function ownFillIn(
  index: FieldIndex,
  ops: readonly ChangeOp[],
  mayFill: (field: FormField) => boolean,
): ChangeOp[] {
  const fills = ops.filter((op) => FILL_OPS.has(op.type));
  const own = fieldsNamedBy(index, fills).find(mayFill);
  return own ? fills.filter((op) => onlyWritesTo(index, op, new Set([fieldKeyOf(own)]))) : [];
}

/**
 * What to send again of a change the engine refused: less of it, and always what the user asked
 * for. First every op on the fields they asked for, so a value keeps the text its format gave
 * it; when that is what was refused, only the kind of op they asked for. `null` when there is no
 * less to send, or nothing of it can be told to be theirs: the refusal is for them.
 */
export function ownPartOf(
  index: FieldIndex,
  ops: readonly ChangeOp[],
  asked: readonly ChangeOp[],
): readonly ChangeOp[] | null {
  const keys = keysOf(index, asked);
  if (keys.size === 0) return null;
  const onTheirFields = ops.filter((op) => onlyWritesTo(index, op, keys));
  if (onTheirFields.length < ops.length) return onTheirFields;
  const types = new Set(asked.map((op) => op.type));
  const askedFor = ops.filter((op) => types.has(op.type));
  return askedFor.length < ops.length ? askedFor : null;
}

/**
 * `ops` without what `newer` ops wrote over: a field given another value since (typed again,
 * reset, or put back by an undo), or the same kind of write to it again. A field that is gone
 * has nothing to write to.
 */
export function withoutWrittenOver(
  index: FieldIndex,
  ops: readonly ChangeOp[],
  newer: readonly PredictedOp[],
): ChangeOp[] {
  const written = new Set<string>();
  for (const op of newer) {
    const kind = VALUE_OPS.has(op.type) ? 'value' : op.type;
    for (const field of fieldsNamedBy(index, [op])) written.add(`${kind} ${fieldKeyOf(field)}`);
  }
  return ops.flatMap((op): ChangeOp[] => {
    const named = fieldsNamedBy(index, [op]);
    const left = named.filter((field) => {
      const key = fieldKeyOf(field);
      return !written.has(`value ${key}`) && !written.has(`${op.type} ${key}`);
    });
    if (left.length === 0) return [];
    if (left.length === named.length) return [op];
    return op.type === 'forms.reset' ? [{ ...op, fields: left.map((field) => field.ref) }] : [];
  });
}
