import { defineConfig, globalIgnores } from 'eslint/config'
import js from '@eslint/js'
import css from '@eslint/css'
import json from '@eslint/json'
import markdown from '@eslint/markdown'
import htmlParser from '@html-eslint/parser'
import html from '@html-eslint/eslint-plugin'
import yaml from 'eslint-plugin-yml'
import globals from 'globals'
import ts from 'typescript-eslint'

export default defineConfig([
  globalIgnores([
    '**/dist/**',
    '**/artifacts/**',
    '**/.pw-browsers/**',
    '**/playwright-report/**',
    '**/test-results/**',
    '**/package-lock.json',
    '**/pnpm-lock.yaml',
  ]),
  {
    files: ['**/*.{js,mjs,cjs}'],
    extends: [js.configs.recommended],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  { files: ['**/*.{ts,tsx}'], extends: [ts.configs.recommended] },
  { files: ['**/*.json'], language: 'json/json', extends: [json.configs.recommended] },
  { files: ['**/*.css'], language: 'css/css', extends: [css.configs.recommended] },
  {
    files: ['**/*.html'],
    extends: [html.configs.recommended],
    languageOptions: { parser: htmlParser },
    rules: {
      // Prettier owns whitespace, indentation and line breaks.
      'html/indent': 'off',
      'html/require-closing-tags': ['error', { selfClosing: 'always' }],
      'html/attrs-newline': 'off',
      'html/element-newline': 'off',
      'html/no-extra-spacing-tags': 'off',
    },
  },
  markdown.configs.recommended,
  yaml.configs.recommended,
])
