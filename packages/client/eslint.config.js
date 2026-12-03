import tsParser from '@typescript-eslint/parser';
import noRawTime from './eslint/no-raw-time.js';

/**
 * The client's lint: the Clock rule only (c123 TEST-ARCHITECTURE §5).
 * Outside it: the Clock module itself, tests, and the frozen legacy files
 * that still run their own timers until they are deleted.
 */
export default [
  {
    ignores: [
      'src/clock.ts',
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      'src/legacy/LegacyEventDetail.tsx',
      'src/hooks/useEventWebSocket.ts',
    ],
  },
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } } },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    plugins: { clock: { rules: { 'no-raw-time': noRawTime } } },
    rules: { 'clock/no-raw-time': 'error' },
  },
];
