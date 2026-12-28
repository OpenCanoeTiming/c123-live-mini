import { describe, expect, it } from 'vitest'
import type { Attempt, AttemptStatus, LivePhase, Observed, Outcome, PairRole, PublicStanding } from '@opencanoetiming/c123-contract'
import { emptyAttempt } from './merge.js'
import { assembleStandings, publishable, type StandingAttempt } from './standings.js'

// Tier 1: standing assembly on the live tier (CONTRACTS §5 steps 1–6; step 4's check and step 7
// are not the live tier's).

const NOW = '2026-09-15T10:00:00.000Z'
const LATER = '2026-09-15T10:05:00.000Z'

function known<T>(value: T, provisional = false): Observed<T> {
  return { state: 'known', value, observedAt: NOW, source: 'tcp', confidence: 'authoritative', provisional }
}

const duration = (totalSeconds: number): Outcome => ({ kind: 'duration', runSeconds: totalSeconds, penaltySeconds: 0, totalSeconds })

function phase(phaseId: string, over: Partial<LivePhase> = {}): LivePhase {
  return {
    phaseId,
    classId: 'K1M',
    kind: 'race',
    scoringKind: 'duration',
    pair: null,
    heats: false,
    stage: 'run',
    date: '2026-09-15',
    courseId: { state: 'not-yet' },
    scheduledStart: { state: 'not-yet' },
    programmeOrder: { state: 'not-yet' },
    title: { state: 'not-yet' },
    status: known('in-progress'),
    ...over,
  }
}

interface Row {
  bib: string
  entryId?: string
  status?: AttemptStatus
  placement?: { rank: number; order: number } | null
  outcome?: Observed<Outcome>
  pairTotal?: number
  heat?: number
  provisional?: boolean
  underReview?: boolean
  category?: string | null
}

function row(phaseId: string, r: Row): StandingAttempt {
  const attempt: Attempt = { ...emptyAttempt(phaseId, r.bib).attempt }
  if (r.status) attempt.status = known(r.status)
  if (r.placement) attempt.placement = known(r.placement, r.provisional ?? false)
  if (r.outcome) attempt.outcome = r.outcome
  if (r.pairTotal !== undefined) attempt.pairTotal = known(r.pairTotal)
  if (r.heat !== undefined) attempt.heat = known(r.heat)
  attempt.underReview = known(r.underReview ?? false)
  return { attempt, entryId: r.entryId ?? `e${r.bib}`, ageCategoryId: r.category ?? null }
}

function byKey(standings: PublicStanding[], key: string): PublicStanding | undefined {
  return standings.find((s) => s.standingKey === key)
}

const BR1 = 'K1M_BR1_6'
const BR2 = 'K1M_BR2_6'
const second = (siblingPhaseId: string | null): PairRole => ({ role: 'second', siblingPhaseId, combination: 'best' })

