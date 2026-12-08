import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Kysely } from 'kysely'
import type { AttemptPut, Observed, Outcome, PhasePut, SourceTag } from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../db/database.js'
import type { Database } from '../db/schema.js'
import { createLiveBus, type StampedMessage } from './bus.js'
import type { Clock } from './clock.js'
import { provisionEvent } from './provision.js'
import { createLiveStore, type LiveStore } from './store.js'
import { ingest, type LiveChange } from './unit.js'

// Store integration: one ingest unit per change (CONTRACTS §1.6, §5, §8.3), on a real database.

const T0 = Date.parse('2026-09-15T10:00:00.000Z')
const OBSERVED = '2026-09-15T10:00:00.000Z'

function fakeClock(): Clock {
  let now = T0
  return {
    now: () => (now += 1000),
    setTimeout: () => {
      throw new Error('no timers in the unit')
    },
    clearTimeout: () => undefined,
  }
}

function known<T>(value: T, source: SourceTag = 'tcp', provisional = false): Observed<T> {
  return { state: 'known', value, observedAt: OBSERVED, source, confidence: 'authoritative', provisional }
}

const duration = (totalSeconds: number): Outcome => ({ kind: 'duration', runSeconds: totalSeconds, penaltySeconds: 0, totalSeconds })

const BR1 = 'K1M_BR1_6'
const BR2 = 'K1M_BR2_6'
const XER = 'K1M_XER_6'

function phaseBody(over: Partial<PhasePut> = {}): PhasePut {
  return {
    classId: 'K1M',
    kind: 'race',
    stage: 'run',
    scoringKind: 'duration',
    pair: null,
    heats: false,
    date: '2026-09-15',
    courseId: null,
    scheduledStart: null,
    programmeOrder: null,
    title: null,
    status: 'in-progress',
    ...over,
  }
}

const finished = (bib: string, rank: number, seconds: number): AttemptPut => ({
  entry: known({ entryId: `e${bib}` }),
  status: known('finished'),
  outcome: known(duration(seconds)),
  placement: known({ rank, order: rank }),
})

interface Harness {
  db: Kysely<Database>
  store: LiveStore
  eventId: string
  published: StampedMessage[]
  push(change: LiveChange): Promise<StampedMessage[]>
}

async function open(path: string, eventId?: string): Promise<Harness> {
  const db = createDatabase(path)
  await runMigrations(db)
  const store = createLiveStore(db)
  const bus = createLiveBus()
  const clock = fakeClock()
  const id = eventId ?? (await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })).eventId
  const published: StampedMessage[] = []
  bus.subscribe(id, (m) => published.push(m))
  return {
    db,
    store,
    eventId: id,
    published,
    push: async (change) => (await ingest({ store, bus, clock }, id, change)).messages,
  }
}

const types = (messages: StampedMessage[]) => messages.map((m) => m.type)
const standingKeys = (messages: StampedMessage[]) =>
  messages.flatMap((m) => (m.type === 'standing.updated' ? [m.standing.standingKey] : [])).sort()

