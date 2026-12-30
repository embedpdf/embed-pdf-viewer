const path = require('node:path');

const eslintPluginPrettier = require('eslint-plugin-prettier');
const js = require('@eslint/js');
const ts = require('@typescript-eslint/eslint-plugin');
const tsParser = require('@typescript-eslint/parser');
const importPlugin = require('eslint-plugin-import');
const nextPlugin = require('@next/eslint-plugin-next');

/**
 * What plugins and the *-core packages may not reach for in the environment.
 * Time comes from the host, through the context (`ctx.clock`), so the kernel
 * owns its lifetime and tests can step it; the DOM lives in `@embedpdf/web`.
 */
const hostOnlyGlobals = [
  ...[
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'requestIdleCallback',
    'cancelIdleCallback',
  ].map((name) => ({
    name,
    message:
      'Time comes from the host: use ctx.clock (after, nextFrame) — see docs/conventions/plugins.md.',
  })),
  ...['window', 'document', 'navigator'].map((name) => ({
    name,
    message:
      'Plugins and cores stay DOM-free: browser code lives in @embedpdf/web (in the CloudPDF tree, @cloudpdf/web).',
  })),
];

/** Every plugin's source, in both trees' `plugin/` groups (docs/conventions/packages.md). */
const pluginSources = ['{packages,cloudpdf}/plugin/*/src/**/*.ts'];

