/**
 * @vitest-environment node
 *
 * The Clock rule (TEST-ARCHITECTURE §5; CLIENT-OBLIGATIONS "read time through
 * an injected Clock"), linted through the package's own ESLint config.
 */
import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const eslint = new ESLint({ cwd });

async function errors(code: string, file = 'src/store/sample.ts'): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: `${cwd}${file}` });
  return result.messages.filter((m) => m.severity === 2).map((m) => m.ruleId ?? m.message);
}

describe('clock/no-raw-time', () => {
  it.each([
    'Date.now();',
    'globalThis.Date.now();',
    'window.Date.now();',
    'new Date();',
    'new globalThis.Date();',
    'setTimeout(() => {}, 10);',
    'window.setTimeout(() => {}, 10);',
    'globalThis.setInterval(() => {}, 10);',
    'setInterval(() => {}, 10);',
    'requestAnimationFrame(() => {});',
    'window.requestAnimationFrame(() => {});',
    'performance.now();',
    'window.performance.now();',
    'globalThis.window.performance.now();',
    'const t = Date.now;',
  ])('fails on %s', async (code) => {
    expect(await errors(code)).toEqual(['clock/no-raw-time']);
  });

  it.each([
    'declare const clock: { now(): number; setTimeout(f: () => void, ms: number): unknown }; clock.now(); clock.setTimeout(() => {}, 1);',
    'new Date(0); new Date("2026-09-19"); Date.parse("2026-09-19");',
    'const o = { setTimeout() {} }; o.setTimeout();',
    'function f(setTimeout: (g: () => void) => void) { setTimeout(() => {}); }',
  ])('passes %s', async (code) => {
    expect(await errors(code)).toEqual([]);
  });

  it.each([
    'src/clock.ts',
    'src/store/sample.test.ts',
    'src/legacy/LegacyEventDetail.tsx',
    'src/hooks/useEventWebSocket.ts',
  ])('does not apply to %s', async (file) => {
    expect(await errors('Date.now(); setTimeout(() => {}, 1);', file)).toEqual([]);
  });

  it('applies to tsx', async () => {
    expect(await errors('export const A = () => <div>{Date.now()}</div>;', 'src/shell/Sample.tsx')).toEqual([
      'clock/no-raw-time',
    ]);
  });
});