describe('standings: scopes and keys (§5 step 1)', () => {
  it('publishes a duration phase standing for the class and one per age category its entries carry', () => {
    const s = assembleStandings(
      { phase: phase(BR1), attempts: [row(BR1, { bib: '1', placement: { rank: 1, order: 1 }, outcome: known(duration(80)), category: 'DM' })] },
      NOW,
    )
    expect(s.map((x) => x.standingKey).sort()).toEqual([`phase:${BR1}/DM`, `phase:${BR1}/all`])
    expect(byKey(s, `phase:${BR1}/all`)).toMatchObject({ classId: 'K1M', scope: { kind: 'phase', phaseId: BR1 }, ageCategoryId: null })
    expect(byKey(s, `phase:${BR1}/DM`)?.ageCategoryId).toBe('DM')
  })

  it('takes the categories from the entries, placed or unplaced, and puts an entry of no known category in none', () => {
    const s = assembleStandings(
      {
        phase: phase(BR2, { pair: second(BR1) }),
        attempts: [
          row(BR2, { bib: '1', placement: { rank: 1, order: 1 }, pairTotal: 80, outcome: known(duration(80)), category: 'PZ' }),
          row(BR2, { bib: '2', status: 'dns', category: 'DS' }),
          row(BR2, { bib: '3', placement: { rank: 2, order: 2 }, pairTotal: 81, outcome: known(duration(81)), category: null }),
        ],
      },
      NOW,
    )
    expect(s.map((x) => x.standingKey).sort()).toEqual([
      `pair:${BR2}/DS`,
      `pair:${BR2}/PZ`,
      `pair:${BR2}/all`,
      `phase:${BR2}/DS`,
      `phase:${BR2}/PZ`,
      `phase:${BR2}/all`,
    ])
    expect(byKey(s, `pair:${BR2}/PZ`)?.entries.map((e) => [e.bib, e.rank])).toEqual([['1', 1]])
    expect(byKey(s, `phase:${BR2}/DS`)?.entries.map((e) => [e.bib, e.rank])).toEqual([['2', null]])
  })

  it('publishes no pair standing while the second Phase’s siblingPhaseId is null', () => {
    const s = assembleStandings(
      { phase: phase(BR2, { pair: second(null) }), attempts: [row(BR2, { bib: '1', placement: { rank: 1, order: 1 }, pairTotal: 80 })] },
      NOW,
    )
    expect(s.map((x) => x.scope.kind)).toEqual(['phase'])
  })

  it('publishes the pair standing, keyed by the second Phase and naming both, once siblingPhaseId is known', () => {
    const s = assembleStandings(
      { phase: phase(BR2, { pair: second(BR1) }), attempts: [row(BR2, { bib: '1', placement: { rank: 1, order: 1 }, pairTotal: 80 })] },
      NOW,
    )
    expect(byKey(s, `pair:${BR2}/all`)?.scope).toEqual({ kind: 'pair', firstPhaseId: BR1, secondPhaseId: BR2 })
  })

  it('publishes one heat standing per heat, with no age-category standings for an ordinal Phase', () => {
    const X4 = 'K1M_X4_26'
    const s = assembleStandings(
      {
        phase: phase(X4, { scoringKind: 'ordinal', heats: true, stage: 'quarter-final' }),
        attempts: [
          row(X4, { bib: '4', heat: 2, placement: { rank: 1, order: 1 }, category: 'DM' }),
          row(X4, { bib: '3', heat: 1, placement: { rank: 2, order: 2 }, category: 'DM' }),
          row(X4, { bib: '7', heat: 1, placement: { rank: 1, order: 1 }, category: 'DM' }),
        ],
      },
      NOW,
    )
    expect(s.map((x) => x.standingKey).sort()).toEqual([`heat:${X4}:1/all`, `heat:${X4}:2/all`, `phase:${X4}/all`])
    expect(byKey(s, `heat:${X4}:1/all`)?.entries.map((e) => e.bib)).toEqual(['7', '3'])
    // A heat Phase's phase standing sorts by (heat, order), as upstream does.
    expect(byKey(s, `phase:${X4}/all`)?.entries.map((e) => e.bib)).toEqual(['7', '3', '4'])
    expect(byKey(s, `phase:${X4}/all`)?.entries.every((e) => e.behindSeconds === null)).toBe(true)
  })

  it('builds the classification standing from the stored rows as delivered, dated by their asOf', () => {
    const XER = 'MX1_XER_26'
    const s = assembleStandings(
      {
        phase: phase(XER, { classId: 'MX1', kind: 'classification', scoringKind: 'ordinal', stage: 'classification' }),
        attempts: [],
        classification: {
          rows: [
            { entryId: 'B', bib: '7', rank: 1, order: 1, decidedIn: 'F' },
            { entryId: 'A', bib: 't 13', rank: null, order: 2, decidedIn: null },
          ],
          asOf: '2026-09-15T09:58:00.000Z',
        },
      },
      NOW,
    )
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({ standingKey: `classification:${XER}/all`, classId: 'MX1', asOf: '2026-09-15T09:58:00.000Z' })
    expect(s[0].entries).toEqual([
      { entryId: 'B', bib: '7', rank: 1, order: 1, result: null, behindSeconds: null, provisional: false, underReview: false, decidedIn: 'F' },
      { entryId: 'A', bib: 't 13', rank: null, order: 2, result: null, behindSeconds: null, provisional: false, underReview: false, decidedIn: null },
    ])
  })

  it('serves no anomalies on any standing', () => {
    const s = assembleStandings(
      { phase: phase(BR2, { pair: second(BR1) }), attempts: [row(BR2, { bib: '1', placement: { rank: 1, order: 1 }, pairTotal: 80, category: 'DM' })] },
      NOW,
    )
    expect(s.length).toBeGreaterThan(0)
    for (const standing of s) expect(standing).not.toHaveProperty('anomalies')
  })
})

