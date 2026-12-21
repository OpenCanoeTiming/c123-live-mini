/**
 * @vitest-environment node
 *
 * Repository guards of the client (#302), each a CLIENT-OBLIGATIONS row proved by
 * absence: the test fails if the code returns.
 *  - Common L25: no interpretation logic from another repository; of the
 *    ecosystem only the pinned contract package, as types and data.
 *  - Rendering clients L120: the Clock lint rule covers the whole client.
 *  - L124: the client animates nothing of its own (no `@keyframes`, no smooth
 *    scroll); what animates is the design system's.
 *  - L132: no mock server and no bespoke fixture loader.
 *  - L133: no tier-1 test.
 *  - L123: a fake `Clock` in tests, never a global fake-timer patch.
 *  - live-mini-client L333: nothing of the on-site-only message kinds.
 *  - #372: every text the public site shows comes from the message catalogue.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import lintConfig from '../eslint.config.js';
import { cs } from './i18n/cs';
import pkg from '../package.json';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');

function walk(dir: string, re: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path, re);
    return re.test(name) ? [path] : [];
  });
}

const CODE = [
  ...walk(SRC, /\.(ts|tsx|js|mjs)$/),
  ...walk(join(ROOT, 'eslint'), /\.(ts|js|mjs)$/),
  ...['vite.config.ts', 'vitest.config.ts', 'eslint.config.js'].map((f) => join(ROOT, f)).filter(existsSync),
].sort();
const STYLES = [...walk(SRC, /\.css$/), join(ROOT, 'index.html')].sort();

type Import = { spec: string; typeOnly: boolean };

/** Every static import, type import, re-export, dynamic import and `require` of a source. */
export function importsOf(source: string): Import[] {
  const out: Import[] = [];
  const re =
    /(?:^|\n)\s*(import|export)(\s+type\b)?[^'";]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\brequire(?:\.resolve)?\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const m of source.matchAll(re)) {
    if (m[3] !== undefined) out.push({ spec: m[3], typeOnly: m[2] !== undefined });
    else out.push({ spec: (m[4] ?? m[5] ?? m[6]) as string, typeOnly: false });
  }
  return out;
}

const CONTRACT = '@opencanoetiming/c123-contract';

/** L25: what an import may reach: inside this package, or the contract package as types and data. */
export function foreignImport(file: string, { spec, typeOnly }: Import): string | undefined {
  if (spec.startsWith('.')) {
    const target = resolve(dirname(file), spec);
    return target === ROOT.replace(/\/$/, '') || target.startsWith(ROOT) ? undefined : `${spec} leaves the package`;
  }
  if (/(^|\/)c123-(server|scoreboard|penalty-check|xml-tools)(\/|$)/.test(spec)) return `${spec} names another repository`;
  if (spec.startsWith('@opencanoetiming/')) {
    if (spec === CONTRACT) return typeOnly ? undefined : `${spec} imported as a value`;
    if (spec === `${CONTRACT}/package.json` || spec.startsWith(`${CONTRACT}/schemas/`)) return undefined;
    return `${spec} is not the contract's types or data`;
  }
  return undefined;
}

/** L133: the tier-1 vectors of the contract package are the server tiers' tests. */
export function tier1Import({ spec }: Import): boolean {
  return spec.startsWith(`${CONTRACT}/vectors`) || /tier1-conformance/.test(spec);
}

