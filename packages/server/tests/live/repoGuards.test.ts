import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Repository guards of the server, CLIENT-OBLIGATIONS rows proved by absence: the test
// fails if the code returns.
//  - Common L25: no interpretation logic from another repository; of the ecosystem only the
//    pinned contract package, as types and data (its schemas and the tier-1 vectors).
//  - live-mini-server L242 (with the guard that the legacy line is gone): the live folder imports nothing that parses XML
//    or ranks; it reaches only its own modules, the database layer, Node and an allowlist of
//    packages, none of which parses XML or ranks.
//  - live-mini-server L302: the live folder never names a message kind the public stream does
//    not carry (write.updated, sources.updated, check.updated, flag.updated, event.changed,
//    diagnostics.updated).

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SRC = join(ROOT, 'src')
const LIVE = join(SRC, 'live')

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return walk(path)
    return /\.(ts|mts|js|mjs)$/.test(name) ? [path] : []
  })
}

const SELF = fileURLToPath(import.meta.url)
const CODE = [...walk(SRC), ...walk(join(ROOT, 'tests'))].filter((f) => f !== SELF).sort()
const read = (file: string) => readFileSync(file, 'utf8')
const rel = (file: string) => relative(ROOT, file)

type Import = { spec: string; typeOnly: boolean }

/** Every static import, type import, re-export, dynamic import and `require` of a source. */
export function importsOf(source: string): Import[] {
  const out: Import[] = []
  const re =
    /(?:^|\n)\s*(import|export)(\s+type\b)?[^'";]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\brequire(?:\.resolve)?\s*\(\s*[`'"]([^`'"$]+)/g
  for (const m of source.matchAll(re)) {
    if (m[3] !== undefined) out.push({ spec: m[3], typeOnly: m[2] !== undefined })
    else out.push({ spec: (m[4] ?? m[5] ?? m[6]) as string, typeOnly: false })
  }
  return out
}

const CONTRACT = '@opencanoetiming/c123-contract'

/** L25: an import stays inside this package, or reaches the contract package as types and data. */
export function foreignImport(file: string, { spec, typeOnly }: Import): string | undefined {
  if (spec.startsWith('.')) {
    const target = resolve(dirname(file), spec)
    return target.startsWith(ROOT) ? undefined : `${spec} leaves the package`
  }
  if (/(^|\/)c123-(server|scoreboard|penalty-check|xml-tools)(\/|$)/.test(spec)) return `${spec} names another repository`
  if (spec.startsWith('@opencanoetiming/')) {
    if (spec === CONTRACT) return typeOnly ? undefined : `${spec} imported as a value`
    if (spec === `${CONTRACT}/` || /^@opencanoetiming\/c123-contract\/(package\.json|schemas\/|vectors\/)/.test(spec)) return undefined
    return `${spec} is not the contract's types or data`
  }
  return undefined
}

/** What the live folder may import besides its own modules and the database layer. */
const LIVE_PACKAGES = new Set(['fastify', 'kysely', 'zod', CONTRACT])

/** The live folder: nothing that parses XML or ranks. */
export function liveImportRefused(file: string, { spec }: Import): string | undefined {
  if (/xml|sax|rank/i.test(spec)) return `${spec} parses XML or ranks`
  if (spec.startsWith('.')) {
    const target = resolve(dirname(file), spec)
    return target.startsWith(LIVE) || target.startsWith(join(SRC, 'db')) ? undefined : `${spec} reaches outside the live folder`
  }
  if (spec.startsWith('node:')) return undefined
  const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
  return LIVE_PACKAGES.has(name) ? undefined : `${spec} is not on the live folder's list`
}

