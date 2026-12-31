import js from '@eslint/js'
import globals from 'globals'

export default [
  {
    ignores: [
      'node_modules/**',
      'vendor/**',
      'market/**',
      'docs/**',
      'skills/**',
      'presets/**',
      '**/*.json',
      '**/*.md',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-regex-spaces': 'off',
      'no-unused-vars': ['error', {
        args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true,
      }],
    },
  },
  {
    files: ['plugins/**/client.js'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    files: ['scripts/verify-browser.mjs', 'plugins/**/test/client*.mjs'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
  },
  {
    files: ['shared/terminal-text.js'],
    rules: { 'no-control-regex': 'off' },
  },
]
