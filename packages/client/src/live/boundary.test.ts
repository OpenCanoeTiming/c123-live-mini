/**
 * @vitest-environment node
 *
 * Boundary guard of the new path (#293): nothing under src/live or src/view
 * reaches the legacy path, the legacy API service, the legacy race grouping or
 * result mapping, or the legacy wire package.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOTS = ['../live', '../view'].map((p) => fileURLToPath(new URL(p, import.meta.url)));

const FORBIDDEN = [
  /(^|\/)legacy(\/|$)/,
  /(^|\/)services\/api$/,
  /(^|\/)utils\/groupRaces$/,
  /(^|\/)utils\/mapToResultsTable$/,
  /^@c123-live-mini\/shared(\/|$)/,
];

/** Module specifiers of every static import, type import, re-export and dynamic import. */
export function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const re = /(?:^|\n)\s*(?:import|export)\b[^'";]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const m of source.matchAll(re)) specs.push(m[1] ?? m[2] ?? m[3]);
  return specs;
}

const offending = (source: string) => importSpecifiers(source).filter((s) => FORBIDDEN.some((re) => re.test(s)));

const sources = ROOTS.flatMap((root) =>
  (readdirSync(root, { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => join(root, f)),
).sort();

describe('new path boundary', () => {
  it('finds the containers and the selectors', () => {
    const names = sources.map((s) => s.split('/').slice(-2).join('/'));
    expect(names).toEqual(
      expect.arrayContaining([
        'live/LiveEventDetail.tsx',
        'live/LiveEventList.tsx',
        'live/useEventView.ts',
        'view/navigation.ts',
        'view/labels.ts',
        'view/calendar.ts',
        'view/programme.ts',
        'view/selectEventView.ts',
        'view/livePolicy.ts',
        'view/results.ts',
        'view/runDetail.ts',
        'view/startlist.ts',
      ]),
    );
  });

  it('flags every forbidden import', () => {
    const sample = [
      "import { LegacyEventList } from '../legacy/LegacyEventList';",
      "import type { EventDetail } from '../services/api';",
      "import { groupRaces } from '../utils/groupRaces';",
      "export { toResultRows } from '../utils/mapToResultsTable';",
      "import type { WsMessage } from '@c123-live-mini/shared';",
      "const m = import('../legacy/toView');",
    ].join('\n');
    expect(offending(sample)).toHaveLength(6);
    expect(offending("import { createPublicApi } from '../transport/api';")).toEqual([]);
  });

  it.each(sources)('%s imports nothing of the legacy path', (file) => {
    expect(offending(readFileSync(file, 'utf8'))).toEqual([]);
  });
});
