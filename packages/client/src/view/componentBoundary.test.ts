/**
 * @vitest-environment node
 *
 * Boundary guard (CO L38): the components own only presentation. They take the
 * client's view types (view/types.ts) and never reach the wire: no import of the
 * API service, the shared wire package, or the live-state and socket hooks.
 * Test files may build their inputs from legacy fixtures through legacy/toView.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const COMPONENTS = fileURLToPath(new URL('../components', import.meta.url));

const FORBIDDEN = [
  /services\/api['"]/,
  /['"]@c123-live-mini\/shared['"/]/,
  /hooks\/useEventLiveState['"]/,
  /hooks\/useEventWebSocket['"]/,
];

/** Module specifiers of every static import, type import and re-export of a source. */
function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const re = /(?:^|\n)\s*(?:import|export)\b[^'";]*?from\s*(['"][^'"]+['"])|import\s*\(\s*(['"][^'"]+['"])\s*\)/g;
  for (const m of source.matchAll(re)) specs.push(m[1] ?? m[2]);
  return specs;
}

const sources = readdirSync(COMPONENTS)
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
  .sort();

describe('component boundary', () => {
  it('finds the component sources', () => {
    expect(sources.length).toBeGreaterThan(0);
  });

  it.each(sources)('%s imports no wire type', (file) => {
    const specs = importSpecifiers(readFileSync(join(COMPONENTS, file), 'utf8'));
    const offending = specs.filter((s) => FORBIDDEN.some((re) => re.test(s)));
    expect(offending).toEqual([]);
  });
});
