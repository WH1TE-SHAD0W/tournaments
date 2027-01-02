import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import eslintConfigPrettier from 'eslint-config-prettier/flat';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const RULES_RESTRICTED_IMPORTS = [
  'fs',
  'path',
  'http',
  'https',
  'net',
  'dns',
  'child_process',
  'process',
  'os',
  'crypto',
  'timers',
  'stream',
  'url',
];

const RULES_RESTRICTED_GLOBALS = [
  'fetch',
  'process',
  'window',
  'document',
  'localStorage',
  'sessionStorage',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'XMLHttpRequest',
  'WebSocket',
  'console',
];

export default defineConfig([
  globalIgnores([
    '**/dist/**',
    '**/node_modules/**',
    '**/routeTree.gen.ts',
    'coverage/**',
    'playwright-report/**',
    'test-results/**',
    '.agents/**',
    '.claude/**',
    '.opencode/**',
    'design/**',
  ]),
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // Pre-existing factory scripts/guards are owned by the factory (ADR 0003);
    // keep linting them for syntax/globals while suppressing 4 pre-existing ESLint 10 findings.
    files: ['factory/**/*.mjs'],
    rules: {
      '@typescript-eslint/no-unused-vars': 'off',
      'no-empty': 'off',
      'no-useless-assignment': 'off',
      'preserve-caught-error': 'off',
      '@typescript-eslint/no-unused-expressions': 'off',
      'no-regex-spaces': 'off',
    },
  },
  {
    // The factory's page checks pass functions to a browser page (Playwright's evaluate), where the DOM and
    // the helpers they put on `window` first are global (#1737).
    files: [
      'factory/scripts/{built-site,check-access,check-craft,check-media,check-return,check-upgrade,sentences,shoot}.mjs',
    ],
    languageOptions: {
      globals: {
        ...globals.browser,
        announced: 'readonly',
        placeOf: 'readonly',
        scroller: 'readonly',
        trueSizes: 'readonly',
      },
    },
  },
  {
    files: ['apps/server/**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.browser,
    },
    ...reactHooks.configs.flat['recommended-latest'],
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    ...reactRefresh.configs.vite,
  },
  {
    // TanStack Router route files export `Route = createFileRoute(...)` with local components.
    files: ['apps/web/src/routes/**/*.{ts,tsx}'],
    rules: {
      'react-refresh/only-export-components': 'off',
    },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/__tests__/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXText[value!=/^[\\s\\n]*$/]",
          message: 'Literal user-facing JSX text is prohibited; use i18n t() translation keys (I18N-001 AC2).',
        },
        {
          selector: "JSXAttribute[name.name=/^(aria-label|placeholder|title|alt)$/] > Literal[value=/.+/]",
          message: 'Literal user-facing attribute values (aria-label, placeholder, title, alt) are prohibited; use i18n t() translation keys (I18N-001 AC2).',
        },
      ],
    },
  },
  {
    files: ['packages/rules/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: RULES_RESTRICTED_IMPORTS.map((name) => ({
            name,
            message: 'packages/rules must stay pure and runtime-neutral (ADR 0005).',
          })),
          patterns: [
            {
              group: ['node:*', 'fs/*', 'timers/*', 'stream/*'],
              message: 'packages/rules must stay pure and runtime-neutral (ADR 0005).',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...RULES_RESTRICTED_GLOBALS.map((name) => ({
          name,
          message: 'packages/rules must not access side-effect or runtime globals (ADR 0005).',
        })),
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Date']",
          message:
            'packages/rules must not use new Date(); pass timestamps as arguments (ADR 0005).',
        },
        {
          selector: "CallExpression[callee.name='Date']",
          message: 'packages/rules must not call Date(); pass timestamps as arguments (ADR 0005).',
        },
        {
          selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          message:
            'packages/rules must not call Date.now(); pass timestamps as arguments (ADR 0005).',
        },
        {
          selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']",
          message:
            'packages/rules must not call Math.random(); pass a seeded generator as an argument (ADR 0005).',
        },
      ],
    },
  },
  eslintConfigPrettier,
]);
