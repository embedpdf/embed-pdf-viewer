/**
 * A field as something older than `hasImage` or `takesImage` wrote it (an
 * older server's answer, a bundle kept from an earlier version), made
 * whole: a push button holds no image, since nothing older could put one in
 * through the engine, and takes none, since nothing older read that from
 * its widgets' press. Each is filled in on its own. Any other field, and a
 * push button that says both, comes back as it is. It reads a field as it
 * comes, not yet checked, so it takes nothing for granted.
 */
export function withButtonImage<Field extends Record<string, unknown>>(field: Field): Field {
  if (field.kind !== 'pushbutton') return field;
  const noImage = field.hasImage === undefined;
  const noFact = field.takesImage === undefined;
  if (!noImage && !noFact) return field;
  return {
    ...field,
    ...(noImage ? { hasImage: false } : {}),
    ...(noFact ? { takesImage: false } : {}),
  };
}
