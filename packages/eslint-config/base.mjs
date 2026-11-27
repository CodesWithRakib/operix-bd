import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * Shared ESLint flat config factory.
 * Accepts `tsconfigRootDir` so IDE language servers loading multiple workspace
 * packages in one process never fail with ambiguous TSConfig root detection.
 */
export function createBaseConfig(options = {}) {
  const { tsconfigRootDir } = options;

  return tseslint.config(
    js.configs.recommended,
    ...tseslint.configs.recommended,
    ...(tsconfigRootDir
      ? [
          {
            languageOptions: {
              parserOptions: {
                tsconfigRootDir,
              },
            },
          },
        ]
      : []),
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
