import { describe, expect, it } from 'vitest'
import type { AttemptPut, EntryPut, Observed, PhasePut, SourceTag } from '@opencanoetiming/c123-contract'
import {
  emptyAttempt,
  mergeAttempt,
  mergeEntity,
  mergeOnCourse,
  replaceAttempt,
  type LiveAttemptRecord,
} from './merge.js'
import { wrapClass, wrapCourse, wrapEntry, wrapPhase } from './wrap.js'

// Unit tests of the live tier's merge (CONTRACTS §8.3 "Merge on the live tier", §8.5, §4 INV-2 rule 4).

const NOT_YET = { state: 'not-yet' } as const
const T0 = '2026-09-15T10:00:00.000Z'
const T1 = '2026-09-15T10:00:30.000Z'
const T2 = '2026-09-15T10:01:00.000Z'

function known<T>(value: T, source: SourceTag = 'tcp', observedAt = T0, provisional = false): Observed<T> {
  return { state: 'known', value, observedAt, source, confidence: 'authoritative', provisional }
}

const duration = (runSeconds: number) => ({ kind: 'duration' as const, runSeconds, penaltySeconds: 0, totalSeconds: runSeconds })

function stored(push: AttemptPut): LiveAttemptRecord {
  return mergeAttempt(emptyAttempt('K1M_BR1_6', '9'), push).next
}

describe('mergeAttempt: partial pushes', () => {
  it('creates an Attempt whose unpushed fields are not-yet', () => {
    const record = emptyAttempt('K1M_BR1_6', '9')
    expect(record.attempt.attemptId).toBe('K1M_BR1_6:9')
    expect(record.attempt.phaseId).toBe('K1M_BR1_6')
    expect(record.attempt.bib).toBe('9')
    expect(record.attempt.placement).toEqual(NOT_YET)
    expect(record.attempt.outcome).toEqual(NOT_YET)
  })

  it('leaves an omitted field untouched', () => {
    const before = stored({ outcome: known(duration(90)), placement: known({ rank: 1, order: 1 }) })
    const { next, changed } = mergeAttempt(before, { status: known('finished') })
    expect(next.attempt.outcome).toEqual(known(duration(90)))
    expect(next.attempt.placement).toEqual(known({ rank: 1, order: 1 }))
    expect(next.attempt.status).toEqual(known('finished'))
    expect(changed).toEqual(['status'])
  })

  it('resets a field on an explicit not-yet and leaves the others', () => {
    const before = stored({ outcome: known(duration(90)), placement: known({ rank: 1, order: 1 }) })
    const { next, changed } = mergeAttempt(before, { outcome: NOT_YET })
    expect(next.attempt.outcome).toEqual(NOT_YET)
    expect(next.attempt.placement).toEqual(known({ rank: 1, order: 1 }))
    expect(changed).toEqual(['outcome'])
  })

  it('reports no change for an identical re-delivery and keeps the first observedAt', () => {
    const before = stored({ outcome: known(duration(82.36), 'tcp', T0) })
    const { next, changed } = mergeAttempt(before, { outcome: known(duration(82.36), 'tcp', T1) })
    expect(changed).toEqual([])
    expect(next.attempt.outcome).toEqual(known(duration(82.36), 'tcp', T0))
  })

  it('reports a change when the same value arrives from another source', () => {
    const before = stored({ outcome: known(duration(82.36), 'tcp', T0) })
    const { next, changed } = mergeAttempt(before, { outcome: known(duration(82.36), 'xml', T1) })
    expect(changed).toEqual(['outcome'])
    expect(next.attempt.outcome).toEqual(known(duration(82.36), 'xml', T1))
  })

  it('presents the later-ingested bridge observation whatever its observedAt', () => {
    const before = stored({ status: known('on-course', 'tcp', T2) })
    const { next } = mergeAttempt(before, { status: known('finished', 'tcp', T0) })
    expect(next.attempt.status).toEqual(known('finished', 'tcp', T0))
  })

  it('keeps the source an Attempt field arrives with', () => {
    const { next } = mergeAttempt(emptyAttempt('K1M_BR1_6', '9'), { gates: known([{ number: 1, penalty: 2 }], 'xml') })
    expect(next.attempt.gates).toEqual(known([{ number: 1, penalty: 2 }], 'xml'))
  })

  it('stores an explicit unavailable as pushed', () => {
    const { next } = mergeAttempt(emptyAttempt('K1M_BR1_6', '9'), {
      gates: { state: 'unavailable', reason: 'not-configured' },
    })
    expect(next.attempt.gates).toEqual({ state: 'unavailable', reason: 'not-configured' })
  })

  it('applies a re-pointed entry as an ordinary field update', () => {
    const before = stored({ entry: known({ entryId: '30034.K1M' }) })
    const { next, changed } = mergeAttempt(before, { entry: known({ entryId: '30099.K1M' }, 'tcp', T1) })
    expect(next.attempt.entry).toEqual(known({ entryId: '30099.K1M' }, 'tcp', T1))
    expect(next.attempt.attemptId).toBe('K1M_BR1_6:9')
    expect(changed).toEqual(['entry'])
  })

  it("stores a second run's outcome, pairTotal and countingRun as pushed", () => {
    const outcome = known({ kind: 'duration' as const, runSeconds: 95.1, penaltySeconds: 2, totalSeconds: 97.1 })
    const { next } = mergeAttempt(emptyAttempt('K1M_BR2_6', '9'), {
      run: known(1),
      outcome,
      pairTotal: known(88.4),
      countingRun: known(1 as const),
    })
    expect(next.attempt.outcome).toEqual(outcome)
    expect(next.attempt.pairTotal).toEqual(known(88.4))
    expect(next.attempt.countingRun).toEqual(known(1))
  })
})

