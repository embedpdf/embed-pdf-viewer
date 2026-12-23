#!/usr/bin/env node
/**
 * The viewer and the framework packages run under a Content-Security-Policy without
 * `'unsafe-inline'`, Trusted Types on (docs/content/viewer/concepts/security.mdx). Such a policy
 * lets a script style a page through objects (`element.style`, a constructed style sheet) and
 * refuses the same style, or markup, given as text. This check finds the text in shipped source,
 * where a framework writes it too:
 *
 * - a `<style>` element, a `style` or `srcdoc` attribute, `innerHTML` and its relatives;
 * - Angular writes a fixed `style="…"`, in a template or a component's `host`, with
 *   `setAttribute`: `[style]="'…'"` goes through `element.style`, and on a `host`
 *   `hostStyle('…')` does, which keeps the app's own style above the component's. A component's
 *   own `styles` become a `<style>` element;
 * - Svelte makes an element's fixed `style="…"` from HTML: `style:name="…"` goes through
 *   `element.style`, and so does a `style` with a changing part.
 *
 * What an app sees is checked by the browser tests, whose pages run under the published policy
 * (tooling/strict-policy).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** Directories whose non-test source runs in an app's page. */
const ROOTS = ['packages/core', 'packages/plugin', 'packages/framework', 'packages/viewer', 'cloudpdf/viewer'];

const SKIPPED = new Set(['node_modules', 'dist', 'test', 'tests', 'testing', 'scripts', 'build', 'fixtures']);
const SOURCE = /\.(?:[cm]?[jt]sx?|svelte|vue)$/;
const NOT_SHIPPED = /\.(?:test|spec|config)\.[cm]?[jt]sx?$|\.d\.[cm]?ts$/;

/** Properties that take markup as text. */
const MARKUP_PROPERTIES = new Set(['innerHTML', 'outerHTML', 'srcdoc']);
/** Methods that take markup as text. */
const MARKUP_METHODS = new Set(['insertAdjacentHTML', 'createContextualFragment', 'setHTMLUnsafe']);
/** Attributes `setAttribute` must not write. */
const TEXT_ATTRIBUTES = new Set(['style', 'srcdoc']);

function* sourceFiles(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED.has(entry.name) || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(full);
    else if (SOURCE.test(entry.name) && !NOT_SHIPPED.test(entry.name)) yield full;
  }
}

const isText = (node) => ts.isStringLiteralLike(node);
const nameOf = (node) => (node && (ts.isIdentifier(node) || isText(node)) ? node.text : null);

