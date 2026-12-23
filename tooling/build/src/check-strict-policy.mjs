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
import { parse as parseSvelte } from 'svelte/compiler';
import ts from 'typescript';
import { parse as parseVue } from 'vue/compiler-sfc';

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

/** A parsed component's node and every node inside it. */
function* nodesIn(node) {
  yield node;
  for (const child of Object.values(node).flat())
    if (child && typeof child === 'object' && 'type' in child) yield* nodesIn(child);
}

/** What the script `code` of a component writes as text; `start` is where the code starts in it. */
const blockFindings = (code, start, file) =>
  scriptFindings(code, `${file}.ts`).map(([offset, message]) => [start + offset, message]);

/** What a Svelte component writes as text: its scripts and its markup. */
function svelteFindings(text, file) {
  const { css, fragment, instance, module } = parseSvelte(text, { filename: file, modern: true });
  const found = css ? [[css.start, 'a <style> in a component']] : [];
  for (const script of [module, instance]) {
    if (!script) continue;
    const { start, end } = script.content;
    found.push(...blockFindings(text.slice(start, end), start, file));
  }
  for (const node of nodesIn(fragment)) {
    if (node.type === 'HtmlTag') found.push([node.start, '{@html} in a component']);
    // A component's `style` is a prop, an element's is an attribute.
    if (node.type !== 'RegularElement' && node.type !== 'SvelteElement') continue;
    if (node.name === 'style') found.push([node.start, 'a <style> in a component']);
    for (const { name, value, start } of node.attributes) {
      if (name === 'style' && Array.isArray(value) && value.every(({ type }) => type === 'Text'))
        found.push([start, 'a fixed style attribute: write style:name="…"']);
    }
  }
  return found;
}

/** What a Vue component writes as text: its scripts, its styles and its template. */
function vueFindings(text, file) {
  const { descriptor, errors } = parseVue(text, { filename: file });
  if (errors.length > 0) throw new Error(`${file}: ${errors[0].message}`);
  const { script, scriptSetup, styles, template } = descriptor;
  const found = styles.map(({ loc }) => [loc.start.offset, 'a <style> in a component']);
  for (const block of [script, scriptSetup])
    if (block) found.push(...blockFindings(block.content, block.loc.start.offset, file));
  for (const node of template ? nodesIn(template.ast) : [])
    if (node.rawName === 'v-html') found.push([node.loc.start.offset, 'v-html in a component']);
  return found;
}

/** What one source file writes as text. */
function findingsIn(text, file) {
  if (file.endsWith('.svelte')) return svelteFindings(text, file);
  if (file.endsWith('.vue')) return vueFindings(text, file);
  return scriptFindings(text, file);
}

/** Every place in the shipped source under `root` a strict policy refuses, as `file:line: why`. */
export function strictPolicyProblems(root) {
  const problems = [];
  let files = 0;
  for (const directory of ROOTS) {
    for (const file of sourceFiles(path.join(root, directory))) {
      files += 1;
      const text = fs.readFileSync(file, 'utf8');
      for (const [offset, message] of findingsIn(text, file).sort(([a], [b]) => a - b)) {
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
