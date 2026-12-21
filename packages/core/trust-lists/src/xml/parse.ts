/**
 * A narrow XML parser for trusted lists: well-formed XML 1.0 with namespaces, in UTF-8, and
 * nothing a trusted list doesn't use. It refuses a document type (so no entity is ever
 * expanded), a processing instruction other than the declaration, a CDATA section, and a
 * comment where the caller doesn't allow one. It needs no DOM, so it runs the
 * same on a page, in a worker and in Node, and gives the canonical form one tree to work from.
 */

/** Where the XML namespace is bound, always (Namespaces in XML 1.0 §3). */
export const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NAMESPACE = 'http://www.w3.org/2000/xmlns/';

export interface XmlAttribute {
  /** The name as written, with its prefix. */
  readonly name: string;
  readonly prefix: string | null;
  readonly localName: string;
  readonly namespace: string | null;
  /** The value, references resolved and white space normalized (XML 1.0 §3.3.3). */
  readonly value: string;
}

export interface XmlElement {
  readonly kind: 'element';
  /** The name as written, with its prefix. */
  readonly name: string;
  readonly prefix: string | null;
  readonly localName: string;
  readonly namespace: string | null;
  /** Its attributes in document order, namespace declarations left out. */
  readonly attributes: readonly XmlAttribute[];
  /** The namespaces it declares: `''` for the default namespace. */
  readonly declarations: ReadonlyMap<string, string>;
  readonly children: readonly XmlNode[];
  readonly parent: XmlElement | null;
}

export interface XmlText {
  readonly kind: 'text';
  readonly value: string;
}

export interface XmlComment {
  readonly kind: 'comment';
}

export type XmlNode = XmlElement | XmlText | XmlComment;

export interface XmlDocument {
  readonly root: XmlElement;
  /** How many elements it holds, the root included. */
  readonly elements: number;
}

export interface XmlLimits {
  /** The largest document, in bytes. */
  maxBytes: number;
  /** The deepest an element may sit: the root is at depth 1. */
  maxDepth: number;
  /** The most attributes one element may carry, namespace declarations included. */
  maxAttributes: number;
  /** The most elements a document may hold, the root included. */
  maxElements: number;
  /** The most attributes all of a document's elements may carry together, declarations included. */
  maxTotalAttributes: number;
}

/**
 * Limits with a wide margin over the largest real documents: Germany's list, of 6.5 MB, holds
 * 47,021 elements and 12,034 attributes, its namespace declarations included, and Adobe's
 * settings file of the EU's lists, of 10.1 MB, holds 75,201 elements and no attributes. A tree
 * of 250,000 empty elements takes some 32 MB to hold. A document of more than 16 MiB is refused
 * before it is read.
 */
export const DEFAULT_LIMITS: XmlLimits = {
  maxBytes: 16 * 1024 * 1024,
  maxDepth: 64,
  maxAttributes: 64,
  maxElements: 250_000,
  maxTotalAttributes: 125_000,
};

/** Why a document was refused: what this parser found, and where. */
export class XmlRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XmlRefused';
  }
}

// Characters XML 1.0 §2.2 allows, as a test for the ones it doesn't. A string decoded as strict
// UTF-8 holds no lone surrogate, so only the control characters and two code points remain.
const NOT_A_CHARACTER = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/;
// NameStartChar and NameChar of XML 1.0 §2.3, without the colon: names are split at it.
const NAME_START =
  'A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}';
const NAME_REST = `${NAME_START}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040`;
const NC_NAME = new RegExp(`^[${NAME_START}][${NAME_REST}]*$`, 'u');
const NAME_END = /[\s/>=]/;
const PREDEFINED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/**
 * The namespaces in scope at an element: those it declares, then the scope of the element it is
 * in. A lookup walks up at most as many links as the document is deep.
 */
interface Scope {
  readonly declarations: ReadonlyMap<string, string>;
  readonly parent: Scope | null;
}

/** The namespace `prefix` is bound to in `scope` (`''` for the default), or undefined. */
function namespaceIn(scope: Scope, prefix: string): string | undefined {
  for (let link: Scope | null = scope; link; link = link.parent) {
    const namespace = link.declarations.get(prefix);
    if (namespace !== undefined) return namespace;
  }
  return undefined;
}

interface Options {
  limits?: Partial<XmlLimits>;
  /** Allow a comment before the root and directly under it, where a real list has them. */
  commentsAroundRoot?: boolean;
  /** Allow a comment before the root and inside any element, where Adobe's lists have them. */
  commentsInElements?: boolean;
}

