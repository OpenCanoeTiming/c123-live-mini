import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Kysely } from 'kysely'
import type { EventStatus, Observed, PhasePut, PhaseStatus } from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../db/database.js'
import type { Database } from '../db/schema.js'
import { createLiveBus } from './bus.js'
import type { Clock } from './clock.js'
import { provisionEvent } from './provision.js'
import { createLiveStore, type LiveStore } from './store.js'
import { ingest, type LiveChange } from './unit.js'

// The event's state and the three rules that move it without a person (CONTRACTS §8.3; RULINGS
// R-35), inside the ingest unit, on a real database. The races-over cases follow the recorded ends
// of 2026-09-20-2026-nkz-20ne (every race official: finished) and of the first day of the same
// file, 2026-09-19-2026-nkz-19so (the second day's races still scheduled: live overnight).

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

function known<T>(value: T): Observed<T> {
  return { state: 'known', value, observedAt: OBSERVED, source: 'tcp', confidence: 'authoritative', provisional: false }
}

function phaseBody(status: PhaseStatus, over: Partial<PhasePut> = {}): PhasePut {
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
    status,
    ...over,
  }
}

const phase = (phaseId: string, status: PhaseStatus, over: Partial<PhasePut> = {}): LiveChange => ({
  kind: 'phase',
  phaseId,
  body: phaseBody(status, over),
})
const classification = (phaseId: string, status: PhaseStatus): LiveChange =>
  phase(phaseId, status, { kind: 'classification', scoringKind: 'ordinal', stage: 'final' })
const classPush: LiveChange = { kind: 'class', classId: 'K1M', body: { code: 'K1M', name: 'Muži', discipline: 'slalom', ageCategories: [] } }

