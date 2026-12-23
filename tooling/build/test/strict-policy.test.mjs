import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { strictPolicyProblems } from '../src/check-strict-policy.mjs';

/** What the check says about `files`, by their paths from the repository's root. */
function problemsIn(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'embedpdf-strict-policy-'));
  try {
    for (const [relative, content] of Object.entries(files)) {
      const file = path.join(root, relative);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
    return strictPolicyProblems(root).problems;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const component = (metadata) =>
  `import { Component } from '@angular/core';\n@Component({\n${metadata}\n})\nexport class A {}\n`;

test('finds styles and markup a script gives as text', () => {
  const file = 'packages/framework/web/src/frame.ts';
  assert.deepEqual(
    problemsIn({
      [file]: [
        "const style = document.createElement('style');",
        "frame.srcdoc = '<p></p>';",
        "box.innerHTML = '';",
        "box.setAttribute('style', 'color: red');",
        "box.insertAdjacentHTML('beforeend', '');",
        "frame.contentDocument.write('');",
      ].join('\n'),
    }).map((problem) => problem.match(/:(\d+):/)[1]),
    ['1', '2', '3', '4', '5', '6'],
  );
});

test('leaves styles set through objects alone', () => {
  assert.deepEqual(
    problemsIn({
      'packages/framework/web/src/ok.ts': [
        "// box.innerHTML = '' in a comment",
        "Object.assign(box.style, { color: 'red' });",
        "box.style.cssText = 'color: red';",
        "box.setAttribute('aria-hidden', 'true');",
        'sheet.replaceSync(css);',
        "stream.write('text');",
        'const markup = box.innerHTML;',
      ].join('\n'),
      'packages/framework/react/src/Ok.tsx': "export const Ok = () => <div style={{ color: 'red' }} />;",
    }),
    [],
  );
});

test("finds an Angular component's fixed styles, in its template and on its host", () => {
  const file = 'packages/framework/angular/stage/src/stage.ts';
  const problems = problemsIn({
    [file]: component(
      [
        "  host: { style: 'display: contents' },",
        '  template: `',
        '    <div [style]="box()"></div>',
        '    <div style="position: absolute"></div>',
        '    <div [attr.style]="text()"></div>',
        '  `,',
        "  styles: ':host { display: block }',",
      ].join('\n'),
    ),
  });
  assert.deepEqual(problems, [
    `${file}:3: a fixed host style: bind '[style]' to hostStyle('…')`,
    `${file}:6: a fixed style attribute: write [style]="'position: absolute'"`,
    `${file}:7: [attr.style] in a template`,
    `${file}:9: styles becomes a <style> element`,
  ]);
});

test('leaves Angular style bindings alone', () => {
  assert.deepEqual(
    problemsIn({
      'packages/framework/angular/stage/src/ok.ts': component(
        [
          "  host: { '[style]': 'hostStyle', '[style.color]': 'color()' },",
          '  template: `<a [style]="\'left: 0\'" [style.top.px]="top()" style="left: {{ left() }}px"></a>`,',
        ].join('\n'),
      ),
    }),
    [],
  );
});

test("finds a Svelte element's fixed style, not a changing one or a component's prop", () => {
  const file = 'packages/framework/svelte/src/Layer.svelte';
  assert.deepEqual(
    problemsIn({
      [file]: [
        '<script lang="ts">',
        "  const label = '<div style=\"left: 0\">';",
        '</script>',
        '<!-- <div style="left: 0"></div> -->',
        '<div class="a" {@attach (node) => { bind(node); }} style="position: absolute"></div>',
        '<div style="left: {left}px"></div>',
        '<div style={box} style:top="0"></div>',
        '<Box style="cursor: pointer" />',
        '{@html text}',
      ].join('\n'),
    }),
    [`${file}:5: a fixed style attribute: write style:name="…"`, `${file}:9: {@html} in a component`],
  );
});

test('reads a Svelte component as Svelte does, whatever its tags hold', () => {
  const file = 'packages/framework/svelte/src/Tags.svelte';
  assert.deepEqual(
    problemsIn({
      [file]: [
        '<script lang="ts" generics="T extends Record<string, number>">',
        "  box.innerHTML = '';",
        '</script >',
        '{#if open}',
        '  <div title={a > b ? "x" : `{`} style="top: 0"></div>',
        '{/if}',
        '<style>p { margin: 0 }</style>',
      ].join('\n'),
    }),
    [
      `${file}:2: innerHTML takes markup as text`,
      `${file}:5: a fixed style attribute: write style:name="…"`,
      `${file}:7: a <style> in a component`,
    ],
  );
});

test("finds a Vue component's markup and styles given as text", () => {
  const file = 'packages/framework/vue/src/Layer.vue';
  assert.deepEqual(
    problemsIn({
      [file]: [
        '<script setup lang="ts">',
        "box.innerHTML = '';",
        '</script>',
        '<template>',
        '  <!-- <p v-html="text" /> -->',
        '  <div style="left: 0" :style="box"><p v-if="a > b" v-html="text" /></div>',
        '</template>',
        '<style scoped>p { margin: 0 }</style>',
      ].join('\n'),
    }),
    [
      `${file}:2: innerHTML takes markup as text`,
      `${file}:6: v-html in a component`,
      `${file}:8: a <style> in a component`,
    ],
  );
});

test('reads shipped source only', () => {
  const text = "box.innerHTML = '';";
  assert.deepEqual(
    problemsIn({
      'packages/framework/web/test/a.ts': text,
      'packages/framework/web/src/a.test.ts': text,
      'packages/framework/web/dist/a.js': text,
      'packages/engine/core/src/a.ts': text,
    }),
    [],
  );
});
