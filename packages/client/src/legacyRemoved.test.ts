/**
 * @vitest-environment node
 *
 * The client holds one path (#300). No client source reads the legacy API or
 * socket, recognises a legacy race id, imports the legacy wire package or runs
 * a timer of its own (the 15 s poll and the reconnect timer went with the
 * legacy path; time goes through the Clock). The client does not depend on the
 * legacy wire package, and the Clock lint rule exempts no source file.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import lintConfig from '../eslint.config.js';
import pkg from '../package.json';

const SRC = fileURLToPath(new URL('.', import.meta.url));

const FORBIDDEN: readonly { label: string; re: RegExp }[] = [
  { label: '/api/v1', re: /\/api\/v1/ },
  { label: 'WebSocket(', re: /\bWebSocket\s*\(/ },
  { label: '_BR1_', re: /_BR1_/ },
  { label: 'BR_RACE_ID_PATTERN', re: /\bBR_RACE_ID_PATTERN\b/ },
  { label: '@c123-live-mini/shared', re: /@c123-live-mini\/shared/ },
  { label: 'setInterval', re: /\bsetInterval\b/ },
];

const isTest = (file: string) => /\.test\.tsx?$/.test(file);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !isTest(name) ? [path] : [];
  });
}

describe('legacy client path removed', () => {
  it('no client source holds a legacy marker or a timer of its own', () => {
    const found = sources(SRC).flatMap((path) => {
      const text = readFileSync(path, 'utf8');
      return FORBIDDEN.filter(({ re }) => re.test(text)).map(({ label }) => `${relative(SRC, path)}: ${label}`);
    });
    expect(found).toEqual([]);
  });

  it('the client does not depend on the legacy wire package', () => {
    const deps = { ...pkg.dependencies, ...pkg.devDependencies } as Record<string, string>;
    expect(Object.keys(deps)).not.toContain('@c123-live-mini/shared');
  });

  it('the Clock lint rule exempts only the Clock module and the tests', () => {
    const ignores = lintConfig.flatMap((block: { ignores?: string[] }) => block.ignores ?? []);
    expect(ignores.sort()).toEqual(['src/**/*.test.ts', 'src/**/*.test.tsx', 'src/clock.ts']);
  });
});