/** L132: a server to talk to instead of the transport's injected `fetch` and `EventSource`. */
const MOCK_SERVER_SPECS = /^(ws|mock-socket|msw|msw\/.+|jest-websocket-mock|vitest-websocket-mock|mock-socket\/.+|express|fastify|node:http|http|node:https|https|node:net|net)$/;
const MOCK_SERVER_TEXT = [/\bnew\s+WebSocketServer\b/, /\bcreateServer\s*\(/, /\bsetupServer\s*\(/];

export function mockServer(source: string): string[] {
  return [
    ...importsOf(source).filter(({ spec }) => MOCK_SERVER_SPECS.test(spec)).map(({ spec }) => spec),
    ...MOCK_SERVER_TEXT.filter((re) => re.test(source)).map((re) => re.source),
  ];
}

/**
 * L132: a fixture reaches a test only as a JSON module of `fixture/fixtures`, read by the
 * harness; nothing reads a fixture or a recording from disk.
 */
export function fixtureLoader(file: string, source: string): string[] {
  const json = importsOf(source)
    .map(({ spec }) => spec)
    .filter((spec) => spec.endsWith('.json'))
    .filter((spec) => !(spec.startsWith('.') && resolve(dirname(file), spec).startsWith(join(SRC, 'fixture', 'fixtures') + sep)))
    .filter((spec) => !/(^|\/)package\.json$/.test(spec));
  const disk = [...source.matchAll(/\b(?:readFileSync|readFile|readdirSync|readdir|createReadStream)\s*\(([^)]*)\)/g)]
    .map((m) => m[1])
    .filter((arg) => /fixture|recording|\.jsonl?\b|\.xml\b|\.c123\b/i.test(arg) && !/package\.json/.test(arg));
  return [...json, ...disk];
}

/** L124: compositor-driven animation of the client's own. */
const OWN_ANIMATION = [/@keyframes\b/, /scroll-behavior\s*:\s*smooth/, /behavior\s*:\s*['"]smooth['"]/];

export function ownAnimation(source: string): string[] {
  return OWN_ANIMATION.filter((re) => re.test(source)).map((re) => re.source);
}

/** L123: a global fake-timer patch instead of the test `Clock`. */
const TIMER_PATCH = [/\b(vi|jest)\.useFakeTimers\b/, /\b(vi|jest)\.advanceTimers\w*\b/, /@sinonjs\/fake-timers/];

export function timerPatch(source: string): string[] {
  return TIMER_PATCH.filter((re) => re.test(source)).map((re) => re.source);
}

/** L333: the message kinds the live tier never carries. */
const ONSITE_ONLY = /['"`](write\.updated|sources\.updated|check\.updated|flag\.updated|event\.changed|diagnostics\.updated)['"`]|\banomalies\b/;

const rel = (file: string) => relative(ROOT, file);
const isTest = (file: string) => /\.test\.tsx?$/.test(file);
const read = (file: string) => readFileSync(file, 'utf8');
/** This file names what it forbids; it is checked by its own samples below. */
const SELF = fileURLToPath(import.meta.url);
const checked = CODE.filter((f) => f !== SELF);

describe('repository guards of the client', () => {
  it('reads the client: sources, tests, styles', () => {
    expect(checked.some((f) => rel(f) === join('src', 'App.tsx'))).toBe(true);
    expect(checked.some(isTest)).toBe(true);
    expect(STYLES.some((f) => f.endsWith('.module.css'))).toBe(true);
  });

  describe('L25: no interpretation logic from another repository', () => {
    it('flags every foreign import', () => {
      const file = join(SRC, 'view', 'x.ts');
      const sample = [
        "import { merge } from '../../../../c123-server/src/core/merge';",
        "import { rank } from 'c123-server/src/core/rank';",
        "import { detectFinish } from '@opencanoetiming/c123-scoreboard';",
        "import { CONTRACT_VERSION } from '@opencanoetiming/c123-contract';",
        "import vectors from '@opencanoetiming/c123-contract/vectors/tier1-conformance.json';",
        "const m = require('../../../c123-penalty-check/src/fixtures');",
      ].join('\n');
      expect(importsOf(sample).map((i) => foreignImport(file, i)).filter(Boolean)).toHaveLength(6);
      const allowed = [
        "import type { PublicStanding } from '@opencanoetiming/c123-contract';",
        "import contractPackage from '@opencanoetiming/c123-contract/package.json';",
        "import { createBrowserClock } from '@czechcanoe/rvp-design-system';",
        "import { toView } from '../store/eventStore';",
        "import pkg from '../../package.json';",
      ].join('\n');
      expect(importsOf(allowed).map((i) => foreignImport(file, i)).filter(Boolean)).toEqual([]);
    });

    it('no client file imports from another repository', () => {
      const found = checked.flatMap((file) =>
        importsOf(read(file)).flatMap((i) => {
          const why = foreignImport(file, i);
          return why ? [`${rel(file)}: ${why}`] : [];
        }),
      );
      expect(found).toEqual([]);
    });

    it('no dependency is taken from another repository by path or git', () => {
      const deps = { ...pkg.dependencies, ...pkg.devDependencies } as Record<string, string>;
      const byPath = Object.entries(deps).filter(([, v]) => /^(file:|link:|git\+|git:|github:|https?:)/.test(v));
      expect(byPath).toEqual([]);
      expect(Object.keys(deps).filter((d) => d.startsWith('@opencanoetiming/'))).toEqual([CONTRACT]);
    });
  });

  describe('L133: no tier-1 test', () => {
    it('flags the tier-1 vectors', () => {
      expect(tier1Import({ spec: `${CONTRACT}/vectors/tier1-conformance.json`, typeOnly: false })).toBe(true);
      expect(tier1Import({ spec: `${CONTRACT}/package.json`, typeOnly: false })).toBe(false);
    });

    it('no client file reads the tier-1 vectors and no test is a vector runner', () => {
      const found = checked.flatMap((file) => [
        ...importsOf(read(file)).filter(tier1Import).map(({ spec }) => `${rel(file)}: ${spec}`),
        ...(/\.vectors\.test\.tsx?$/.test(file) || /tier1-conformance/.test(read(file)) ? [rel(file)] : []),
      ]);
      expect(found).toEqual([]);
    });
  });

  describe('L132: no mock server and no bespoke fixture loader', () => {
    it('flags a mock server and a loader', () => {
      expect(mockServer("import { WebSocketServer } from 'ws';\nconst s = new WebSocketServer({ port: 1 });")).toHaveLength(2);
      expect(mockServer("import { setupServer } from 'msw/node';\nsetupServer();")).toHaveLength(2);
      expect(mockServer("import http from 'node:http';\nhttp.createServer(() => {});")).toHaveLength(2);
      const file = join(SRC, 'view', 'x.test.ts');
      expect(fixtureLoader(file, "const f = JSON.parse(readFileSync(join(dir, 'fixtures', name), 'utf8'));")).toHaveLength(1);
      expect(fixtureLoader(file, "import rec from '../../recordings/2026-04-18.json';")).toHaveLength(1);
      expect(fixtureLoader(file, "import twoDay from '../fixture/fixtures/slalom-two-day-two-classes.json';")).toEqual([]);
      expect(fixtureLoader(file, "const own = readJson(join(here, '../../package.json'));")).toEqual([]);
    });

    it('no client file starts a server or reads a fixture from disk', () => {
      const found = checked.flatMap((file) => {
        const source = read(file);
        return [...mockServer(source), ...fixtureLoader(file, source)].map((what) => `${rel(file)}: ${what}`);
      });
      expect(found).toEqual([]);
    });
  });

  describe('L120: the Clock lint rule covers the whole client', () => {
    type Block = { files?: string[]; ignores?: string[]; rules?: Record<string, unknown> };
    const blocks = lintConfig as Block[];

    it('lints all of src with the rule on every TypeScript source', () => {
      expect(pkg.scripts.lint).toBe('eslint src');
      const rule = blocks.find((b) => b.rules?.['clock/no-raw-time'] === 'error');
      expect(rule?.files?.sort()).toEqual(['src/**/*.ts', 'src/**/*.tsx']);
      const ignores = blocks.flatMap((b) => b.ignores ?? []).sort();
      expect(ignores).toEqual(['src/**/*.test.ts', 'src/**/*.test.tsx', 'src/clock.ts']);
    });

    it('no client source turns the rule off inline', () => {
      const found = checked
        .filter((f) => f.startsWith(SRC) && !isTest(f))
        .filter((f) => /eslint-disable/.test(read(f)))
        .map(rel);
      expect(found).toEqual([]);
    });
  });

  describe('L124: no animation of the client\'s own', () => {
    it('flags keyframes and smooth scrolling', () => {
      expect(ownAnimation('@keyframes pulse { from { opacity: 0 } }')).toHaveLength(1);
      expect(ownAnimation('html { scroll-behavior: smooth; }')).toHaveLength(1);
      expect(ownAnimation("el.scrollIntoView({ behavior: 'smooth' });")).toHaveLength(1);
      expect(ownAnimation("window.scrollTo({ top: 0, behavior: 'smooth' });")).toHaveLength(1);
      expect(ownAnimation("el.scrollIntoView({ block: 'nearest' });")).toEqual([]);
    });

    it('no style, page or source of the client animates', () => {
      const found = [...STYLES, ...checked].flatMap((file) => ownAnimation(read(file)).map((what) => `${rel(file)}: ${what}`));
      expect(found).toEqual([]);
    });
  });
  describe('L123: a fake Clock in tests, never a global fake-timer patch', () => {
    it('flags a fake-timer patch', () => {
      expect(timerPatch('vi.useFakeTimers();\nvi.advanceTimersByTime(3000);')).toHaveLength(2);
      expect(timerPatch("import FakeTimers from '@sinonjs/fake-timers';")).toHaveLength(1);
      expect(timerPatch('const clock = createTestClock(0);\nclock.advance(3000);')).toEqual([]);
    });

    it('no client test patches the timers', () => {
      const found = checked.filter(isTest).flatMap((file) => timerPatch(read(file)).map((what) => `${rel(file)}: ${what}`));
      expect(found).toEqual([]);
    });
  });

  describe('L333: nothing of the on-site-only kinds', () => {
    it('flags an on-site-only message type and anomalies', () => {
      expect(ONSITE_ONLY.test("case 'diagnostics.updated':")).toBe(true);
      expect(ONSITE_ONLY.test("if (m.type === 'write.updated')")).toBe(true);
      expect(ONSITE_ONLY.test('standing.anomalies.map(show)')).toBe(true);
      expect(ONSITE_ONLY.test("case 'standing.updated':")).toBe(false);
    });

    it('no client source reads one', () => {
      const found = checked.filter((f) => !isTest(f) && f.startsWith(SRC)).filter((f) => ONSITE_ONLY.test(read(f))).map(rel);
      expect(found).toEqual([]);
    });
  });
});

/**
 * #372: the texts of the public site live in the catalogue (`i18n/cs.ts`), nowhere else. A string
 * literal, a template's text or a JSX text with a Czech letter, or one that is a text of the
 * catalogue, is a text left in the code.
 */
const CZECH_LETTER = /[áčďéěíňóřšťúůýžÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]/;

/** The texts of the code of one file: string literals, the static parts of templates, JSX texts. */
export function codeTexts(source: string): string[] {
  const file = ts.createSourceFile('x.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) out.push(node.text);
    else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) out.push(node.text);
    else if (ts.isJsxText(node)) out.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out.map((t) => t.trim()).filter((t) => t !== '');
}

/** The texts of the catalogue: every value, and every value cut at its placeholders. */
const CATALOGUE_TEXTS: ReadonlySet<string> = new Set(
  Object.values(cs)
    .flatMap((m) => (typeof m === 'string' ? [m] : Object.values(m)))
    .flatMap((v) => [v, ...v.split(/\{\w+\}/)])
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && /\p{L}/u.test(t)),
);

/** The texts of a source that belong in the catalogue. */
export function untranslated(source: string): string[] {
  return codeTexts(source).filter((t) => CZECH_LETTER.test(t) || CATALOGUE_TEXTS.has(t));
}

/** What the guard reads: the code of the public client, but for the catalogue itself and the admin page. */
const PUBLIC = checked.filter((f) => f.startsWith(SRC) && !isTest(f)).filter((f) => !/^(i18n|admin)$/.test(rel(f).split(sep)[1] ?? ''));

describe('#372: every text of the public site comes from the catalogue', () => {
  it('flags a Czech literal, a text of the catalogue and a JSX text', () => {
    expect(untranslated("const a = 'Závod nenalezen';")).toEqual(['Závod nenalezen']);
    expect(untranslated('const a = `${n} závodů`;')).toEqual(['závodů']);
    expect(untranslated("const a = <Button label=\"Program\" />;")).toEqual(['Program']);
    expect(untranslated('const a = <p>Powered by c123-live-mini v{v}</p>;')).toEqual(['Powered by c123-live-mini v']);
    expect(untranslated("const a = { title: 'Vše' };")).toEqual(['Vše']);
  });

  it('leaves identifiers, ids, marks and the texts of the data alone', () => {
    expect(untranslated("const a = ['results', 'time-trial', 'DNS', 'live-favourites:', '#/events/', '—', ' · '];")).toEqual([]);
    expect(untranslated('// Závod nenalezen\nconst a = 1; /* Výsledky */')).toEqual([]);
    expect(untranslated("const a = <div className={styles.row}>{name}</div>;")).toEqual([]);
  });

  it('reads every directory of the client but the catalogue and the admin page', () => {
    const dirs = new Set(PUBLIC.map((f) => rel(f).split(sep)[1]).filter((d) => !d?.includes('.')));
    // `contract` holds one test and no code.
    const all = readdirSync(SRC).filter((d) => statSync(join(SRC, d)).isDirectory() && !['i18n', 'admin', 'contract'].includes(d));
    expect([...dirs].sort()).toEqual(all.sort());
    expect(PUBLIC.map(rel)).toEqual(expect.arrayContaining([join('src', 'view', 'labels.ts'), join('src', 'shell', 'EventDetailView.tsx'), join('src', 'components', 'ResultList.tsx'), join('src', 'App.tsx')]));
  });

  it('no file of the public client holds a text of its own', () => {
    const found = PUBLIC.flatMap((file) => untranslated(read(file)).map((t) => `${rel(file)}: ${t}`));
    expect(found).toEqual([]);
  });
});
