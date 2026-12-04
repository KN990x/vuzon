import js from '@eslint/js';
import globals from 'globals';

const sharedRules = {
  'no-unused-vars': ['error', {
    argsIgnorePattern: '^_',
    caughtErrorsIgnorePattern: '^_',
  }],
  eqeqeq: ['error', 'always', { null: 'ignore' }],
  'no-var': 'error',
  'prefer-const': 'error',
};

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      'apps/selfhost-web/**',
      // TSX, linted by oxlint like the web shell.
      'packages/panel/**',
      // The hosted service and the website have their own TypeScript/oxlint/astro checks.
      'apps/cloud/**',
      'apps/site/**',
      '**/.wrangler/**',
      '**/.astro/**',
    ],
  },
  js.configs.recommended,
  {
    files: ['apps/selfhost-server/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
    rules: sharedRules,
  },
  // @vuzon/core runs in Node AND in Workers: only the globals both have (fetch, URL,
  // AbortController, timers, console…). `process` and `Buffer` read as no-undef here, which
  // is the point — core-runtime-guard checks the same thing for imports.
  {
    files: ['packages/core/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals['shared-node-browser'],
      },
    },
    rules: sharedRules,
  },
  // Its tests run under `node --test`.
  {
    files: ['packages/core/test/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  // Maintainer scripts (`scripts/*.mjs`) are Node too, and `eslint .` picks them up — without
  // their own globals every `console` and `process` reads as no-undef.
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
    rules: sharedRules,
  },
];
