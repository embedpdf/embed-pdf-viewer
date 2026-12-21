/**
 * Exclusive XML Canonicalization 1.0 without comments (W3C, 2002), of one element and what it
 * holds, with one element left out: the enveloped-signature transform. A trusted list's
 * signature uses it with no inclusive prefixes, so that form is the only one written here.
 */
import { XML_NAMESPACE, type XmlAttribute, type XmlElement } from './parse';

/**
 * The canonical form of `apex` as UTF-8, with `omit` and everything in it left out. Namespaces
 * an ancestor of `apex` declares count as in scope, as they do for a subtree's digest.
 */
export function canonicalize(apex: XmlElement, omit: XmlElement | null = null): Uint8Array {
  const out: string[] = [];
  write(apex, null, omit, out);
  return new TextEncoder().encode(out.join(''));
}

/**
 * The namespaces an output ancestor rendered: those of one element, then those above it. Like
 * the scope, it is linked, never copied, so a lookup walks at most as far as the tree is deep.
 */
interface Rendered {
  readonly declarations: ReadonlyMap<string, string>;
  readonly parent: Rendered | null;
}

/**
 * The namespace `prefix` is bound to at `element`, from its own declarations up through its
 * ancestors', or `''` when none binds it. An ancestor above the subtree counts too, as it does
 * for a subtree's digest.
 */
function namespaceAt(element: XmlElement, prefix: string): string {
  for (let node: XmlElement | null = element; node; node = node.parent) {
    const uri = node.declarations.get(prefix);
    if (uri !== undefined) return uri;
  }
  return '';
}

function renderedAs(rendered: Rendered | null, prefix: string): string {
  for (let link = rendered; link; link = link.parent) {
    const uri = link.declarations.get(prefix);
    if (uri !== undefined) return uri;
  }
  return '';
}

function write(
  element: XmlElement,
  rendered: Rendered | null,
  omit: XmlElement | null,
  out: string[],
): void {
  // It renders only the namespaces this element visibly uses (Exclusive XML Canonicalization §3).
  const used = new Set<string>([element.prefix ?? '']);
  for (const attribute of element.attributes) {
    if (attribute.prefix && attribute.prefix !== 'xml') used.add(attribute.prefix);
  }
  const declarations: [string, string][] = [];
  for (const prefix of used) {
    const uri = namespaceAt(element, prefix);
    if (renderedAs(rendered, prefix) === uri) continue;
    declarations.push([prefix, uri]);
  }
  const nowRendered: Rendered | null =
    declarations.length > 0 ? { declarations: new Map(declarations), parent: rendered } : rendered;
  declarations.sort((left, right) => byCodePoint(left[0], right[0]));
  const attributes = [...element.attributes].sort(
    (left, right) =>
      byCodePoint(namespaceOf(left), namespaceOf(right)) ||
      byCodePoint(left.localName, right.localName),
  );

  out.push('<', element.name);
  for (const [prefix, uri] of declarations) {
    out.push(prefix ? ` xmlns:${prefix}="` : ' xmlns="', escapeAttribute(uri), '"');
  }
  for (const attribute of attributes) {
    out.push(' ', attribute.name, '="', escapeAttribute(attribute.value), '"');
  }
  out.push('>');
  for (const child of element.children) {
    if (child === omit) continue;
    if (child.kind === 'element') write(child, nowRendered, omit, out);
    else if (child.kind === 'text') out.push(escapeText(child.value));
  }
  out.push('</', element.name, '>');
}

function namespaceOf(attribute: XmlAttribute): string {
  return attribute.prefix === 'xml' ? XML_NAMESPACE : (attribute.namespace ?? '');
}

const TEXT_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '\r': '&#xD;',
};
const ATTRIBUTE_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '"': '&quot;',
  '\t': '&#x9;',
  '\n': '&#xA;',
  '\r': '&#xD;',
};

function escapeText(value: string): string {
  return value.replace(/[&<>\r]/g, (character) => TEXT_ESCAPES[character]!);
}

function escapeAttribute(value: string): string {
  return value.replace(/[&<"\t\n\r]/g, (character) => ATTRIBUTE_ESCAPES[character]!);
}

/** Canonical XML orders by code point, not by UTF-16 unit. */
function byCodePoint(left: string, right: string): number {
  const leftPoints = Array.from(left);
  const rightPoints = Array.from(right);
  const length = Math.min(leftPoints.length, rightPoints.length);
  for (let i = 0; i < length; i++) {
    const difference = leftPoints[i]!.codePointAt(0)! - rightPoints[i]!.codePointAt(0)!;
    if (difference !== 0) return difference;
  }
  return leftPoints.length - rightPoints.length;
}