describe('mergeAttempt: run is never lowered', () => {
  it('keeps run 2 against a push of run 1 and applies the push’s other fields', () => {
    const before = stored({ run: known(2), outcome: known(duration(90)) })
    const { next, changed } = mergeAttempt(before, { run: known(1, 'tcp', T1), outcome: NOT_YET, status: known('at-start') })
    expect(next.attempt.run).toEqual(known(2))
    expect(next.attempt.outcome).toEqual(NOT_YET)
    expect(next.attempt.status).toEqual(known('at-start'))
    expect([...changed].sort()).toEqual(['outcome', 'status'])
  })

  it('raises run on a push of a higher run', () => {
    const before = stored({ run: known(1) })
    const { next } = mergeAttempt(before, { run: known(2, 'tcp', T1) })
    expect(next.attempt.run).toEqual(known(2, 'tcp', T1))
  })

  it('keeps run 2 against a Phase replace carrying run 1', () => {
    const before = stored({ run: known(2), outcome: known(duration(90)) })
    const { next } = replaceAttempt(before, 'K1M_BR1_6', '9', { run: known(1, 'xml', T1), status: known('finished', 'xml', T1) })
    expect(next.attempt.run).toEqual(known(2))
    expect(next.attempt.status).toEqual(known('finished', 'xml', T1))
  })
})

describe('replaceAttempt', () => {
  it('replaces the Attempt: a field the replace does not state is not-yet', () => {
    const before = stored({ outcome: known(duration(90)), placement: known({ rank: 1, order: 1 }) })
    const { next, changed } = replaceAttempt(before, 'K1M_BR1_6', '9', { outcome: known(duration(90)) })
    expect(next.attempt.outcome).toEqual(known(duration(90)))
    expect(next.attempt.placement).toEqual(NOT_YET)
    expect(changed).toEqual(['placement'])
  })

  it('creates an Attempt not stored before', () => {
    const { next } = replaceAttempt(undefined, 'K1M_BR1_6', '9', { status: known('finished') })
    expect(next.attempt.attemptId).toBe('K1M_BR1_6:9')
    expect(next.attempt.status).toEqual(known('finished'))
  })
})

