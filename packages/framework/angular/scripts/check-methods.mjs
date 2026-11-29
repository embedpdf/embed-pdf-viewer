#!/usr/bin/env node
/**
 * A service's methods by spec: the Methods table of a plugin's docs page IS the list of what its
 * Angular service has (docs/conventions/framework-adapters.md, "Adding a plugin binding"). React,
 * Vue and Svelte hand an app the plugin's whole capability, so a method added to a plugin is
 * there at once. An Angular service is built from the names in its `methods`, so the same method
 * is missing here until its name is added. This script fails on a method a Methods table names
 * that the page's service neither has nor leaves out by name (LEFT_OUT), and when LEFT_OUT goes
 * stale.
 *
 * A method is on a service when its name is in `methods`, or the class (or a class of this
 * package it extends) declares a member of that name. A namespaced method (`selection.select()`)
 * is a property of the namespace's object on the service. The settings calls come with every
 * service whose plugin declares settings, so they are never listed.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const docsRoot = join(repoRoot, 'docs', 'content', 'headless');

// Methods a page names that the Angular service leaves out on purpose, as `EpdfService.method`,
// each with the reason. Never grow it silently: a method a page names is either added to the
// service's `methods` or named here in the same change, consciously.
const LEFT_OUT = new Map([]);

/** What every service has by itself when its plugin declares settings. */
const SETTINGS_CALLS = new Set(['getSettings', 'updateSettings', 'resetSettings']);

/** Every file under `directory` whose name ends with `suffix`. */
function filesIn(directory, suffix) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...filesIn(path, suffix));
    else if (entry.name.endsWith(suffix)) found.push(path);
  }
  return found;
}

/** The first cell of a table row, with the pipes MDX escapes left in it. */
function firstCellOf(row) {
  const cells = row.split(/(?<!\\)\|/);
  return cells.length > 2 ? cells[1] : '';
}

/**
 * Every method a page's Methods tables name, each with the React hook its table is for: the
 * first hook named in the text before the table (`Everything \`useComments()\` gives you. It's
 * the \`comments\` part of \`useAnnotation()\`.`). A table with no hook named before it is for
 * the hook of the table above.
 */
function methodsOfPage(file) {
  const named = [];
  let inMethods = false;
  let hook = null;
  // Whether the text since the last table has named its hook.
  let introduced = false;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.startsWith('## ')) {
      inMethods = line.trim() === '## Methods';
      hook = null;
      introduced = false;
      continue;
    }
    if (!inMethods) continue;
    if (!line.startsWith('|')) {
      const first = introduced ? null : /`(use[A-Z]\w*)\(\)`/.exec(line);
      if (first) {
        hook = first[1];
        introduced = true;
      }
      continue;
    }
    introduced = false;
    if (!hook) continue;
    for (const match of firstCellOf(line).matchAll(
      /`([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)\(/g,
    )) {
      named.push({ hook, method: match[1], file });
    }
  }
  return named;
}

const stringsOf = (node) =>
  node && ts.isArrayLiteralExpression(node)
    ? node.elements.filter(ts.isStringLiteralLike).map((element) => element.text)
    : [];

/** Every class of the package: its `methods`, its own members, its namespaces, what it extends. */
function classesOfPackage() {
  const classes = new Map();
  const sources = readdirSync(packageRoot, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && !['node_modules', 'dist', 'test'].includes(entry.name),
    )
    .flatMap((entry) => filesIn(join(packageRoot, entry.name), '.ts'))
    .filter((file) => file.includes('/src/'));
  for (const file of sources) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node) => {
      if (ts.isClassDeclaration(node) && node.name) {
        const facts = {
          file,
          methods: new Set(),
          members: new Set(),
          namespaces: new Map(),
          base: null,
        };
        for (const clause of node.heritageClauses ?? []) {
          if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
          const parent = clause.types[0]?.expression;
          if (parent && ts.isIdentifier(parent)) facts.base = parent.text;
          // `extends pluginService({ …, methods: [...] })`.
          const spec = parent && ts.isCallExpression(parent) ? parent.arguments[0] : null;
          if (spec && ts.isObjectLiteralExpression(spec)) {
            for (const property of spec.properties) {
              if (
                ts.isPropertyAssignment(property) &&
                property.name.getText(source) === 'methods'
              ) {
                for (const name of stringsOf(property.initializer)) facts.methods.add(name);
              }
            }
          }
        }
        for (const member of node.members) {
          const name = member.name?.getText(source);
          if (!name) continue;
          facts.members.add(name);
          const initializer = ts.isPropertyDeclaration(member) ? member.initializer : null;
          if (initializer && ts.isObjectLiteralExpression(initializer)) {
            facts.namespaces.set(
              name,
              new Set(initializer.properties.map((property) => property.name?.getText(source))),
            );
          }
        }
        classes.set(node.name.text, facts);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return classes;
}

const classes = classesOfPackage();

/** Whether the service `name` has `method`, itself or through a class of this package it extends. */
function has(name, method) {
  for (let facts = classes.get(name); facts; facts = classes.get(facts.base)) {
    const [first, second] = method.split('.');
    if (second === undefined) {
      if (facts.methods.has(first) || facts.members.has(first)) return true;
      continue;
    }
    const namespace = facts.namespaces.get(first);
    // A namespace built some other way than as an object written out can't be read here.
    if (namespace ? namespace.has(second) : facts.members.has(first)) return true;
  }
  return false;
}

const pages = filesIn(docsRoot, '.mdx');
const named = pages.flatMap(methodsOfPage);
const path = (file) => relative(repoRoot, file);

const missing = [];
const noService = new Set();
const seen = new Set();
const services = new Set();
for (const { hook, method, file } of named) {
  if (SETTINGS_CALLS.has(method)) continue;
  const service = `Epdf${hook.slice(3)}`;
  if (!classes.has(service)) {
    noService.add(`${hook}() in ${path(file)}: this package has no ${service}`);
    continue;
  }
  services.add(service);
  const key = `${service}.${method}`;
  seen.add(key);
  if (has(service, method) || LEFT_OUT.has(key)) continue;
  missing.push(`${key}() (${path(file)}; ${path(classes.get(service).file)})`);
}

const stale = [...LEFT_OUT.keys()].filter((key) => {
  const [service, ...rest] = key.split('.');
  return !seen.has(key) || has(service, rest.join('.'));
});

let failed = false;
if (noService.size) {
  failed = true;
  console.error(
    `[methods] A Methods table is for a hook with no service here:\n  ${[...noService].join('\n  ')}`,
  );
}
if (missing.length) {
  failed = true;
  console.error(
    `[methods] The docs name methods these services don't have:\n  ${[...new Set(missing)].join('\n  ')}\n` +
      "         Add each to its service's `methods` (a namespace's to its object), or name it in\n" +
      '         LEFT_OUT in scripts/check-methods.mjs with the reason.',
  );
}
if (stale.length) {
  failed = true;
  console.error(
    `[methods] LEFT_OUT is stale: the service has these now, or no page names them: ${stale.join(', ')}`,
  );
}
if (failed) process.exit(1);
const tabled = new Set(named.map(({ file }) => file)).size;
console.log(
  `[methods] ok: ${seen.size} methods of ${services.size} services, as the Methods tables of ${tabled} pages name them`,
);
