/**
 * @vitest-environment node
 *
 * Boundary guard of the page shells (#282): a shell is presentational, props only.
 * It takes one view object and callbacks; it reaches neither the legacy path nor
 * the wire, and holds no fetch, socket, stream or timer of its own. The legacy
 * containers (src/legacy) do all of that and render the shells.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHELL = fileURLToPath(new URL('.', import.meta.url));

/** Module specifiers a shell must not import. */
const FORBIDDEN_IMPORTS = [
  /(^|\/)legacy(\/|$)/,
  /(^|\/)hooks\/useEvent/,
  /(^|\/)services\//,
  /^@c123-live-mini\/shared(\/|$)/,
];

/** Calls a shell must not make. */
const FORBIDDEN_CALLS = [
  /\bfetch\s*\(/,
  /\bWebSocket\b/,
  /\bEventSource\b/,
  /\bsetTimeout\s*\(/,
  /\bsetInterval\s*\(/,
];

/** Module specifiers of every static import, type import, re-export and dynamic import. */
function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const re = /(?:^|\n)\s*(?:import|export)\b[^'";]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const m of source.matchAll(re)) specs.push(m[1] ?? m[2] ?? m[3]);
  return specs;
}

/** Source without comments, so a doc comment naming a call is no violation. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function violations(source: string): string[] {
  const imports = importSpecifiers(source).filter((s) => FORBIDDEN_IMPORTS.some((re) => re.test(s)));
  const code = withoutComments(source);
  const calls = FORBIDDEN_CALLS.filter((re) => re.test(code)).map((re) => re.source);
  return [...imports, ...calls];
}

const sources = (readdirSync(SHELL, { recursive: true }) as string[])
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
  .sort();

describe('shell boundary', () => {
  it('finds both page shells', () => {
    expect(sources).toEqual(expect.arrayContaining(['EventDetailView.tsx', 'EventListView.tsx']));
  });

  it('flags every forbidden import and call', () => {
    const sample = [
      "import { LegacyEventList } from '../legacy/LegacyEventList';",
      "import { useEventLiveState } from '../hooks/useEventLiveState';",
      "import type { EventDetail } from '../services/api';",
      "import type { WsMessage } from '@c123-live-mini/shared';",
      'fetch(url); new WebSocket(url); new EventSource(url);',
      'setTimeout(tick, 1); setInterval(tick, 1);',
    ].join('\n');
    expect(violations(sample)).toHaveLength(9);
  });

  it.each(sources)('%s reaches no legacy path, wire, socket or timer', (file) => {
    expect(violations(readFileSync(join(SHELL, file), 'utf8'))).toEqual([]);
  });
});
