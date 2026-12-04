import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { describe, expect, it } from 'vitest'
import { assembleVectorStanding, LiveVectorHarness, type Vector } from './testing/vector-adapter.js'

// Tier 1: the conformance vectors the live tier runs (CONFORMANCE-VECTORS §1,
// "live-mini-server runs 24"), fed through the thin adapter into the live merge.

const require = createRequire(import.meta.url)
const file = JSON.parse(
  readFileSync(require.resolve('@opencanoetiming/c123-contract/vectors/tier1-conformance.json'), 'utf8'),
) as { vectors: Vector[] }

const RUN_WHOLE = new Set([
  'INV-3',
  'trichotomy',
  'INV-4',
  'INV-5',
  'INV-6',
  'under-review',
  'phase-status-transition',
  'live-ingest',
])
const INV1_SNAPSHOT = new Set(['retraction-not-from-fragment', 'retraction-not-in-other-race-snapshot'])
const OPERATOR_NO_ECHO = new Set([
  'operator-correction-not-displaced-by-redelivery',
  'operator-correction-displaced-by-changed-upstream-value',
])
const STANDING_ANOMALY = new Set([
  'standing-category-rank-disagreement-recorded',
  'standing-order-disagreement-anomaly',
  'standing-cross-never-checked',
])

/** The live tier's list, CONFORMANCE-VECTORS §1 "Runs". */
function isLive(v: Vector): boolean {
  if (v.invariant === 'INV-1') return !INV1_SNAPSHOT.has(v.id)
  if (v.invariant === 'operator-write') return OPERATOR_NO_ECHO.has(v.id)
  if (v.invariant === 'standing-assembly') return !STANDING_ANOMALY.has(v.id)
  return RUN_WHOLE.has(v.invariant)
}

const live = file.vectors.filter(isLive)
const assembly = live.filter((v) => v.invariant === 'standing-assembly')
const merged = live.filter((v) => v.invariant !== 'standing-assembly')

const SPECIAL = new Set(['notifications', 'note', 'oncourse', 'featuredByUpstream', 'attempts', 'standing'])

function isEnvelope(x: unknown): x is { state: string } {
  return typeof x === 'object' && x !== null && typeof (x as { state?: unknown }).state === 'string'
}

/** §1: inside a known value, objects match as a subset, arrays by length and order. */
function subset(expected: unknown, actual: unknown): boolean {
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length && expected.every((e, i) => subset(e, actual[i]))
  }
  if (typeof expected === 'object' && expected !== null) {
    if (typeof actual !== 'object' || actual === null || Array.isArray(actual)) return false
    return Object.entries(expected).every(([k, e]) => subset(e, (actual as Record<string, unknown>)[k]))
  }
  return Object.is(expected, actual)
}

/** §1: keyed on the presented state — not-yet and unavailable whole, known as a subset. */
function envelopeMatches(expected: Record<string, unknown>, actual: unknown): boolean {
  if (!isEnvelope(actual)) return false
  if (actual.state !== 'known') return isDeepStrictEqual(actual, expected)
  if (expected.state !== undefined && expected.state !== 'known') return false
  return Object.entries(expected).every(([k, e]) =>
    k === 'value' ? subset(e, (actual as Record<string, unknown>).value) : isDeepStrictEqual((actual as Record<string, unknown>)[k], e),
  )
}

function check(h: LiveVectorHarness, expectation: Record<string, unknown>, label: string): void {
  for (const [key, expected] of Object.entries(expectation)) {
    if (key === 'note') continue
    if (key === 'notifications') {
      for (const [type, spec] of Object.entries(expected as Record<string, unknown>)) {
        const filter = typeof spec === 'number' ? { count: spec } : (spec as Record<string, unknown>)
        const unsupported = Object.keys(filter).filter((k) => !['count', 'afterGivenIndex', 'attemptId'].includes(k))
        expect(unsupported, `${label}: notification filter`).toEqual([])
        const count = h.notifications.filter(
          (n) =>
            n.type === type &&
            (filter.afterGivenIndex === undefined || n.firstIndex > (filter.afterGivenIndex as number)) &&
            (filter.attemptId === undefined || n.attemptId === filter.attemptId),
        ).length
        expect(count, `${label}: ${type} notifications`).toBe(filter.count)
      }
      continue
    }
    const actual = h.read(key)
    if (key === 'standing') {
      const published = actual as Record<string, unknown[]>
      for (const [standingKey, entries] of Object.entries(expected as Record<string, unknown[]>)) {
        expect(published[standingKey], `${label}: standing ${standingKey} published`).toBeDefined()
        expect(subset(entries, published[standingKey]), `${label}: standing ${standingKey} is ${JSON.stringify(published[standingKey])}`).toBe(true)
      }
    } else if (key === 'attempts') {
      expect([...(actual as string[])].sort(), `${label}: attempts`).toEqual([...(expected as string[])].sort())
    } else if (SPECIAL.has(key)) {
      expect(actual, `${label}: ${key}`).toEqual(expected)
    } else {
      expect(envelopeMatches(expected as Record<string, unknown>, actual), `${label}: ${key} presented ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`).toBe(true)
    }
  }
}

describe('tier-1 conformance vectors (live tier)', () => {
  it('selects the 24 vectors CONFORMANCE-VECTORS §1 lists for live-mini-server, and runs every one', () => {
    expect(live).toHaveLength(24)
    expect(merged.length + assembly.length).toBe(24)
    expect(assembly).toHaveLength(6)
  })

  it.each(merged.map((v) => [v.id, v] as const))('%s', (_id, vector) => {
    const h = new LiveVectorHarness(vector)
    const checkpoints = new Map((vector.expectSequence ?? []).map((s) => [s.afterGivenIndex, s.expect]))
    const before = checkpoints.get(-1)
    if (before) check(h, before, `${vector.id} before any given`)
    for (const unit of h.units(vector.given)) {
      h.applyUnit(unit)
      const at = checkpoints.get(unit.lastIndex)
      if (at) check(h, at, `${vector.id} after given ${unit.lastIndex}`)
    }
    for (const unit of h.units(vector.then ?? [], vector.given.length)) h.applyUnit(unit)
    check(h, vector.expect, vector.id)
  })

  // §1 "Standing-assembly vectors": the assembled standing, in order; the live tier serves no
  // anomalies at all (CONTRACTS §5 step 7, §8.4), so `anomalies: []` asserts the key is absent.
  it.each(assembly.map((v) => [v.id, v] as const))('%s', (_id, vector) => {
    const standing = assembleVectorStanding(vector)
    expect(standing, `${vector.id}: standing published`).toBeDefined()
    const expected = vector.expect as { standing: unknown[]; ageCategoryId?: string; anomalies?: unknown[] }
    expect(subset(expected.standing, standing?.entries), `${vector.id}: entries ${JSON.stringify(standing?.entries)}`).toBe(true)
    if (expected.ageCategoryId !== undefined) expect(standing?.ageCategoryId).toBe(expected.ageCategoryId)
    if (expected.anomalies !== undefined) expect(standing).not.toHaveProperty('anomalies')
  })
})