describe('standings: whole-class entries (§5 steps 2, 3)', () => {
  it('orders placed entries by upstream’s order, not by time, and relays rank', () => {
    const s = assembleStandings(
      {
        phase: phase(BR1),
        attempts: [
          row(BR1, { bib: '1', placement: { rank: 2, order: 2 }, outcome: known(duration(79)) }),
          row(BR1, { bib: '2', placement: { rank: 1, order: 1 }, outcome: known(duration(81)) }),
        ],
      },
      NOW,
    )
    expect(byKey(s, `phase:${BR1}/all`)?.entries.map((e) => [e.bib, e.rank, e.order])).toEqual([
      ['2', 1, 1],
      ['1', 2, 2],
    ])
  })

  it('lists unplaced entries after the placed ones by status then bib, and leaves start-list and running athletes out', () => {
    const s = assembleStandings(
      {
        phase: phase(BR1),
        attempts: [
          row(BR1, { bib: '10', status: 'dnf', outcome: known({ kind: 'no-result', status: 'dnf' }) }),
          row(BR1, { bib: '9', status: 'dnf' }),
          row(BR1, { bib: '12', status: 'dns' }),
          row(BR1, { bib: '5', status: 'finished', outcome: known(duration(90)) }),
          row(BR1, { bib: '6', status: 'not-started' }),
          row(BR1, { bib: '7', status: 'on-course', outcome: known({ kind: 'running', elapsedSeconds: 30, penaltySeconds: 0 }) }),
          row(BR1, { bib: '8', status: 'at-start', outcome: known({ kind: 'pending' }) }),
          row(BR1, { bib: '1', status: 'finished', placement: { rank: 1, order: 1 }, outcome: known(duration(85)) }),
        ],
      },
      NOW,
    )
    const entries = byKey(s, `phase:${BR1}/all`)?.entries ?? []
    expect(entries.map((e) => [e.bib, e.rank, e.order])).toEqual([
      ['1', 1, 1],
      ['5', null, null],
      ['12', null, null],
      ['9', null, null],
      ['10', null, null],
    ])
    expect(entries[1].behindSeconds).toBeNull()
  })

  it('gives an untimed row’s entry result null and behindSeconds null', () => {
    const s = assembleStandings(
      {
        phase: phase(BR1),
        attempts: [
          row(BR1, { bib: '1', placement: { rank: 1, order: 1 }, outcome: known(duration(80)) }),
          row(BR1, { bib: '2', placement: { rank: 2, order: 2 }, outcome: { state: 'unavailable', reason: 'not-applicable' } }),
        ],
      },
      NOW,
    )
    expect(byKey(s, `phase:${BR1}/all`)?.entries[1]).toMatchObject({ bib: '2', result: null, behindSeconds: null, rank: 2 })
  })

  it('shows a second run that has not started (outcome not yet known) as pending, not null, as the on-site server does', () => {
    const s = assembleStandings(
      {
        phase: phase(BR2, { pair: second(BR1) }),
        attempts: [row(BR2, { bib: '1', placement: { rank: 1, order: 1 }, pairTotal: 80, status: 'not-started' })],
      },
      NOW,
    )
    expect(byKey(s, `pair:${BR2}/all`)?.entries[0]).toMatchObject({ result: { kind: 'pending' } })
    expect(byKey(s, `phase:${BR2}/all`)?.entries[0]).toMatchObject({ result: { kind: 'pending' } })
  })

  it('shows a second run pending or on course as pending, with the combined total in the pair standing', () => {
    const s = assembleStandings(
      {
        phase: phase(BR2, { pair: second(BR1) }),
        attempts: [row(BR2, { bib: '1', placement: { rank: 1, order: 1 }, pairTotal: 80, outcome: known({ kind: 'running', elapsedSeconds: 12, penaltySeconds: 0 }) })],
      },
      NOW,
    )
    expect(byKey(s, `pair:${BR2}/all`)?.entries[0]).toMatchObject({ result: { kind: 'pending' }, pairTotalSeconds: 80 })
    expect(byKey(s, `phase:${BR2}/all`)?.entries[0]).not.toHaveProperty('pairTotalSeconds')
  })
})

describe('standings: age categories (§5 step 4)', () => {
  const attempts = [
    row(BR1, { bib: '50', placement: { rank: 41, order: 41 }, outcome: known(duration(100)), category: 'ZM' }),
    row(BR1, { bib: '51', placement: { rank: 42, order: 42 }, outcome: known(duration(101)), category: 'DS' }),
    row(BR1, { bib: '53', placement: { rank: 43, order: 43 }, outcome: known(duration(102)), category: 'ZM' }),
    row(BR1, { bib: '54', placement: { rank: 43, order: 44 }, outcome: known(duration(102)), category: 'ZM' }),
    row(BR1, { bib: '64', status: 'dnf', category: 'ZM' }),
    row(BR1, { bib: '63', status: 'dns', category: 'DS' }),
  ]
  const s = assembleStandings({ phase: phase(BR1), attempts }, NOW)

  it('numbers entries tied on class rank consecutively, by position in class order', () => {
    expect(byKey(s, `phase:${BR1}/ZM`)?.entries.slice(0, 3).map((e) => [e.bib, e.rank, e.order])).toEqual([
      ['50', 1, 1],
      ['53', 2, 2],
      ['54', 3, 3],
    ])
  })

  it('lists the category’s unplaced entries after its placed ones with null rank, and no other category’s', () => {
    expect(byKey(s, `phase:${BR1}/ZM`)?.entries.map((e) => [e.bib, e.rank, e.order])).toEqual([
      ['50', 1, 1],
      ['53', 2, 2],
      ['54', 3, 3],
      ['64', null, null],
    ])
    expect(byKey(s, `phase:${BR1}/DS`)?.entries.map((e) => e.bib)).toEqual(['51', '63'])
  })

  it('measures behindSeconds from the category’s first-ordered entry', () => {
    expect(byKey(s, `phase:${BR1}/ZM`)?.entries.map((e) => e.behindSeconds)).toEqual([0, 2, 2, null])
  })
})

