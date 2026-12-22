/**
 * @vitest-environment node
 *
 * The public bundle does not carry the admin page: the page is one lazy chunk, and the entry
 * chunk, with everything it imports statically, holds none of its code. Asserted on a build's manifest;
 * the build is made here, into a temporary directory, so the test needs no earlier `npm run build`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
type Chunk = { file: string; src?: string; isEntry?: boolean; isDynamicEntry?: boolean; imports?: string[]; dynamicImports?: string[] };

const readText = (path: string): string => readFileSync(path, 'utf8');
let out = '';
let manifest: Record<string, Chunk> = {};

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'live-admin-bundle-'));
  await build({ root: ROOT, logLevel: 'silent', build: { outDir: out, emptyOutDir: true, manifest: true } });
  manifest = JSON.parse(readText(join(out, '.vite', 'manifest.json')));
}, 300_000);

afterAll(() => {
  if (out) rmSync(out, { recursive: true, force: true });
});

describe('the public bundle', () => {
  it('loads the admin page as its own chunk, on demand', () => {
    const entry = Object.values(manifest).find((c) => c.isEntry);
    const admin = Object.values(manifest).find((c) => c.src?.startsWith('src/admin/'));
    expect(entry).toBeDefined();
    expect(admin?.isDynamicEntry).toBe(true);
    expect(entry?.dynamicImports?.some((k) => manifest[k]?.src?.startsWith('src/admin/'))).toBe(true);
  });

  it("carries React's production build, whatever NODE_ENV the build runs under", () => {
    // The development build of React draws the page about twice as slowly; it names the frame
    // of its component stack, the production build does not.
    const entry = Object.values(manifest).find((c) => c.isEntry) as Chunk;
    const code = readText(join(out, entry.file));
    expect(code).not.toContain('react-stack-top-frame');
    // The JSX of the page is compiled for the same build of React: the development form of it
    // calls a function the production build does not have, and the page does not start.
    expect(code).not.toContain('jsxDEV');
  });

  it('has none of the admin code in the entry chunk or in what it imports statically', () => {
    const entry = Object.entries(manifest).find(([, c]) => c.isEntry);
    expect(entry).toBeDefined();
    const seen = new Set<string>();
    const visit = (key: string): void => {
      if (seen.has(key)) return;
      seen.add(key);
      for (const next of manifest[key]?.imports ?? []) visit(next);
    };
    visit((entry as [string, Chunk])[0]);
    const files = [...seen].map((k) => manifest[k] as Chunk);
    expect(files.filter((c) => c.src?.startsWith('src/admin/'))).toEqual([]);
    for (const chunk of files) expect(readText(join(out, chunk.file))).not.toContain('X-Master-Key');
  });
});