describe('the event state', () => {
  let db: Kysely<Database>
  let store: LiveStore
  let eventId: string
  const clock = fakeClock()

  const push = (change: LiveChange) => ingest({ store, bus: createLiveBus(), clock }, eventId, change)
  const status = async (): Promise<EventStatus | undefined> => (await store.getEventState(eventId))?.status
  const request = (next: EventStatus) =>
    store.transaction((tx) => tx.setEventStatus(eventId, next, new Date(clock.now()).toISOString()))

  beforeEach(async () => {
    db = createDatabase(':memory:')
    await runMigrations(db)
    store = createLiveStore(db)
    eventId = (await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })).eventId
  })
  afterEach(async () => {
    await db.destroy()
  })

  describe('first data', () => {
    it('starts upcoming, and the first Class push makes it live', async () => {
      expect(await status()).toBe('upcoming')
      await push(classPush)
      expect(await status()).toBe('live')
    })

    it('makes a state set back to upcoming live again at the next push', async () => {
      await push(classPush)
      await request('upcoming')
      expect(await status()).toBe('upcoming')
      await push({ kind: 'entry', entryId: 'e1', body: { classId: 'K1M', displayName: 'NOVÁK Jan', isTeam: false, club: null, nation: null, ageCategoryId: null, eventBib: null, members: [] } })
      expect(await status()).toBe('live')
    })

    it('stores the time the state last changed, and keeps it while the state holds', async () => {
      const before = (await store.getEventState(eventId))?.statusChangedAt
      await push(classPush)
      const changed = (await store.getEventState(eventId))?.statusChangedAt
      expect(changed).not.toBe(before)
      expect(changed).toBe((await store.getEventState(eventId))?.lastPushAt)
      await push(phase('BR1', 'running'))
      expect((await store.getEventState(eventId))?.statusChangedAt).toBe(changed)
    })
  })

  describe('races over', () => {
    it('finishes the event with the push that makes the last held race Phase unofficial', async () => {
      await push(phase('BR1', 'official'))
      await push(phase('BR2', 'official'))
      await push(phase('BR3', 'running'))
      expect(await status()).toBe('live')
      await push(phase('BR3', 'unofficial'))
      expect(await status()).toBe('finished')
    })

    it('stays live while a fourth race Phase is scheduled', async () => {
      await push(phase('BR1', 'official'))
      await push(phase('BR2', 'official'))
      await push(phase('BR3', 'running'))
      await push(phase('BR4', 'scheduled'))
      await push(phase('BR3', 'unofficial'))
      expect(await status()).toBe('live')
    })

    it('is not held by a scheduled Phase of kind classification', async () => {
      await push(phase('BR1', 'official'))
      await push(phase('BR2', 'running'))
      await push(classification('XER', 'scheduled'))
      await push(phase('BR2', 'unofficial'))
      expect(await status()).toBe('finished')
    })

    it('finishes the event with the DELETE of the last scheduled race Phase', async () => {
      await push(phase('BR1', 'official'))
      await push(phase('BR2', 'scheduled'))
      expect(await status()).toBe('live')
      await push({ kind: 'phase-delete', phaseId: 'BR2' })
      expect(await status()).toBe('finished')
    })

    it('stays live while a race Phase is paused', async () => {
      await push(phase('BR1', 'official'))
      await push(phase('BR2', 'running'))
      await push(phase('BR3', 'running'))
      await push(phase('BR3', 'paused'))
      await push(phase('BR2', 'unofficial'))
      expect(await status()).toBe('live')
    })

    it('stays live when the DELETE of the only race Phase leaves the event with no race Phase', async () => {
      await push(phase('BR1', 'scheduled'))
      await push(classification('XER', 'official'))
      await push({ kind: 'phase-delete', phaseId: 'BR1' })
      expect(await status()).toBe('live')
    })

    it('leaves a first burst into a new event live after each push, an official Phase and then a scheduled one', async () => {
      await push(phase('BR1', 'official'))
      expect(await status()).toBe('live')
      await push(phase('BR2', 'scheduled'))
      expect(await status()).toBe('live')
    })

    it('leaves a first burst live when its Class comes first and an official Phase is created next', async () => {
      await push(classPush)
      await push(phase('BR1', 'official'))
      expect(await status()).toBe('live')
      await push(phase('BR2', 'official'))
      expect(await status()).toBe('live')
      await push(phase('BR2', 'scheduled'))
      expect(await status()).toBe('live')
    })
  })

  describe('racing again, and only then', () => {
    async function finishedEvent(): Promise<void> {
      await push(phase('BR1', 'running'))
      await push({ kind: 'attempt', phaseId: 'BR1', bib: '9', body: { entry: known({ entryId: 'e9' }), status: known('finished') } })
      await push(phase('BR1', 'unofficial'))
      expect(await status()).toBe('finished')
    }

    it('makes a finished event live when a race Phase goes running', async () => {
      await finishedEvent()
      await push(phase('BR1', 'running'))
      expect(await status()).toBe('live')
    })

    it('leaves it finished on an Attempt correction, an identical re-push of a Phase and a Phase replace', async () => {
      await finishedEvent()
      await push({ kind: 'attempt', phaseId: 'BR1', bib: '9', body: { status: known('did-not-start') } })
      expect(await status()).toBe('finished')
      await push(phase('BR1', 'unofficial'))
      expect(await status()).toBe('finished')
      await push({ kind: 'phase-replace', phaseId: 'BR1', body: { attempts: [{ bib: '9', entry: known({ entryId: 'e9' }), status: known('finished') }] } })
      expect(await status()).toBe('finished')
    })
  })

  describe('racing again, by a person setting finished', () => {
    it('leaves a finished event finished on a re-push of a race Phase that is already running', async () => {
      await push(phase('BR1', 'running'))
      await request('finished')
      await push(phase('BR1', 'running'))
      expect(await status()).toBe('finished')
      await push(phase('BR1', 'running', { title: 'Run 1' }))
      expect(await status()).toBe('finished')
    })
  })

  describe('official holds', () => {
    it('moves an official event by no push, a race Phase going running included', async () => {
      await push(phase('BR1', 'unofficial'))
      await request('official')
      await push(classPush)
      expect(await status()).toBe('official')
      await push(phase('BR1', 'running'))
      expect(await status()).toBe('official')
      await push(phase('BR1', 'official'))
      expect(await status()).toBe('official')
    })
  })
})
