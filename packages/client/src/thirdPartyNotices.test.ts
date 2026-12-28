/**
 * @vitest-environment node
 *
 * The built client is served to the public, so it carries the licence texts of
 * what it bundles. The notices file is served from the client's `public/`
 * folder; this test keeps it true at the next dependency change: every runtime
 * dependency of the client, with the packages those pull in, and every font
 * family the design system ships, has to be named there, and the design system
 * version it states has to be the one that is installed.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from '../package.json';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPO = join(ROOT, '..', '..');
const NOTICES = join(ROOT, 'public', 'THIRD-PARTY-NOTICES.md');
const LOCK_FILE = join(REPO, 'package-lock.json');

type LockEntry = { version: string; dependencies?: Record<string, string>; peerDependencies?: Record<string, string> };
const lock = JSON.parse(readFileSync(LOCK_FILE, 'utf8')) as {
  packages: Record<string, LockEntry>;
};

/** The lock entry a package resolves to: the client's own folder first, then the root. */
function entryOf(name: string): LockEntry {
  const entry = lock.packages[`packages/client/node_modules/${name}`] ?? lock.packages[`node_modules/${name}`];
  if (!entry) throw new Error(`${name} is not in the lock file`);
  return entry;
}

/** Runtime dependencies and the dependencies of those, as the browser bundle may carry them. */
function runtimeClosure(): string[] {
  const seen = new Set<string>();
  const visit = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const entry = entryOf(name);
    for (const dep of Object.keys({ ...entry.dependencies, ...entry.peerDependencies })) visit(dep);
  };
  Object.keys(pkg.dependencies).forEach(visit);
  return [...seen].sort();
}

describe('third-party notices of the built client', () => {
  it('exist in the client public folder, which the build copies to the served root', () => {
    expect(existsSync(NOTICES)).toBe(true);
  });

  const text = existsSync(NOTICES) ? readFileSync(NOTICES, 'utf8') : '';

  it('name every runtime dependency and what it pulls in', () => {
    const missing = runtimeClosure().filter((name) => !text.includes(name));
    expect(missing).toEqual([]);
  });

  it('state the installed version of the design system', () => {
    const { version } = entryOf('@czechcanoe/rvp-design-system');
    expect(text).toContain(`@czechcanoe/rvp-design-system ${version}`);
  });

  it('name every font family the design system ships, with the SIL Open Font License text', () => {
    const dir = join(REPO, 'node_modules', '@czechcanoe', 'rvp-design-system', 'dist', 'fonts', 'LICENSES');
    const families = readdirSync(dir).map((f) => f.replace(/^OFL-/, '').replace(/\.txt$/, '').replace(/-/g, ' '));
    expect(families.length).toBeGreaterThan(0);
    expect(families.filter((family) => !text.includes(family))).toEqual([]);
    expect(text).toContain('SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007');
  });

  it('say that the logo of the Czech canoe union is covered by neither licence', () => {
    expect(text).toMatch(/logo of the Czech canoe union/i);
  });
});
