import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export function createBaseConfig() {
  return tseslint.config(
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
      rules: {
        '@typescript-eslint/no-explicit-any': 'error',
        '@typescript-eslint/no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
        ],
        'no-empty': ['error', { allowEmptyCatch: false }],
      },
    },
    {
      ignores: ['dist/**', '.next/**', 'node_modules/**', 'coverage/**'],
    },
  );
}