/** What an Angular template writes as text, by its offset in the template. */
function templateFindings(template) {
  const found = [];
  for (const match of template.matchAll(/(?<![\w.\-[])style=(["'])(.*?)\1/gs)) {
    // An interpolated value is a binding.
    if (!match[2].includes('{{'))
      found.push([match.index, `a fixed style attribute: write [style]="'${match[2]}'"`]);
  }
  for (const match of template.matchAll(/\[attr\.style\]|\[innerHTML\]|<style\b/g))
    found.push([match.index, `${match[0]} in a template`]);
  return found;
}

/** What a script writes as text, as `[offset, message]`. */
function scriptFindings(text, file) {
  const kind = /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const found = [];
  const report = (node, message) => found.push([node.getStart(source), message]);

  /** The metadata of a `@Component` or `@Directive`. */
  const decorated = (metadata) => {
    for (const property of metadata.properties) {
      const name = nameOf(property.name);
      const value = property.initializer;
      if (name === 'styles' || name === 'styleUrl' || name === 'styleUrls')
        report(property, `${name} becomes a <style> element`);
      if (name === 'template' && value && isText(value)) {
        const start = value.getStart(source) + 1;
        for (const [offset, message] of templateFindings(value.text))
          found.push([start + offset, message]);
      }
      if (name === 'host' && value && ts.isObjectLiteralExpression(value)) {
        for (const binding of value.properties) {
          if (nameOf(binding.name) === 'style')
            report(binding, `a fixed host style: bind '[style]' to hostStyle('…')`);
          if (nameOf(binding.name) === '[style]' && /^\s*'/.test(nameOf(binding.initializer) ?? ''))
            report(binding, `a fixed [style] beats the app's own style: bind it to hostStyle('…')`);
        }
      }
    }
  };

  const visit = (node) => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      MARKUP_PROPERTIES.has(node.left.name.text)
    )
      report(node, `${node.left.name.text} takes markup as text`);
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const [first] = node.arguments;
      const argument = nameOf(first)?.toLowerCase();
      if (MARKUP_METHODS.has(method)) report(node, `${method}() takes markup as text`);
      if (/^createElement(NS)?$/.test(method) && node.arguments.some((each) => isText(each) && each.text === 'style'))
        report(node, 'a <style> element: use a constructed CSSStyleSheet');
      if (method === 'setAttribute' && first && isText(first) && TEXT_ATTRIBUTES.has(argument))
        report(node, `setAttribute('${argument}') writes text: set the property`);
      if (/^write(ln)?$/.test(method) && /document$/i.test(node.expression.expression.getText(source)))
        report(node, `document.${method}() takes markup as text`);
    }
    if (ts.isJsxAttribute(node) && node.name.getText(source) === 'dangerouslySetInnerHTML')
      report(node, 'dangerouslySetInnerHTML takes markup as text');
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(source) === 'style'
    )
      report(node, 'a <style> element: use a constructed CSSStyleSheet');
    if (ts.isDecorator(node) && ts.isCallExpression(node.expression)) {
      const [metadata] = node.expression.arguments;
      if (
        /^(Component|Directive)$/.test(node.expression.expression.getText(source)) &&
        metadata &&
        ts.isObjectLiteralExpression(metadata)
      )
        decorated(metadata);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Blanks out what `pattern` matches, so the offsets of the rest stay. */
const blank = (text, pattern) => text.replace(pattern, (match) => match.replace(/[^\n]/g, ' '));

/** What a Svelte or Vue component writes as text: its markup, and its scripts. */
function componentFindings(text, file) {
  const found = [];
  const scripts = /<script\b[^>]*>([\s\S]*?)<\/script>/g;
  for (const script of text.matchAll(scripts)) {
    const start = script.index + script[0].indexOf('>') + 1;
    for (const [offset, message] of scriptFindings(script[1], `${file}.ts`))
      found.push([start + offset, message]);
  }
  const markup = blank(blank(text, scripts), /<!--[\s\S]*?-->/g);
  for (const match of markup.matchAll(/<style\b|\{@html\b|\bv-html\b/g))
    found.push([match.index, `${match[0]} in a component`]);
  if (file.endsWith('.svelte')) {
    // An element's tag: a component's name has a capital or a dot, and its `style` is a prop.
    for (const tag of markup.matchAll(/<[a-z][\w:-]*(?=[\s>])((?:"[^"]*"|'[^']*'|\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|[^"'{}>])*)>/g)) {
      const style = tag[0].match(/\sstyle=(["'])([^"'{]*)\1/);
      if (style)
        found.push([tag.index + style.index + 1, 'a fixed style attribute: write style:name="…"']);
    }
  }
  return found;
}

/** Every place in the shipped source under `root` a strict policy refuses, as `file:line: why`. */
export function strictPolicyProblems(root) {
  const problems = [];
  let files = 0;
  for (const directory of ROOTS) {
    for (const file of sourceFiles(path.join(root, directory))) {
      files += 1;
      const text = fs.readFileSync(file, 'utf8');
      const found = /\.(?:svelte|vue)$/.test(file)
        ? componentFindings(text, file)
        : scriptFindings(text, file);
      for (const [offset, message] of found.sort(([a], [b]) => a - b)) {
        const line = text.slice(0, offset).split('\n').length;
        problems.push(`${path.relative(root, file).split(path.sep).join('/')}:${line}: ${message}`);
      }
    }
  }
  return { files, problems };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const { files, problems } = strictPolicyProblems(root);
  if (problems.length) {
    console.error(
      'Styles or markup given as text, which a strict Content-Security-Policy refuses ' +
        '(tooling/build/src/check-strict-policy.mjs):',
    );
    for (const problem of problems) console.error(`  ${problem}`);
    process.exit(1);
  }
  console.log(`check-strict-policy: ${files} files, no style or markup given as text.`);
}