describe('ingest unit', () => {
  let h: Harness

  beforeEach(async () => {
    h = await open(':memory:')
    await h.push({ kind: 'class', classId: 'K1M', body: { code: 'K1M', name: 'Muži', discipline: 'slalom', ageCategories: [] } })
    await h.push({ kind: 'phase', phaseId: BR1, body: phaseBody() })
  })
  afterEach(async () => {
    await h.db.destroy()
  })

  it('sends the change’s own message first, then standing.updated, on consecutive seq, and hands them to the bus', async () => {
    const before = await h.store.currentSeq()
    const messages = await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: finished('9', 1, 90) })
    expect(types(messages)).toEqual(['attempt.updated', 'standing.updated'])
    expect(messages.map((m) => m.seq)).toEqual([before + 1, before + 2])
    expect(await h.store.currentSeq()).toBe(before + 2)
    expect(h.published.slice(-2)).toEqual(messages)
    const stored = await h.store.listStandings(h.eventId, 'K1M')
    expect(stored.map((s) => s.standingKey)).toEqual([`phase:${BR1}/all`])
    expect(stored[0].entries.map((e) => e.entryId)).toEqual(['e9'])
  })

  it('sends no standing for an Attempt that is not an entry yet', async () => {
    const messages = await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: { entry: known({ entryId: 'e9' }), status: known('not-started') } })
    expect(types(messages)).toEqual(['attempt.updated'])
    expect(await h.store.listStandings(h.eventId)).toEqual([])
  })

  it('sends no standing.updated for a push that changes only a running athlete’s outcome', async () => {
    await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: finished('9', 1, 90) })
    const running = (elapsedSeconds: number): AttemptPut => ({
      entry: known({ entryId: 'e7' }),
      status: known('on-course', 'tcp'),
      outcome: known({ kind: 'running', elapsedSeconds, penaltySeconds: 0 }, 'tcp', true),
    })
    await h.push({ kind: 'attempt', phaseId: BR1, bib: '7', body: running(10) })
    const tick = await h.push({ kind: 'attempt', phaseId: BR1, bib: '7', body: { outcome: known({ kind: 'running', elapsedSeconds: 11, penaltySeconds: 2 }, 'tcp', true) } })
    expect(types(tick)).toEqual(['attempt.updated'])
  })

  it('sends nothing for a re-delivery of the same result', async () => {
    await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: finished('9', 1, 90) })
    const again = await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: finished('9', 1, 90) })
    expect(again).toEqual([])
  })

  it('sends nothing for an identical re-delivery of the on-course set', async () => {
    await h.push({ kind: 'attempt', phaseId: BR1, bib: '7', body: { entry: known({ entryId: 'e7' }), status: known('on-course') } })
    const set = { attemptIds: [`${BR1}:7`], featuredByUpstream: `${BR1}:7` }
    expect(types(await h.push({ kind: 'oncourse', body: set }))).toEqual(['oncourse.updated'])
    expect(await h.push({ kind: 'oncourse', body: set })).toEqual([])
  })

  it('sends standing.updated for every standing whose form changed, the age-category ones included', async () => {
    await h.push({ kind: 'class', classId: 'K1M', body: { code: 'K1M', name: 'Muži', discipline: 'slalom', ageCategories: [{ ageCategoryId: 'DM', name: 'Dorost' }] } })
    await h.push({
      kind: 'entry',
      entryId: 'e9',
      body: { classId: 'K1M', displayName: 'NOVAK Jan', isTeam: false, club: null, nation: null, ageCategoryId: 'DM', eventBib: null, members: [] },
    })
    const messages = await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: finished('9', 1, 90) })
    expect(standingKeys(messages)).toEqual([`phase:${BR1}/DM`, `phase:${BR1}/all`])
  })

  it('publishes the age-category standings of the categories the entries carry, not of those the class lists', async () => {
    await h.push({ kind: 'class', classId: 'K1M', body: { code: 'K1M', name: 'Muži', discipline: 'slalom', ageCategories: [{ ageCategoryId: 'PZK', name: 'PZK' }] } })
    await h.push({
      kind: 'entry',
      entryId: 'e9',
      body: { classId: 'K1M', displayName: 'NOVAK Jan', isTeam: false, club: null, nation: null, ageCategoryId: 'PZ', eventBib: null, members: [] },
    })
    const messages = await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: finished('9', 1, 90) })
    expect(standingKeys(messages)).toEqual([`phase:${BR1}/PZ`, `phase:${BR1}/all`])
    expect((await h.store.listStandings(h.eventId)).map((s) => s.standingKey).sort()).toEqual([`phase:${BR1}/PZ`, `phase:${BR1}/all`])
  })

  it('keeps an age-category standing published, emptied, once its last entry is removed', async () => {
    await h.push({
      kind: 'entry',
      entryId: 'e9',
      body: { classId: 'K1M', displayName: 'NOVAK Jan', isTeam: false, club: null, nation: null, ageCategoryId: 'PZ', eventBib: null, members: [] },
    })
    await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: finished('9', 1, 90) })
    const messages = await h.push({ kind: 'attempt-delete', phaseId: BR1, bib: '9' })
    expect(standingKeys(messages)).toEqual([`phase:${BR1}/PZ`, `phase:${BR1}/all`])
    expect((await h.store.listStandings(h.eventId)).map((s) => [s.standingKey, s.entries]).sort()).toEqual([
      [`phase:${BR1}/PZ`, []],
      [`phase:${BR1}/all`, []],
    ])
  })

  it('removes an Attempt and its standing entries on an Attempt delete, the emptied standing staying published', async () => {
    await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: finished('9', 1, 90) })
    const messages = await h.push({ kind: 'attempt-delete', phaseId: BR1, bib: '9' })
    expect(types(messages)).toEqual(['attempt.deleted', 'standing.updated'])
    expect(await h.store.getAttempt(h.eventId, BR1, '9')).toBeUndefined()
    expect((await h.store.listStandings(h.eventId)).map((s) => [s.standingKey, s.entries])).toEqual([[`phase:${BR1}/all`, []]])
    expect(await h.push({ kind: 'attempt-delete', phaseId: BR1, bib: '9' })).toEqual([])
  })

  it('removes the Phase, its Attempts, its classification rows and every standing naming it, sending phase.deleted only', async () => {
    await h.push({ kind: 'phase', phaseId: BR2, body: phaseBody({ pair: { role: 'second', siblingPhaseId: BR1, combination: 'best' } }) })
    await h.push({ kind: 'phase', phaseId: XER, body: phaseBody({ kind: 'classification', scoringKind: 'ordinal', stage: 'classification' }) })
    await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: finished('9', 1, 90) })
    await h.push({ kind: 'attempt', phaseId: BR2, bib: '9', body: { ...finished('9', 1, 88), pairTotal: known(88) } })
    await h.push({ kind: 'classification', phaseId: XER, body: { rows: [{ entryId: 'e9', bib: '9', rank: 1, order: 1, decidedIn: null }], asOf: OBSERVED } })

    const first = await h.push({ kind: 'phase-delete', phaseId: BR1 })
    expect(types(first)).toEqual(['phase.deleted'])
    expect(await h.store.getPhase(h.eventId, BR1)).toBeUndefined()
    expect(await h.store.listAttempts(h.eventId, BR1)).toEqual([])
    // The pair standing names the first run too.
    expect((await h.store.listStandings(h.eventId)).map((s) => s.standingKey).sort()).toEqual([`classification:${XER}/all`, `phase:${BR2}/all`])

    const classification = await h.push({ kind: 'phase-delete', phaseId: XER })
    expect(types(classification)).toEqual(['phase.deleted'])
    expect(await h.store.getClassification(h.eventId, XER)).toBeUndefined()
    expect((await h.store.listStandings(h.eventId)).map((s) => s.standingKey)).toEqual([`phase:${BR2}/all`])

    expect(await h.push({ kind: 'phase-delete', phaseId: BR1 })).toEqual([])
  })

  it('removes the Attempts absent from a Phase replace and sends scope.replaced first', async () => {
    await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: finished('9', 1, 90) })
    await h.push({ kind: 'attempt', phaseId: BR1, bib: '7', body: finished('7', 2, 91) })
    const messages = await h.push({ kind: 'phase-replace', phaseId: BR1, body: { attempts: [{ bib: '9', ...finished('9', 1, 90) }] } })
    expect(types(messages)).toEqual(['scope.replaced', 'standing.updated'])
    const replaced = messages[0]
    expect(replaced.type === 'scope.replaced' && replaced.scope).toEqual({ kind: 'phase', phaseId: BR1 })
    expect(replaced.type === 'scope.replaced' && replaced.attempts.map((a) => a.bib)).toEqual(['9'])
    expect((await h.store.listAttempts(h.eventId, BR1)).map((a) => a.bib)).toEqual(['9'])
    expect(messages.map((m) => m.seq)).toEqual([messages[0].seq, messages[0].seq + 1])
  })

  it('carries in scope.replaced every standing of the Phase as stored after the replace', async () => {
    await h.push({ kind: 'class', classId: 'K1M', body: { code: 'K1M', name: 'Muži', discipline: 'slalom', ageCategories: [{ ageCategoryId: 'DM', name: 'Dorost' }] } })
    await h.push({
      kind: 'entry',
      entryId: 'e9',
      body: { classId: 'K1M', displayName: 'NOVAK Jan', isTeam: false, club: null, nation: null, ageCategoryId: 'DM', eventBib: null, members: [] },
    })
    await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: finished('9', 1, 90) })
    await h.push({ kind: 'attempt', phaseId: BR1, bib: '7', body: finished('7', 2, 91) })
    const messages = await h.push({ kind: 'phase-replace', phaseId: BR1, body: { attempts: [{ bib: '9', ...finished('9', 1, 90) }] } })
    const replaced = messages[0]
    expect(replaced.type).toBe('scope.replaced')
    const carried = replaced.type === 'scope.replaced' ? replaced.standings : []
    const byKey = <T extends { standingKey: string }>(list: T[]) => [...list].sort((a, b) => a.standingKey.localeCompare(b.standingKey))
    expect(carried.map((s) => s.standingKey).sort()).toEqual([`phase:${BR1}/DM`, `phase:${BR1}/all`])
    expect(byKey(carried)).toEqual(byKey(await h.store.listStandings(h.eventId, 'K1M')))
  })

  it('publishes the pair standing only once siblingPhaseId is stated', async () => {
    await h.push({ kind: 'phase', phaseId: BR2, body: phaseBody({ pair: { role: 'second', siblingPhaseId: null, combination: 'best' } }) })
    const placed = await h.push({ kind: 'attempt', phaseId: BR2, bib: '9', body: { ...finished('9', 1, 88), pairTotal: known(88) } })
    expect(standingKeys(placed)).toEqual([`phase:${BR2}/all`])
    const named = await h.push({ kind: 'phase', phaseId: BR2, body: phaseBody({ pair: { role: 'second', siblingPhaseId: BR1, combination: 'best' } }) })
    expect(types(named)).toEqual(['phase.updated', 'standing.updated'])
    expect(standingKeys(named)).toEqual([`pair:${BR2}/all`])
  })

  it('assembles the classification standing from the pushed rows, and sends nothing for the same rows', async () => {
    await h.push({ kind: 'phase', phaseId: XER, body: phaseBody({ kind: 'classification', scoringKind: 'ordinal', stage: 'classification' }) })
    const body = { rows: [{ entryId: 'e9', bib: '9', rank: 1, order: 1, decidedIn: 'F' }], asOf: OBSERVED }
    const first = await h.push({ kind: 'classification', phaseId: XER, body })
    expect(types(first)).toEqual(['standing.updated'])
    expect(await h.push({ kind: 'classification', phaseId: XER, body })).toEqual([])
  })
})