describe('mergeAttempt: organiser corrections (operator-write, provisional false)', () => {
  const bridge = known({ entryId: '30034.K1M' }, 'tcp', T0)
  const correction = known({ entryId: '30099.K1M' }, 'operator-write', T1)

  function corrected(): LiveAttemptRecord {
    return mergeAttempt(stored({ entry: bridge }), { entry: correction }).next
  }

  it('presents the correction at once', () => {
    expect(corrected().attempt.entry).toEqual(correction)
  })

  it('is not displaced by a bridge re-delivery of the value the bridge held before', () => {
    const { next, changed } = mergeAttempt(corrected(), { entry: known({ entryId: '30034.K1M' }, 'tcp', T2) })
    expect(next.attempt.entry).toEqual(correction)
    expect(changed).toEqual([])
  })

  it('is not displaced by a re-delivery of the held value under another source tag', () => {
    // After an on-site restart the bridge may state the same value from xml instead of tcp.
    const { next, changed } = mergeAttempt(corrected(), { entry: known({ entryId: '30034.K1M' }, 'xml', T2) })
    expect(next.attempt.entry).toEqual(correction)
    expect(changed).toEqual([])
  })

  it('is not displaced by a re-delivery of the held value with another envelope', () => {
    const redelivered: Observed<{ entryId: string }> = { ...known({ entryId: '30034.K1M' }, 'tcp', T2, true), confidence: 'inferred' }
    expect(mergeAttempt(corrected(), { entry: redelivered }).next.attempt.entry).toEqual(correction)
  })

  it('is displaced by a bridge observation that changes the bridge’s retained value', () => {
    const changedUpstream = known({ entryId: '30111.K1M' }, 'tcp', T2)
    const { next, changed } = mergeAttempt(corrected(), { entry: changedUpstream })
    expect(next.attempt.entry).toEqual(changedUpstream)
    expect(changed).toEqual(['entry'])
  })

  it('is displaced by a bridge retraction', () => {
    const { next } = mergeAttempt(corrected(), { entry: NOT_YET })
    expect(next.attempt.entry).toEqual(NOT_YET)
  })

  it('is displaced by a later operator-write', () => {
    const later = known({ entryId: '30222.K1M' }, 'operator-write', T2)
    const { next } = mergeAttempt(corrected(), { entry: later })
    expect(next.attempt.entry).toEqual(later)
  })

  it('stays against the earlier bridge value after a later operator-write', () => {
    const later = known({ entryId: '30222.K1M' }, 'operator-write', T2)
    const twice = mergeAttempt(corrected(), { entry: later }).next
    const { next } = mergeAttempt(twice, { entry: known({ entryId: '30034.K1M' }, 'tcp', T2) })
    expect(next.attempt.entry).toEqual(later)
  })

  it('leaves a bridge-presented field of the same Attempt to the ordinary rule', () => {
    const record = mergeAttempt(corrected(), { status: known('finished') }).next
    const { next } = mergeAttempt(record, { status: known('on-course', 'tcp', T1) })
    expect(next.attempt.status).toEqual(known('on-course', 'tcp', T1))
  })
})

const entryBody: EntryPut = {
  classId: 'K1M',
  displayName: 'NOVAK Jan',
  isTeam: false,
  club: null,
  nation: 'CZE',
  ageCategoryId: null,
  eventBib: null,
  members: [{ givenName: 'Jan', familyName: 'Novak', birthDate: '2001-05-02', externalId: null }],
}

function bridge<T>(value: T, observedAt = T0): Observed<T> {
  return { state: 'known', value, observedAt, source: 'bridge', confidence: 'authoritative', provisional: false }
}

const NOT_APPLICABLE = { state: 'unavailable', reason: 'not-applicable' } as const

