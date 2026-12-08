/**
 * What the redaction tool can find with one press: every email address, or every phone number.
 * They are search patterns in the engine's portable dialect (JavaScript `u` syntax without
 * lookaround or backreferences), so a match is a place on the page the search can mark.
 */
export type FindPattern = 'email' | 'phone';

export const PATTERNS: Readonly<Record<FindPattern, string>> = {
  email: String.raw`[\w.+-]+@[\w-]+(?:\.[\w-]+)+`,
  /**
   * A number with a country code, an area code in brackets, or digits in groups split by spaces,
   * dots or dashes (`+1 (555) 123-4567`, `020 123 4567`, `06-12345678`), or 10 to 13 digits in a
   * row. Dates, amounts and references like `INV-2026-0001` don't match: their last group is too
   * short.
   */
  phone: String.raw`(?:\+\d{1,3}[\s.-]?)?(?:\(\d{1,4}\)[\s.-]?|\d{1,4}[\s.-])(?:\d{2,4}[\s.-]?){1,3}\d{3,4}|\+?\d{10,13}`,
};
