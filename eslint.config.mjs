import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import hooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import prettier from 'eslint-config-prettier';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
export default defineConfig([
  globalIgnores([
    '**/node_modules/**',
    '.pnpm-store/**',
    'artifacts/**',
    '.data/**',
    'local-traces/**',
    'builds/**',
    'apps/mobile/android/**',
    '**/android/build/**',
    '**/.gradle/**',
    '**/.expo/**',
    '**/expo-env.d.ts',
    'spec/**',
    'apps/web/dist/**',

    '**/bin/**',
    '**/obj/**',
    'apps/review/dist/**',
    'apps/web/.prerender/**',
  ]),
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['**/*.{js,mjs,cjs,ts,tsx}'], languageOptions: { globals: globals.node } },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: path.dirname(fileURLToPath(import.meta.url)),
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['apps/mobile/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, __DEV__: 'readonly' } },
    plugins: { 'react-hooks': hooks },
    rules: { ...hooks.configs.recommended.rules, 'no-console': 'error' },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}', 'apps/review/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': hooks },
    rules: { ...hooks.configs.recommended.rules },
  },
  // Expo CNG/Metro/plugin entrypoints deliberately use CommonJS within the mobile package.
  { files: ['**/*.{js,cjs}'], rules: { '@typescript-eslint/no-require-imports': 'off' } },
  // node:test owns and awaits the promises returned by top-level test registrations.
  {
    files: ['tests/**/*.ts', 'apps/admin/tests/**/*.ts', 'apps/api/tests/**/*.ts'],
    rules: { '@typescript-eslint/no-floating-promises': 'off' },
  },
  prettier,
]);
