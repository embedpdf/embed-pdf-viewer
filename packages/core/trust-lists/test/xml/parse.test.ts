import { describe, expect, test } from 'vitest';

import { attributeOf, childrenNamed, parseXml, textOf, XmlRefused } from '../../src/xml/parse';
import { mapSetsDuring, nestedNamespaces } from '../helpers/xml-load';

const bytes = (text: string) => new TextEncoder().encode(text);
const parse = (text: string, options?: Parameters<typeof parseXml>[1]) =>
  parseXml(bytes(text), options);
const refused = (text: string, options?: Parameters<typeof parseXml>[1]) =>
  expect(() => parse(text, options)).toThrow(XmlRefused);

describe('the parser reads what a trusted list is written in', () => {
  test('elements, namespaces, attributes and text', () => {
    const { root } = parse(
      '<?xml version="1.0" encoding="UTF-8"?>\n<a:list xmlns:a="urn:a" xmlns="urn:d" id="x"><item lang="en">one &amp; two &lt;3</item><a:item/></a:list>',
    );
    expect(root.namespace).toBe('urn:a');
    expect(root.localName).toBe('list');
    expect(attributeOf(root, 'id')).toBe('x');
    const [item] = childrenNamed(root, 'urn:d', 'item');
    expect(textOf(item!)).toBe('one & two <3');
    expect(childrenNamed(root, 'urn:a', 'item')).toHaveLength(1);
  });

  test('a byte order mark, and line ends written as CR LF or CR', () => {
    const { root } = parse('﻿<a>one\r\ntwo\rthree</a>');
    expect(textOf(root)).toBe('one\ntwo\nthree');
  });

  test('a comment before the root and directly under it, only where asked', () => {
    const text = '<!-- before --><a><!-- inside --><b>x</b></a>';
    expect(
      textOf(childrenNamed(parse(text, { commentsAroundRoot: true }).root, null, 'b')[0]!),
    ).toBe('x');
    refused(text);
  });

  test('a comment inside any element, and before the root, only where asked', () => {
    const text = '<!-- before --><a><b><!-- deep --><c>x</c></b></a>';
    const { root } = parse(text, { commentsInElements: true });
    expect(textOf(childrenNamed(childrenNamed(root, null, 'b')[0]!, null, 'c')[0]!)).toBe('x');
    refused(text, { commentsAroundRoot: true });
    refused('<a/><!-- after -->', { commentsInElements: true });
  });

  test('white space after the root', () => {
    expect(parse('<a/>\n\n').root.localName).toBe('a');
  });

  test('numeric character references, in text and in attributes', () => {
    const { root } = parse('<a b="&#9;tab">&#x41;&#66;</a>');
    expect(textOf(root)).toBe('AB');
    expect(attributeOf(root, 'b')).toBe('\ttab');
  });

  test('a literal tab or line end in an attribute reads as a space', () => {
    expect(attributeOf(parse('<a b="one\ttwo\nthree"/>').root, 'b')).toBe('one two three');
  });
});

describe('the parser refuses what no trusted list holds', () => {
  test.each([
    ['a document type', '<!DOCTYPE a><a/>'],
    ['a document type with an entity', '<!DOCTYPE a [<!ENTITY e "x">]><a>&e;</a>'],
    ['a processing instruction', '<a><?pi data?></a>'],
    ['an instruction after the root', '<a/><?pi data?>'],
    ['CDATA', '<a><![CDATA[x]]></a>'],
    ['a comment after the root', '<a/><!-- after -->'],
    ['a comment inside a value', '<a><b>Svcstatus/<!-- x -->withdrawn</b></a>'],
    ['an entity that is not one of the five', '<a>&nbsp;</a>'],
    ['a reference to a character XML forbids', '<a>&#0;</a>'],
    ['a character XML forbids', '<a>\u0001</a>'],
    [']]> in text', '<a>x]]>y</a>'],
    ['an attribute twice', '<a b="1" b="2"/>'],
    ['a prefix declared twice on one element', '<a xmlns:p="urn:x" xmlns:p="urn:y"/>'],
    ['the default namespace declared twice on one element', '<a xmlns="urn:x" xmlns="urn:y"/>'],
    [
      'the same attribute twice under two prefixes',
      '<a xmlns:p="urn:x" xmlns:q="urn:x" p:b="1" q:b="2"/>',
    ],
    ['a prefix nobody declared', '<p:a/>'],
    ['an end tag that does not match', '<a></b>'],
    ['an element left open', '<a><b></a>'],
    ['a second root', '<a/><b/>'],
    ['text after the root', '<a/>x'],
    ['< in an attribute', '<a b="<"/>'],
    ['a start tag that is not closed with >', '<a / >'],
    ['a version other than 1.0', '<?xml version="1.1"?><a/>'],
    ['an encoding other than UTF-8', '<?xml version="1.0" encoding="ISO-8859-1"?><a/>'],
    ['the xmlns prefix bound to a namespace', '<a xmlns:xmlns="urn:x"/>'],
    [
      'a prefix bound to the XML namespace URI under another name',
      '<a xmlns:p="http://www.w3.org/XML/1998/namespace"/>',
    ],
    ['a prefix undeclared', '<a xmlns:p="urn:x"><b xmlns:p=""/></a>'],
    ['a comment with -- inside', '<!-- a -- b --><a/>'],
  ])('%s', (_name, text) => refused(text, { commentsAroundRoot: true }));

  test('bytes that are not UTF-8', () => {
    expect(() =>
      parseXml(new Uint8Array([0x3c, 0x61, 0x3e, 0xff, 0x3c, 0x2f, 0x61, 0x3e])),
    ).toThrow(XmlRefused);
  });

  test('more depth, attributes or bytes than its limits', () => {
    const deep = `${'<a>'.repeat(65)}${'</a>'.repeat(65)}`;
    refused(deep);
    const many = `<a ${Array.from({ length: 65 }, (_, i) => `x${i}="1"`).join(' ')}/>`;
    refused(many);
    expect(() => parseXml(bytes('<a>xxxxxxxxxx</a>'), { limits: { maxBytes: 8 } })).toThrow(
      XmlRefused,
    );
  });

  test('more than 16 MiB, before any of it is read', () => {
    const sized = (size: number) => {
      const document = new Uint8Array(size).fill(0x20);
      document.set(bytes('<a>'), 0);
      document.set(bytes('</a>'), size - 4);
      return document;
    };
    expect(parseXml(sized(16 * 1024 * 1024)).elements).toBe(1);
    expect(() => parseXml(sized(16 * 1024 * 1024 + 1))).toThrow(/over 16777216 bytes/);
  });

  test('more elements than its limit, however small each is', () => {
    expect(parse(`<r>${'<a/>'.repeat(249_999)}</r>`).elements).toBe(250_000);
    expect(() => parse(`<r>${'<a/>'.repeat(250_000)}</r>`)).toThrow(/more than 250000 elements/);
  });

  test('more attributes in all than its limit, however few each element carries', () => {
    const element = `<a ${Array.from({ length: 50 }, (_, i) => `x${i}=""`).join(' ')}/>`;
    expect(parse(`<r>${element.repeat(2_500)}</r>`).elements).toBe(2_501);
    expect(() => parse(`<r x="">${element.repeat(2_500)}</r>`)).toThrow(
      /more than 125000 attributes in all/,
    );
  });
});

describe('the work of parsing grows with the document', () => {
  test('an element that declares a namespace copies none of the scope it is in', () => {
    const text = nestedNamespaces(256 * 1024);
    const sets = mapSetsDuring(() => parse(text));
    expect(sets).toBeLessThan(text.length / 8);
  });
});