describe('ingest unit across a store restart', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'c123-live-mini-unit-test-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  async function restartBetween(first: (h: Harness) => Promise<void>, second: (h: Harness) => Promise<StampedMessage[]>) {
    const path = join(dir, 'live.db')
    let h = await open(path)
    await h.push({ kind: 'class', classId: 'K1M', body: { code: 'K1M', name: 'Muži', discipline: 'slalom', ageCategories: [] } })
    await h.push({ kind: 'phase', phaseId: BR1, body: phaseBody() })
    await first(h)
    await h.db.destroy()
    h = await open(path, h.eventId)
    try {
      return await second(h)
    } finally {
      await h.db.destroy()
    }
  }

  it('sends no standing.updated for the second of two identical pushes', async () => {
    const push = (h: Harness) => h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: finished('9', 1, 90) })
    const messages = await restartBetween(async (h) => void (await push(h)), push)
    expect(messages).toEqual([])
  })

  it('keeps an organiser correction against a bridge re-delivery of the old value', async () => {
    const correction = known({ entryId: 'e99' }, 'operator-write')
    const messages = await restartBetween(
      async (h) => {
        await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: finished('9', 1, 90) })
        await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: { entry: correction } })
      },
      async (h) => {
        const messages = await h.push({ kind: 'attempt', phaseId: BR1, bib: '9', body: { entry: known({ entryId: 'e9' }) } })
        expect((await h.store.getAttempt(h.eventId, BR1, '9'))?.entry).toEqual(correction)
        return messages
      },
    )
    expect(messages).toEqual([])
  })
})