describe('wrap: bare bodies', () => {
  it('wraps each Entry field as known from the bridge at the ingest time', () => {
    const entry = wrapEntry(entryBody, T1)
    expect(entry.classId).toBe('K1M')
    expect(entry.displayName).toEqual(bridge('NOVAK Jan', T1))
    expect(entry.isTeam).toEqual(bridge(false, T1))
    expect(entry.nation).toEqual(bridge('CZE', T1))
  })

  it('stores a null club as unavailable not-applicable, never as known null or ""', () => {
    const entry = wrapEntry(entryBody, T1)
    expect(entry.club).toEqual(NOT_APPLICABLE)
    expect(entry.ageCategoryId).toEqual(NOT_APPLICABLE)
    expect(entry.eventBib).toEqual(NOT_APPLICABLE)
  })

  it("keeps a member's externalId null and birthDate as pushed inside the known members value", () => {
    const entry = wrapEntry(entryBody, T1)
    expect(entry.members).toEqual(
      bridge([{ givenName: 'Jan', familyName: 'Novak', birthDate: '2001-05-02', externalId: null }], T1),
    )
  })

  it('wraps a Phase body: nullable fields not-applicable, siblingPhaseId null kept in pair', () => {
    const body: PhasePut = {
      classId: 'K1M',
      kind: 'race',
      stage: 'run',
      scoringKind: 'duration',
      pair: { role: 'second', siblingPhaseId: null, combination: 'best' },
      heats: false,
      date: '2026-09-15',
      courseId: null,
      scheduledStart: null,
      programmeOrder: null,
      title: null,
      status: 'scheduled',
    }
    const phase = wrapPhase(body, T1)
    expect(phase.pair).toEqual({ role: 'second', siblingPhaseId: null, combination: 'best' })
    expect(phase.kind).toBe('race')
    expect(phase.date).toBe('2026-09-15')
    expect(phase.status).toEqual(bridge('scheduled', T1))
    for (const field of ['courseId', 'scheduledStart', 'programmeOrder', 'title'] as const) {
      expect(phase[field]).toEqual(NOT_APPLICABLE)
    }
  })

  it('wraps a Class body and a Course body', () => {
    const cls = wrapClass({ code: 'K1M', name: 'K1 men', discipline: 'slalom', ageCategories: [] }, T1)
    expect(cls).toEqual({ code: 'K1M', name: bridge('K1 men', T1), discipline: 'slalom', ageCategories: bridge([], T1) })
    const course = wrapCourse({ gates: [{ number: 1, kind: 'downstream' }], sectorEndsAfterGate: [], splitsAfterGate: [] }, T1)
    expect(course).toEqual({
      gates: bridge([{ number: 1, kind: 'downstream' }], T1),
      sectorEndsAfterGate: bridge([], T1),
      splitsAfterGate: bridge([], T1),
    })
  })
})

describe('mergeEntity: wrapped resources', () => {
  it('reports no change for an identical re-push and keeps the first observedAt', () => {
    const first = mergeEntity(undefined, { entryId: 'e1', ...wrapEntry(entryBody, T0) }).next
    const { next, changed } = mergeEntity(first, { entryId: 'e1', ...wrapEntry(entryBody, T1) })
    expect(changed).toEqual([])
    expect(next.displayName).toEqual(bridge('NOVAK Jan', T0))
  })

  it('applies a changed field and leaves the rest', () => {
    const first = mergeEntity(undefined, { entryId: 'e1', ...wrapEntry(entryBody, T0) }).next
    const { next, changed } = mergeEntity(first, { entryId: 'e1', ...wrapEntry({ ...entryBody, club: 'USK Praha' }, T1) })
    expect(changed).toEqual(['club'])
    expect(next.club).toEqual(bridge('USK Praha', T1))
    expect(next.nation).toEqual(bridge('CZE', T0))
  })
})

describe('mergeOnCourse', () => {
  it('replaces the set whole and stamps the ingest time', () => {
    const first = mergeOnCourse(undefined, { attemptIds: ['A:58', 'A:57'], featuredByUpstream: 'A:58' }, T0)
    expect(first.next).toEqual({ attemptIds: ['A:58', 'A:57'], featuredByUpstream: 'A:58', asOf: T0 })
    const second = mergeOnCourse(first.next, { attemptIds: ['A:57'], featuredByUpstream: null }, T1)
    expect(second.next).toEqual({ attemptIds: ['A:57'], featuredByUpstream: null, asOf: T1 })
    expect(second.changed).not.toEqual([])
  })

  it('reports no change for an identical set', () => {
    const first = mergeOnCourse(undefined, { attemptIds: ['A:57'], featuredByUpstream: null }, T0)
    const again = mergeOnCourse(first.next, { attemptIds: ['A:57'], featuredByUpstream: null }, T1)
    expect(again.changed).toEqual([])
    expect(again.next.asOf).toBe(T0)
  })
})
