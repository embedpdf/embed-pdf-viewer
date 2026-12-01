/**
 * A field as something older than `hasValuesList` wrote it (an older
 * server's answer), made whole: a checkbox or radio group that doesn't say
 * reads as naming its values by its widgets' on-states, as most do. Any
 * other field, and a group that says, comes back as it is. It reads a field
 * as it comes, not yet checked, so it takes nothing for granted.
 */
export function withValuesList<Field extends Record<string, unknown>>(field: Field): Field {
  if (field.kind !== 'checkbox' && field.kind !== 'radio') return field;
  if (field.hasValuesList !== undefined) return field;
  return { ...field, hasValuesList: false };
}