/** L302: the message kinds the public stream never carries. */
const ONSITE_ONLY = /['"`](write\.updated|sources\.updated|check\.updated|flag\.updated|event\.changed|diagnostics\.updated)['"`]/

describe('repository guards of the server', () => {
  it('reads the server: sources and tests', () => {
    expect(CODE.some((f) => rel(f) === join('src', 'live', 'store.ts'))).toBe(true)
    expect(CODE.some((f) => rel(f) === join('tests', 'live', 'stream.test.ts'))).toBe(true)
  })

  describe('L25: no interpretation logic from another repository', () => {
    it('flags every foreign import', () => {
      const file = join(LIVE, 'x.ts')
      const sample = [
        "import { assemble } from '../../../../../c123-server/src/core/standings.js'",
        "import { rank } from 'c123-server/src/core/rank'",
        "import { merge } from '@opencanoetiming/c123-server'",
        "import { CONTRACT_VERSION } from '@opencanoetiming/c123-contract'",
        "const m = require('../../../c123-penalty-check/src/merge')",
      ].join('\n')
      expect(importsOf(sample).map((i) => foreignImport(file, i)).filter(Boolean)).toHaveLength(5)
      const allowed = [
        "import type { LivePhase } from '@opencanoetiming/c123-contract'",
        "const v = require.resolve('@opencanoetiming/c123-contract/vectors/tier1-conformance.json')",
        "import { createDatabase } from '../db/database.js'",
      ].join('\n')
      expect(importsOf(allowed).map((i) => foreignImport(file, i)).filter(Boolean)).toEqual([])
    })

    it('no server file imports from another repository', () => {
      const found = CODE.flatMap((file) =>
        importsOf(read(file)).flatMap((i) => {
          const why = foreignImport(file, i)
          return why ? [`${rel(file)}: ${why}`] : []
        }),
      )
      expect(found).toEqual([])
    })

    it('no dependency is taken from another repository by path or git', () => {
      const pkg = JSON.parse(read(join(ROOT, 'package.json'))) as Record<string, Record<string, string> | undefined>
      const deps = { ...pkg.dependencies, ...pkg.devDependencies }
      expect(Object.entries(deps).filter(([, v]) => /^(file:|link:|git\+|git:|github:|https?:)/.test(v))).toEqual([])
      expect(Object.keys(deps).filter((d) => d.startsWith('@opencanoetiming/'))).toEqual([CONTRACT])
    })
  })

  describe('the live folder imports nothing that parses XML or ranks', () => {
    it('flags an XML parser, a ranking module and a reach outside the folder', () => {
      const file = join(LIVE, 'x.ts')
      const sample = [
        "import { XMLParser } from 'fast-xml-parser'",
        "import { parseString } from 'xml2js'",
        "import sax from 'sax'",
        "import { recalculateRanks } from './ranking.js'",
        "import { toResults } from '../services/results.js'",
        "import lodash from 'lodash'",
      ].join('\n')
      expect(importsOf(sample).map((i) => liveImportRefused(file, i)).filter(Boolean)).toHaveLength(6)
      const allowed = [
        "import type { FastifyInstance } from 'fastify'",
        "import { sql, type Kysely } from 'kysely'",
        "import { z } from 'zod'",
        "import { randomBytes } from 'node:crypto'",
        "import type { Database } from '../db/schema.js'",
        "import { assembleStandings } from './standings.js'",
      ].join('\n')
      expect(importsOf(allowed).map((i) => liveImportRefused(file, i)).filter(Boolean)).toEqual([])
    })

    it('no source of the live folder imports one', () => {
      const sources = walk(LIVE).filter((f) => !/\.test\.ts$/.test(f))
      expect(sources.length).toBeGreaterThan(10)
      const found = sources.flatMap((file) =>
        importsOf(read(file)).flatMap((i) => {
          const why = liveImportRefused(file, i)
          return why ? [`${rel(file)}: ${why}`] : []
        }),
      )
      expect(found).toEqual([])
    })
  })

  describe('L302: the live folder never names an on-site-only message kind', () => {
    it('flags one', () => {
      expect(ONSITE_ONLY.test("bus.publish(eventId, { type: 'write.updated', seq })")).toBe(true)
      expect(ONSITE_ONLY.test("type: 'diagnostics.updated'")).toBe(true)
      expect(ONSITE_ONLY.test("type: 'standing.updated'")).toBe(false)
    })

    it('no source of the live folder names one', () => {
      const found = walk(LIVE).filter((f) => !/\.test\.ts$/.test(f)).filter((f) => ONSITE_ONLY.test(read(f))).map(rel)
      expect(found).toEqual([])
    })
  })
})
