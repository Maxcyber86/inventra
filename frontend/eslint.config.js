import js from '@eslint/js'
import a11y from 'eslint-plugin-jsx-a11y'
import hooks from 'eslint-plugin-react-hooks'
import ts from 'typescript-eslint'

export default ts.config(
  { ignores: ['dist', 'dev-dist', 'test-results', 'playwright-report', 'public'] },
  js.configs.recommended,
  ts.configs.recommended,
  a11y.flatConfigs.recommended,
  hooks.configs.flat['recommended-latest'],
  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'no-undef': 'off', // prüft TypeScript
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true }],
      '@typescript-eslint/no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],
      'jsx-a11y/label-has-associated-control': ['error', { controlComponents: ['Checkbox'], assert: 'either', depth: 6 }],
      // Vorgaben für den React Compiler, der hier nicht eingesetzt wird
      'react-hooks/set-state-in-effect': 'off', 'react-hooks/purity': 'off', 'react-hooks/preserve-manual-memoization': 'off',
      'jsx-a11y/no-autofocus': 'off', // Fokus gezielt in Dialogen und Eingabezeilen
    },
  },
  { files: ['tests/**'], rules: { 'react-hooks/rules-of-hooks': 'off' } },
)