describe('standings: flags and behindSeconds (§5 steps 5, 6)', () => {
  it('is provisional when outcome, placement or pairTotal is, and copies underReview', () => {
    const a = row(BR2, { bib: '1', placement: { rank: 1, order: 1 }, pairTotal: 80 })
    const b = row(BR2, { bib: '2', placement: { rank: 2, order: 2 }, pairTotal: 81, underReview: true })
    b.attempt.pairTotal = known(81, true)
    const c = row(BR2, { bib: '3', placement: { rank: 3, order: 3 }, pairTotal: 82, outcome: known(duration(41), true) })
    const s = assembleStandings({ phase: phase(BR2, { pair: second(BR1) }), attempts: [a, b, c] }, NOW)
    expect(byKey(s, `pair:${BR2}/all`)?.entries.map((e) => [e.provisional, e.underReview])).toEqual([
      [false, false],
      [true, true],
      [true, false],
    ])
  })

  it('ranks a second-run Phase’s entries on pairTotal in its phase standing too, and never goes negative', () => {
    const s = assembleStandings(
      {
        phase: phase(BR2, { pair: second(BR1) }),
        attempts: [
          row(BR2, { bib: '1', placement: { rank: 1, order: 1 }, pairTotal: 80, outcome: known(duration(95)) }),
          row(BR2, { bib: '2', placement: { rank: 2, order: 2 }, pairTotal: 81.25, outcome: known(duration(81.25)) }),
          row(BR2, { bib: '3', placement: { rank: 3, order: 3 }, pairTotal: 79, outcome: known(duration(79)) }),
        ],
      },
      NOW,
    )
    expect(byKey(s, `phase:${BR2}/all`)?.entries.map((e) => e.behindSeconds)).toEqual([0, 1.25, null])
    expect(byKey(s, `pair:${BR2}/all`)?.entries.map((e) => e.behindSeconds)).toEqual([0, 1.25, null])
  })

  it('states behindSeconds to the millisecond, without binary noise', () => {
    const s = assembleStandings(
      {
        phase: phase(BR1),
        attempts: [
          row(BR1, { bib: '1', placement: { rank: 1, order: 1 }, outcome: known(duration(95)) }),
          row(BR1, { bib: '2', placement: { rank: 2, order: 2 }, outcome: known(duration(100.7)) }),
        ],
      },
      NOW,
    )
    expect(byKey(s, `phase:${BR1}/all`)?.entries[1].behindSeconds).toBe(5.7)
  })
})

describe('publishable: a standing is pushed only when its serialised form changes (§5 step 1)', () => {
  const placed = (outcome: Observed<Outcome>) =>
    assembleStandings(
      { phase: phase(BR1), attempts: [row(BR1, { bib: '1', placement: { rank: 1, order: 1 }, outcome })] },
      LATER,
    )[0]

  it('publishes a standing first at its first entry', () => {
    const empty = assembleStandings({ phase: phase(BR1), attempts: [] }, NOW)
    expect(empty.every((s) => publishable(undefined, s) === undefined)).toBe(true)
    expect(publishable(undefined, placed(known(duration(80))))).toBeDefined()
  })

  it('publishes nothing for the same form and keeps the previous asOf', () => {
    const first = { ...placed(known(duration(80))), asOf: NOW }
    expect(publishable(first, placed(known(duration(80))))).toBeUndefined()
  })

  it('publishes a changed form dated by its own ingest time', () => {
    const first = { ...placed(known(duration(80))), asOf: NOW }
    expect(publishable(first, placed(known(duration(81))))?.asOf).toBe(LATER)
  })

  it('publishes an emptied standing, which stays published', () => {
    const first = { ...placed(known(duration(80))), asOf: NOW }
    const emptied = { ...first, entries: [], asOf: LATER }
    expect(publishable(first, emptied)?.entries).toEqual([])
  })
})