/** @type {import("eslint").Linter.FlatConfig[]} */
module.exports = [
  {
    // Framework samples are compiled by their dedicated tsconfig files in the
    // website check:samples script, not the root type-aware ESLint project.
    // The standard and last-resort fonts' data is generated (core-fonts' generate script), and
    // so are the joining types (core-text's).
    ignores: [
      'node_modules',
      'dist',
      'build',
      '.turbo',
      'website/src/samples/**',
      'packages/core/fonts/src/**/*.generated.ts',
      'packages/core/text/src/joining.generated.ts',
    ],
  },
  {
    plugins: {
      '@next/next': nextPlugin,
    },
  },
  js.configs.recommended,
  {
    files: ['**/types.ts', '**/types/*.ts', '**/*.d.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': 'off',
      'no-unused-vars': 'off',
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        project: './tsconfig.json',
      },
    },
    plugins: {
      '@typescript-eslint': ts,
      prettier: eslintPluginPrettier,
      import: importPlugin,
    },
    rules: {
      'prettier/prettier': 'error',
      'no-undef': 'off',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
        },
      ],
      'import/order': [
        'warn',
        {
          groups: ['builtin', 'external', 'internal', ['parent', 'sibling', 'index']],
          'newlines-between': 'always',
          alphabetize: { order: 'asc', caseInsensitive: true },
        },
      ],
      'spaced-comment': ['error', 'always', { markers: ['/'] }],
    },
  },
  {
    // Plugin sources stay readable one file at a time: a concern is a folder,
    // a file is one area of it. Types-only entries and tests are exempt.
    files: pluginSources,
    ignores: ['**/contract.ts', '**/host-contract.ts', '**/*.test.ts'],
    rules: {
      'max-lines': ['warn', { max: 400, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    // Names say what a value is (docs/conventions/naming.md): no single
    // letters beyond loop counters, coordinates, ignored parameters and the
    // translate function, and none of the abbreviations the glossary retires.
    files: [
      'packages/{core,plugin,framework,viewer}/*/src/**/*.{ts,tsx}',
      'packages/framework/angular/*/src/**/*.ts',
      'cloudpdf/{plugin,framework}/*/src/**/*.ts',
    ],
    rules: {
      'id-length': [
        'error',
        {
          min: 2,
          properties: 'never',
          exceptions: ['i', 'j', 'x', 'y', '_', 't'],
          exceptionPatterns: ['^[TKV]$'],
        },
      ],
      'id-denylist': [
        'error',
        'pon',
        'pons',
        'opts',
        'cfg',
        'err',
        'evt',
        'ev',
        'prev',
        'cur',
        'idx',
        'res',
        'req',
        'cb',
        'tmp',
        'cap',
        'def',
        'sel',
        'ptr',
        'pts',
        'bin',
        'el',
        'msg',
        'annot',
        'geom',
        'rawCtx',
      ],
    },
  },
  {
    // A PDF transform matrix is `[a b c d e f]` in the specification; the
    // matrix helpers keep those entry names so the math reads like the spec.
    files: ['packages/core/geometry/src/index.ts'],
    rules: {
      'id-length': [
        'error',
        {
          min: 2,
          properties: 'never',
          exceptions: ['i', 'j', 'x', 'y', '_', 't', 'a', 'b', 'c', 'd', 'e', 'f'],
          exceptionPatterns: ['^[TKV]$'],
        },
      ],
    },
  },
  {
    // Plugins, the kernel and the pure cores never touch the environment's
    // timers or the DOM. `clock.ts` is the kernel's one door to timers.
    files: [...pluginSources, 'packages/core/*/src/**/*.ts'],
    ignores: ['packages/core/main/src/clock.ts'],
    rules: {
      'no-restricted-globals': ['error', ...hostOnlyGlobals],
    },
  },
  {
    // Inside a plugin, events and write queues come from the context, so the
    // kernel owns their lifetime (docs/conventions/plugins.md).
    files: pluginSources,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@embedpdf/core',
              importNames: ['createEventHook', 'createSerialQueue'],
              message: 'Use ctx.events.source() / ctx.serialQueue() inside plugins.',
            },
          ],
        },
      ],
    },
  },
  {
    // The ready-made viewer opens links, and saves and picks files, through the kernel's platform,
    // so an app's `openUri`, `saveFile` and `pickFile` get every one
    // (docs/conventions/viewer-doors.md). Its index only hands the browser's own ways on, for what
    // an app's leaves to them.
    files: ['packages/viewer/chrome/src/**/*.{ts,tsx}'],
    ignores: ['packages/viewer/chrome/src/index.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['@embedpdf/web', '@embedpdf/react/runtime'].map((name) => ({
            name,
            importNames: ['openExternalUri', 'saveFile', 'pickFile', 'pickImageFile'],
            message:
              'Use PlatformToken, so an app that gives its own `openUri`, `saveFile` or `pickFile` gets it.',
          })),
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'JSXAttribute[name.name="type"] > Literal[value="file"]',
          message: 'Use PlatformToken, so an app that gives its own `pickFile` gets it.',
        },
      ],
    },
  },
  {
    // The two-door invariant, enforced (docs/conventions/packages.md and
    // packages/viewer/*/src/component.*).
    //
    // A framework wrapper's shared modules must stay engine-blind: the local
    // PDFium engine enters a consumer's bundle through a runtime import of the
    // `.` door, and if that import sits in a module both doors share then both
    // carry it and the cloud build's "no wasm" promise is silently gone. Types
    // are free — they vanish at compile time — so the boundary is exactly
    // `import type`. Only the door entries import the viewer itself.
    files: [
      'packages/viewer/{react,vue,svelte}/src/**/*.{ts,tsx}',
      'packages/viewer/angular/component/src/**/*.ts',
    ],
    ignores: ['packages/viewer/*/src/index.ts', 'packages/viewer/*/src/core.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@embedpdf/viewer', '@embedpdf/viewer/*'],
              allowTypeImports: true,
              message:
                'component modules must stay engine-blind: use `import type` here, and put the ' +
                'side-effect import in the door entries (src/index.ts = local engine, ' +
                'src/core.ts = engine-agnostic). A runtime import here welds PDFium into both doors.',
            },
          ],
        },
      ],
    },
  },
  {
    // The CloudPDF tree renders server-side by definition — "no wasm in your
    // bundle" is the product — so it must never reach for the local-engine
    // door. `@embedpdf/viewer` and `@embedpdf/viewer-<fw>` bundle PDFium;
    // their `/core` subpaths do not. A regex names the bare packages only: a
    // glob pattern also matches every path under a package, `/core` included.
    files: ['cloudpdf/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^@embedpdf/viewer(-[a-z]+)?$',
              message:
                'the cloud tree must not bundle the local PDFium engine: import the ' +
                "engine-agnostic door (`@embedpdf/viewer/core`) and the wrappers' door-blind " +
                'parts (`@embedpdf/viewer-react/component`, …), and register the cloud engine.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['website/**/*.{js,jsx,ts,tsx}'],
    settings: {
      next: {
        rootDir: path.join(__dirname, 'website'),
      },
    },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
    },
  },
];
