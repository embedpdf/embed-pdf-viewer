/** Small PDFs written by hand, for the tests about what a document's links and scripts may do. */

/** A PDF of `objects` (numbered from 1, the first one the catalog), with its cross-reference table. */
export function pdfOf(objects: readonly string[]): Uint8Array {
  let body = '%PDF-1.7\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

/** One link annotation on the page, 20 pt tall, at `top` points from the page's bottom. */
export const linkAnnotation = (top: number, action: string): string =>
  `<< /Type /Annot /Subtype /Link /Rect [72 ${top} 320 ${top + 20}] /Border [0 0 0] /A ${action} >>`;

/** The bytes as page source: `Uint8Array.from(atob('…'), …)`. */
export const bytesSource = (bytes: Uint8Array): string =>
  `Uint8Array.from(atob('${Buffer.from(bytes).toString('base64')}'), (char) => char.charCodeAt(0))`;