/** Parse `bytes`, or throw {@link XmlRefused} with what was found. */
export function parseXml(bytes: Uint8Array, options: Options = {}): XmlDocument {
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  if (bytes.byteLength > limits.maxBytes) {
    throw new XmlRefused(`the document is over ${limits.maxBytes} bytes`);
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    throw new XmlRefused('the document is not UTF-8');
  }
  // XML 1.0 §2.11: a line ends in a line feed, whatever the file used.
  text = text.replace(/\r\n?/g, '\n');
  if (NOT_A_CHARACTER.test(text))
    throw new XmlRefused('the document holds a character XML forbids');
  return new Parser(text, limits, {
    aroundRoot: options.commentsAroundRoot ?? false,
    inElements: options.commentsInElements ?? false,
  }).document();
}

/** What an element without attributes, declarations or children shares with every other. */
const NO_ATTRIBUTES: readonly XmlAttribute[] = Object.freeze([]);
const NO_DECLARATIONS: ReadonlyMap<string, string> = new Map();
const NO_CHILDREN: readonly XmlNode[] = Object.freeze([]);

class Parser {
  private at = 0;
  private elements = 0;
  private attributes = 0;

  constructor(
    private readonly text: string,
    private readonly limits: XmlLimits,
    private readonly comments: { aroundRoot: boolean; inElements: boolean },
  ) {}

  document(): XmlDocument {
    this.declaration();
    this.misc('before');
    if (!this.text.startsWith('<', this.at)) this.fail('there is no root element');
    const root = this.element(
      null,
      { declarations: new Map([['xml', XML_NAMESPACE]]), parent: null },
      1,
    );
    this.misc('after');
    if (this.at !== this.text.length) this.fail('something follows the root element');
    return { root, elements: this.elements };
  }

