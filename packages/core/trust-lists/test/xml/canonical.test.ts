import * as xmldom from '@xmldom/xmldom';
import * as xmldsig from 'xmldsigjs';
import { describe, expect, test } from 'vitest';

import { canonicalize } from '../../src/xml/canonical';
import { elementChildren, parseXml } from '../../src/xml/parse';
import '../helpers/reference';
import { mapSetsDuring, nestedNamespaces } from '../helpers/xml-load';

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const ours = (text: string) => decode(canonicalize(parseXml(new TextEncoder().encode(text)).root));

/** Exclusive canonical form without comments, by the reference implementation. */
function theirs(text: string): string {
  const document = new xmldom.DOMParser().parseFromString(text, 'text/xml');
  const transform = new xmldsig.XmlDsigExcC14NTransform();
  transform.LoadInnerXml(document.documentElement as unknown as Node);
  return transform.GetOutput() as string;
}

const documents = {
  'namespaces declared where they are not used':
    '<a:root xmlns:a="urn:a" xmlns:b="urn:b" xmlns:unused="urn:u"><b:child b:x="1"/><a:other/></a:root>',
  'a default namespace, undone and done again':
    '<root xmlns="urn:d"><inner xmlns=""><deeper xmlns="urn:d"/></inner></root>',
  'attributes in another order than the canonical one':
    '<root xmlns:z="urn:a" xmlns:a="urn:z" z:b="1" a:a="2" c="3" b="4"/>',
  'text with every character that is escaped':
    '<root a="&lt;&amp;&quot;&#9;&#10;&#13;">&lt;&amp;&gt;&#13;"</root>',
  'empty elements and white space between them': '<root>\n  <a/>\n  <b></b>\n</root>',
  'xml:lang on an element': '<root xml:lang="en"><a xml:lang="fr">x</a></root>',
  'a prefix declared again lower down with the same URI':
    '<p:root xmlns:p="urn:p"><p:a xmlns:p="urn:p"><p:b/></p:a></p:root>',
  'non-ASCII text': '<root name="Société">Ελληνικά ✓</root>',
  'a prefix bound to another URI lower down, and back':
    '<p:root xmlns:p="urn:1"><p:a xmlns:p="urn:2"><p:b xmlns:p="urn:1"/></p:a><p:c/></p:root>',
};

describe('our canonical form is the reference’s', () => {
  test.each(Object.entries(documents))('%s', (_name, text) => {
    expect(ours(text)).toBe(theirs(text));
  });

  test('a subtree renders the namespaces its ancestors declared, when it uses them', () => {
    const { root } = parseXml(
      new TextEncoder().encode(
        '<a:root xmlns:a="urn:a" xmlns:b="urn:b"><a:child><b:x/></a:child></a:root>',
      ),
    );
    const child = elementChildren(root)[0]!;
    expect(decode(canonicalize(child))).toBe(
      '<a:child xmlns:a="urn:a"><b:x xmlns:b="urn:b"></b:x></a:child>',
    );
  });

  test('the element it is told to leave out is left out, and nothing else', () => {
    const { root } = parseXml(
      new TextEncoder().encode('<root><keep/><drop><inside/></drop><keep/></root>'),
    );
    const drop = elementChildren(root)[1]!;
    expect(decode(canonicalize(root, drop))).toBe('<root><keep></keep><keep></keep></root>');
  });
});

describe('the work of the canonical form grows with the document', () => {
  test('an element that declares or renders a namespace copies none of those above it', () => {
    const text = nestedNamespaces(256 * 1024);
    const { root } = parseXml(new TextEncoder().encode(text));
    const sets = mapSetsDuring(() => canonicalize(root));
    expect(sets).toBeLessThan(text.length / 8);
  });
});
