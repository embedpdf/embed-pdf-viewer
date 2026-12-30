/**
 * The version of the rule {@link toLineBreaks} applies to the text the engine
 * returns (annotation contents, rich text). Raise it when that text changes
 * for the same document: a server's engine values for annotation reads change
 * with it. The number moves once per release, not once per change: compare it
 * with the last release tag. See "Who raises one" in
 * docs/conventions/api-evolution.md.
 */
export const LINE_BREAKS_VERSION = 1;

/**
 * `text` with every line break (`\r\n`, `\r` or `\n`) spelled `lineBreak`.
 * Text the engine returns ends its lines in `\n`; a PDF string spells them
 * `\r`, as Acrobat writes them, so the engine converts on read and write.
 */
export function toLineBreaks(text: string, lineBreak: '\n' | '\r'): string {
  return text.replace(/\r\n|\r|\n/g, lineBreak);
}
