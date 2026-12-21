/**
 * Documents built to make a parser work hard, and a count of the work done, for tests that
 * show how the work grows with a document.
 */

/**
 * About `size` bytes of XML: 62 nested elements that each declare 30 prefixes and use each on
 * an attribute, then leaves that each declare one prefix more and use it.
 */
export function nestedNamespaces(size: number): string {
  let open = '';
  let close = '';
  for (let depth = 0; depth < 62; depth++) {
    let attributes = '';
    for (let k = 0; k < 30; k++) {
      attributes += ` xmlns:p${depth}_${k}="urn:${depth}:${k}" p${depth}_${k}:x="1"`;
    }
    open += `<e${attributes}>`;
    close = `</e>${close}`;
  }
  const leaf = '<a xmlns:q="urn:q" q:x="1"/>';
  const leaves = Math.max(0, Math.floor((size - open.length - close.length) / leaf.length));
  return open + leaf.repeat(leaves) + close;
}

/** How many times `Map.prototype.set` runs while `run` does, the Map constructor's included. */
export function mapSetsDuring(run: () => void): number {
  const original = Map.prototype.set;
  let count = 0;
  Map.prototype.set = function (this: Map<unknown, unknown>, key: unknown, value: unknown) {
    count++;
    return original.call(this, key, value);
  };
  try {
    run();
  } finally {
    Map.prototype.set = original;
  }
  return count;
}