  /** The XML declaration, when there is one: version 1.0, in UTF-8. */
  private declaration(): void {
    if (!this.text.startsWith('<?xml', this.at) || !/\s/.test(this.text[5] ?? '')) return;
    const end = this.text.indexOf('?>', this.at);
    if (end < 0) this.fail('the XML declaration is not closed');
    const body = this.text.slice(5, end);
    const match =
      /^\s+version\s*=\s*(["'])1\.0\1(\s+encoding\s*=\s*(["'])([A-Za-z][\w.-]*)\3)?(\s+standalone\s*=\s*(["'])(yes|no)\6)?\s*$/.exec(
        body,
      );
    if (!match) this.fail('the XML declaration is not one this parser reads');
    if (match[4] !== undefined && match[4].toLowerCase() !== 'utf-8') {
      this.fail(`the document declares the encoding ${match[4]}`);
    }
    this.at = end + 2;
  }

  /** White space and comments outside the root element. */
  private misc(where: 'before' | 'after'): void {
    for (;;) {
      this.skipSpace();
      if (this.text.startsWith('<!--', this.at)) {
        const allowed = this.comments.aroundRoot || this.comments.inElements;
        if (!allowed || where === 'after') this.fail('a comment outside the root');
        this.comment();
      } else if (this.text.startsWith('<!DOCTYPE', this.at)) {
        this.fail('a document type declaration');
      } else if (this.text.startsWith('<?', this.at)) {
        this.fail('a processing instruction');
      } else {
        return;
      }
    }
  }

  private element(parent: XmlElement | null, scope: Scope, depth: number): XmlElement {
    if (depth > this.limits.maxDepth) this.fail(`an element deeper than ${this.limits.maxDepth}`);
    if (++this.elements > this.limits.maxElements) {
      this.fail(`more than ${this.limits.maxElements} elements`);
    }
    this.at++; // '<'
    const name = this.name();
    const raw: { name: string; value: string }[] = [];
    for (;;) {
      const spaced = this.skipSpace();
      const next = this.text[this.at];
      if (next === '>' || next === '/') break;
      if (!spaced) this.fail(`no white space before an attribute of <${name}>`);
      const attributeName = this.name();
      this.skipSpace();
      if (this.text[this.at] !== '=') this.fail(`the attribute ${attributeName} has no value`);
      this.at++;
      this.skipSpace();
      raw.push({ name: attributeName, value: this.attributeValue() });
      if (raw.length > this.limits.maxAttributes) {
        this.fail(`<${name}> has more than ${this.limits.maxAttributes} attributes`);
      }
      if (++this.attributes > this.limits.maxTotalAttributes) {
        this.fail(`more than ${this.limits.maxTotalAttributes} attributes in all`);
      }
    }
    if (new Set(raw.map((attribute) => attribute.name)).size !== raw.length) {
      this.fail(`<${name}> repeats an attribute`);
    }

    const declarations = raw.length > 0 ? new Map<string, string>() : NO_DECLARATIONS;
    for (const attribute of raw) {
      if (attribute.name === 'xmlns') {
        if (attribute.value === XML_NAMESPACE || attribute.value === XMLNS_NAMESPACE) {
          this.fail('the default namespace is bound to a reserved name');
        }
        (declarations as Map<string, string>).set('', attribute.value);
      } else if (attribute.name.startsWith('xmlns:')) {
        const prefix = attribute.name.slice(6);
        if (attribute.value === '') this.fail(`the prefix ${prefix} is undeclared`);
        if (
          prefix === 'xmlns' ||
          attribute.value === XMLNS_NAMESPACE ||
          (prefix === 'xml') !== (attribute.value === XML_NAMESPACE)
        ) {
          this.fail(`the prefix ${prefix} is bound against the rules`);
        }
        (declarations as Map<string, string>).set(prefix, attribute.value);
      }
    }
    // An element that declares a namespace links its own to the scope it is in: nothing is copied.
    const inScope = declarations.size > 0 ? { declarations, parent: scope } : scope;
    const split = this.qualified(name, inScope, true);
    const attributes: XmlAttribute[] = [];
    const seen = new Set<string>();
    for (const attribute of raw) {
      if (attribute.name === 'xmlns' || attribute.name.startsWith('xmlns:')) continue;
      const parts = this.qualified(attribute.name, inScope, false);
      const key = `${parts.namespace ?? ''} ${parts.localName}`;
      if (seen.has(key)) this.fail(`<${name}> repeats an attribute in one namespace`);
      seen.add(key);
      attributes.push({ name: attribute.name, ...parts, value: attribute.value });
    }

    const empty = this.text.startsWith('/>', this.at);
    const children: XmlNode[] = [];
    const element: XmlElement = {
      kind: 'element',
      name,
      ...split,
      attributes: attributes.length > 0 ? attributes : NO_ATTRIBUTES,
      declarations: declarations.size > 0 ? declarations : NO_DECLARATIONS,
      children: empty ? NO_CHILDREN : children,
      parent,
    };
    if (empty) {
      this.at += 2;
      return element;
    }
    if (this.text[this.at] !== '>') this.fail(`<${name}> is not closed with >`);
    this.at++;
    let pending = '';
    const flush = () => {
      if (pending) children.push({ kind: 'text', value: pending });
      pending = '';
    };
    for (;;) {
      const lt = this.text.indexOf('<', this.at);
      if (lt < 0) this.fail(`<${name}> is not closed`);
      if (lt > this.at) pending += this.characters(this.text.slice(this.at, lt));
      this.at = lt;
      if (this.text.startsWith('</', this.at)) {
        this.at += 2;
        const closing = this.name();
        this.skipSpace();
        if (closing !== name || this.text[this.at] !== '>') {
          this.fail(`<${name}> is closed by </${closing}>`);
        }
        this.at++;
        flush();
        return element;
      }
      if (this.text.startsWith('<!--', this.at)) {
        const allowed = this.comments.inElements || (this.comments.aroundRoot && parent === null);
        if (!allowed) this.fail(`a comment inside <${name}>`);
        flush();
        this.comment();
        children.push({ kind: 'comment' });
      } else if (this.text.startsWith('<![CDATA[', this.at)) {
        this.fail('a CDATA section');
      } else if (this.text.startsWith('<?', this.at)) {
        this.fail('a processing instruction');
      } else if (this.text.startsWith('<!', this.at)) {
        this.fail(`markup this parser doesn't read inside <${name}>`);
      } else {
        flush();
        children.push(this.element(element, inScope, depth + 1));
      }
    }
  }

  /** A prefixed name, split and resolved. An element without a prefix takes the default namespace. */
  private qualified(
    name: string,
    scope: Scope,
    isElement: boolean,
  ): { prefix: string | null; localName: string; namespace: string | null } {
    const colon = name.indexOf(':');
    if (colon < 0) {
      if (!NC_NAME.test(name)) this.fail(`the name ${name} is not a name`);
      return {
        prefix: null,
        localName: name,
        namespace: isElement ? namespaceIn(scope, '') || null : null,
      };
    }
    const prefix = name.slice(0, colon);
    const localName = name.slice(colon + 1);
    if (!NC_NAME.test(prefix) || !NC_NAME.test(localName))
      this.fail(`the name ${name} is not a name`);
    const namespace = namespaceIn(scope, prefix);
    if (namespace === undefined) this.fail(`the prefix ${prefix} is not declared`);
    return { prefix, localName, namespace };
  }

  private name(): string {
    const start = this.at;
    while (this.at < this.text.length && !NAME_END.test(this.text[this.at]!)) this.at++;
    const name = this.text.slice(start, this.at);
    if (!name) this.fail('a name is missing');
    return name;
  }

  private attributeValue(): string {
    const quote = this.text[this.at];
    if (quote !== '"' && quote !== "'") this.fail('an attribute value is not quoted');
    const end = this.text.indexOf(quote, this.at + 1);
    if (end < 0) this.fail('an attribute value is not closed');
    const raw = this.text.slice(this.at + 1, end);
    if (raw.includes('<')) this.fail('an attribute value holds a <');
    this.at = end + 1;
    // Literal white space becomes a space; a character reference keeps its character.
    return this.references(raw.replace(/[\t\n]/g, ' '));
  }

  /** Character data: references resolved, and never the sequence that ends a CDATA section. */
  private characters(raw: string): string {
    if (raw.includes(']]>')) this.fail('character data holds ]]>');
    return this.references(raw);
  }

  private references(raw: string): string {
    if (!raw.includes('&')) return raw;
    return raw.replace(/&([^;&]*);?/g, (whole, body: string) => {
      if (!whole.endsWith(';')) this.fail('an & that starts no reference');
      if (body in PREDEFINED) return PREDEFINED[body]!;
      const numeric = /^#(?:x([0-9A-Fa-f]{1,6})|([0-9]{1,7}))$/.exec(body);
      if (!numeric) this.fail(`the reference &${body}; is not one XML defines`);
      const code = numeric[1] !== undefined ? parseInt(numeric[1], 16) : parseInt(numeric[2]!, 10);
      const allowed =
        code === 0x9 ||
        code === 0xa ||
        code === 0xd ||
        (code >= 0x20 && code <= 0xd7ff) ||
        (code >= 0xe000 && code <= 0xfffd) ||
        (code >= 0x10000 && code <= 0x10ffff);
      if (!allowed) this.fail(`the reference &${body}; names a character XML forbids`);
      return String.fromCodePoint(code);
    });
  }

  private comment(): void {
    const end = this.text.indexOf('-->', this.at + 4);
    if (end < 0) this.fail('a comment is not closed');
    const body = this.text.slice(this.at + 4, end);
    if (body.includes('--') || body.endsWith('-')) this.fail('a comment holds --');
    this.at = end + 3;
  }

  private skipSpace(): boolean {
    const start = this.at;
    while (this.at < this.text.length) {
      const code = this.text.charCodeAt(this.at);
      if (code !== 0x20 && code !== 0x0a && code !== 0x09) break;
      this.at++;
    }
    return this.at > start;
  }

  private fail(message: string): never {
    const line = this.text.slice(0, this.at).split('\n').length;
    throw new XmlRefused(`${message} (line ${line})`);
  }
}

// ── reading ──

/** The element children of `element` with this namespace (null for none) and local name, in order. */
export function childrenNamed(
  element: XmlElement,
  namespace: string | null,
  localName: string,
): XmlElement[] {
  const found: XmlElement[] = [];
  for (const child of element.children) {
    if (
      child.kind === 'element' &&
      child.namespace === namespace &&
      child.localName === localName
    ) {
      found.push(child);
    }
  }
  return found;
}

/** Every element child of `element`. */
export function elementChildren(element: XmlElement): XmlElement[] {
  return element.children.filter((child): child is XmlElement => child.kind === 'element');
}

/** The value of an attribute without a namespace, or null. */
export function attributeOf(element: XmlElement, localName: string): string | null {
  return (
    element.attributes.find(
      (attribute) => attribute.namespace === null && attribute.localName === localName,
    )?.value ?? null
  );
}

/**
 * The whole text of an element that holds only text, or null when it holds an element. The
 * text is never read from its first piece: a value is all of it.
 */
export function textOf(element: XmlElement): string | null {
  let value = '';
  for (const child of element.children) {
    if (child.kind === 'element') return null;
    if (child.kind === 'text') value += child.value;
  }
  return value;
}
