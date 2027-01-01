/**
 * What a form's scripts may write on a field whose group isn't the caller's: the one rule, for
 * the engine, which checks each op of a change with it, and a viewer, which leaves out what the
 * engine would refuse.
 */
import type { FormEffect } from './effects';

/**
 * Whether a script's output travels with its input: whether a change that fills in a field of
 * the caller's own may also carry `output` on a field the caller may not fill in. Showing or
 * hiding a field may; a value, or the text it shows, only on a field a script calculates
 * (`calculated`: it has a calculate script and is in the calculation order). A reset never does.
 */
export function travelsWithOwnFill(output: FormEffect['kind'], calculated: boolean): boolean {
  if (output === 'setDisplay') return true;
  return output !== 'reset' && calculated;
}
