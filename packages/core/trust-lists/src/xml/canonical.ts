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
  write(apex, scopeAbove(apex), new Map(), omit, out);
  return new TextEncoder().encode(out.join(''));
}

/** The namespaces in scope at `element`'s parent, from every ancestor's declarations. */
function scopeAbove(element: XmlElement): Map<string, string> {
  const chain: XmlElement[] = [];
  for (let node = element.parent; node; node = node.parent) chain.unshift(node);
  const scope = new Map<string, string>();
  for (const node of chain) for (const [prefix, uri] of node.declarations) scope.set(prefix, uri);
  return scope;
}

function write(
  element: XmlElement,
  parentScope: Map<string, string>,
  rendered: Map<string, string>,
  omit: XmlElement | null,
  out: string[],
): void {
  const scope =
    element.declarations.size > 0
      ? new Map([...parentScope, ...element.declarations])
      : parentScope;
  // It renders only the namespaces this element visibly uses (Exclusive XML Canonicalization §3).
  const used = new Set<string>([element.prefix ?? '']);
  for (const attribute of element.attributes) {
    if (attribute.prefix && attribute.prefix !== 'xml') used.add(attribute.prefix);
  }
  let nowRendered = rendered;
  const declarations: [string, string][] = [];
  for (const prefix of used) {
    const uri = scope.get(prefix) ?? '';
    if ((rendered.get(prefix) ?? '') === uri) continue;
    if (nowRendered === rendered) nowRendered = new Map(rendered);
    nowRendered.set(prefix, uri);
    declarations.push([prefix, uri]);
  }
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
    if (child.kind === 'element') write(child, scope, nowRendered, omit, out);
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
