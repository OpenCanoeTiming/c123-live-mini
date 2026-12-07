import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Kysely } from 'kysely'
import type { Attempt, Class, Entry, LivePhase, Observed } from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../db/database.js'
import type { Database } from '../db/schema.js'
import { provisionEvent, resolveKey, revokeKey } from './provision.js'
import { createLiveStore, type LiveStore } from './store.js'

const NOT_YET = { state: 'not-yet' } as const
const AT = '2026-04-04T09:00:00Z'

function known<T>(value: T): Observed<T> {
  return { state: 'known', value, observedAt: AT, source: 'bridge', confidence: 'authoritative', provisional: false }
}

function cls(eventId: string, name: string): Class {
  return { classId: 'K1M', eventId, code: 'K1M', name: known(name), discipline: 'slalom', ageCategories: known([]) }
}

function phase(title: string): LivePhase {
  return {
    phaseId: 'K1M_ST_BR1_6',
    classId: 'K1M',
    kind: 'race',
    scoringKind: 'duration',
    pair: null,
    heats: false,
    stage: 'run',
    date: '2026-04-04',
    courseId: known('1'),
    scheduledStart: NOT_YET,
    programmeOrder: NOT_YET,
    title: known(title),
    status: known('scheduled'),
  }
}

function entry(displayName: string): Entry {
  return {
    entryId: '42',
    classId: 'K1M',
    displayName: known(displayName),
    members: NOT_YET,
    club: NOT_YET,
    nation: NOT_YET,
    ageCategoryId: NOT_YET,
    eventBib: NOT_YET,
    isTeam: known(false),
  }
}

function attempt(startOrder: number): Attempt {
  return {
    attemptId: 'K1M_ST_BR1_6:7',
    phaseId: 'K1M_ST_BR1_6',
    bib: '7',
    entry: known({ entryId: '42' }),
    run: known(1),
    startOrder: known(startOrder),
    scheduledStart: NOT_YET,
    heat: NOT_YET,
    startLane: NOT_YET,
    status: known('not-started'),
    outcome: NOT_YET,
    gates: NOT_YET,
    splits: NOT_YET,
    faults: NOT_YET,
    courseOrder: NOT_YET,
    timeToBeat: NOT_YET,
    placement: NOT_YET,
    pairTotal: NOT_YET,
    countingRun: NOT_YET,
    underReview: known(false),
    qualified: NOT_YET,
  }
}

async function memoryDb(): Promise<Kysely<Database>> {
  const db = createDatabase(':memory:')
  await runMigrations(db)
  return db
}

describe('live store: provisioning and keys', () => {
  let db: Kysely<Database>

  beforeEach(async () => {
    db = await memoryDb()
  })
  afterEach(async () => {
    await db.destroy()
  })

  it('provisions an event whose key resolves to exactly its (organiserId, eventId)', async () => {
    const a = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
    const b = await provisionEvent(db, { organiserName: 'KK Brno', name: 'Jarní pohár' })

    expect(a.eventId).not.toBe(b.eventId)
    expect(a.key).not.toBe(b.key)
    expect(await resolveKey(db, a.key)).toEqual({ status: 'ok', organiserId: a.organiserId, eventId: a.eventId })
    expect(await resolveKey(db, b.key)).toEqual({ status: 'ok', organiserId: b.organiserId, eventId: b.eventId })
  })

  it('resolves an unknown key as unknown', async () => {
    await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
    expect(await resolveKey(db, 'not-a-key')).toEqual({ status: 'unknown' })
    expect(await resolveKey(db, '')).toEqual({ status: 'unknown' })
  })

  it('resolves a revoked key as revoked, and leaves the other keys alone', async () => {
    const a = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'A' })
    const b = await provisionEvent(db, { organiserName: 'KK Brno', name: 'B' })

    expect(await revokeKey(db, a.key)).toBe(true)
    expect(await resolveKey(db, a.key)).toEqual({ status: 'revoked' })
    expect((await resolveKey(db, b.key)).status).toBe('ok')
    expect(await revokeKey(db, 'not-a-key')).toBe(false)
  })

  it('never stores the key in clear', async () => {
    const a = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'A' })
    const rows = await db.selectFrom('live_keys').selectAll().execute()

    expect(rows).toHaveLength(1)
    const stored = JSON.stringify(rows)
    expect(stored).not.toContain(a.key)
  })

  it('stores the Event with organiserName, name, details not-yet and birthDatePublication year by default', async () => {
    const store = createLiveStore(db)
    const a = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
    const b = await provisionEvent(db, { organiserName: 'KK Brno', name: 'Podzim', birthDatePublication: 'full' })

    expect(await store.getEvent(a.eventId)).toEqual({
      event: { eventId: a.eventId, organiserId: a.organiserId, name: 'Jarní pohár', details: NOT_YET },
      organiserName: 'TJ Slalom Praha',
      birthDatePublication: 'year',
    })
    expect((await store.getEvent(b.eventId))?.birthDatePublication).toBe('full')
    expect(await store.getEvent('evt_unknown')).toBeUndefined()
  })
})

describe('live store: tenant isolation under equal local ids', () => {
  let db: Kysely<Database>
  let store: LiveStore
  let a: string
  let b: string

  beforeEach(async () => {
    db = await memoryDb()
    store = createLiveStore(db)
    a = (await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'A' })).eventId
    b = (await provisionEvent(db, { organiserName: 'KK Brno', name: 'B' })).eventId
  })
  afterEach(async () => {
    await db.destroy()
  })

  it('keeps each event its own Class', async () => {
    await store.transaction(async (tx) => {
      await tx.putClass(a, cls(a, 'Muži A'))
      await tx.putClass(b, cls(b, 'Muži B'))
    })
    await store.transaction((tx) => tx.putClass(a, cls(a, 'Muži A2')))

    expect(await store.getClass(a, 'K1M')).toEqual(cls(a, 'Muži A2'))
    expect(await store.getClass(b, 'K1M')).toEqual(cls(b, 'Muži B'))
    expect(await store.listClasses(b)).toEqual([cls(b, 'Muži B')])
  })

  it('keeps each event its own Phase', async () => {
    await store.transaction(async (tx) => {
      await tx.putPhase(a, phase('A 1st run'))
      await tx.putPhase(b, phase('B 1st run'))
    })
    await store.transaction((tx) => tx.putPhase(a, phase('A 1st run, again')))

    expect(await store.getPhase(a, 'K1M_ST_BR1_6')).toEqual(phase('A 1st run, again'))
    expect(await store.getPhase(b, 'K1M_ST_BR1_6')).toEqual(phase('B 1st run'))
    expect(await store.listPhases(b, 'K1M')).toEqual([phase('B 1st run')])

    await store.transaction((tx) => tx.deletePhase(a, 'K1M_ST_BR1_6'))
    expect(await store.getPhase(a, 'K1M_ST_BR1_6')).toBeUndefined()
    expect(await store.getPhase(b, 'K1M_ST_BR1_6')).toEqual(phase('B 1st run'))
  })

  it('keeps each event its own Entry', async () => {
    await store.transaction(async (tx) => {
      await tx.putEntry(a, entry('NOVÁK Jan'))
      await tx.putEntry(b, entry('SVOBODA Petr'))
    })
    await store.transaction((tx) => tx.putEntry(a, entry('NOVÁK Jan ml.')))

    expect(await store.getEntry(a, '42')).toEqual(entry('NOVÁK Jan ml.'))
    expect(await store.getEntry(b, '42')).toEqual(entry('SVOBODA Petr'))
    expect(await store.listEntries(b, 'K1M')).toEqual([entry('SVOBODA Petr')])
  })

  it('keeps each event its own Attempt', async () => {
    await store.transaction(async (tx) => {
      await tx.putAttempt(a, attempt(1))
      await tx.putAttempt(b, attempt(2))
    })
    await store.transaction((tx) => tx.putAttempt(a, attempt(3)))

    expect(await store.getAttempt(a, 'K1M_ST_BR1_6', '7')).toEqual(attempt(3))
    expect(await store.getAttempt(b, 'K1M_ST_BR1_6', '7')).toEqual(attempt(2))
    expect(await store.listAttempts(b, 'K1M_ST_BR1_6')).toEqual([attempt(2)])

    await store.transaction((tx) => tx.deleteAttempt(a, 'K1M_ST_BR1_6', '7'))
    expect(await store.getAttempt(a, 'K1M_ST_BR1_6', '7')).toBeUndefined()
    expect(await store.getAttempt(b, 'K1M_ST_BR1_6', '7')).toEqual(attempt(2))
  })

  it('gives no access to another event’s resources', async () => {
    await store.transaction(async (tx) => {
      await tx.putClass(a, cls(a, 'Muži A'))
      await tx.putPhase(a, phase('A 1st run'))
      await tx.putEntry(a, entry('NOVÁK Jan'))
      await tx.putAttempt(a, attempt(1))
    })

    expect(await store.getClass(b, 'K1M')).toBeUndefined()
    expect(await store.getPhase(b, 'K1M_ST_BR1_6')).toBeUndefined()
    expect(await store.getEntry(b, '42')).toBeUndefined()
    expect(await store.getAttempt(b, 'K1M_ST_BR1_6', '7')).toBeUndefined()
    expect(await store.listClasses(b)).toEqual([])
    expect(await store.listAttempts(b, 'K1M_ST_BR1_6')).toEqual([])
  })

  it('reads a Course’s layout, slots and captions as not-yet until something sets them', async () => {
    const body = {
      courseId: '1',
      eventId: a,
      gates: known([{ number: 1, kind: 'downstream' as const }]),
      sectorEndsAfterGate: known([]),
      splitsAfterGate: known([]),
    }
    await store.transaction((tx) => tx.putCourse(a, body))

    expect(await store.getCourse(a, '1')).toEqual({ ...body, layout: NOT_YET, slots: NOT_YET, captions: NOT_YET })
    expect(await store.getCourse(b, '1')).toBeUndefined()
  })
})

describe('live store: seq', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'c123-live-mini-seq-test-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('is strictly increasing and never lower after the database is closed and reopened', async () => {
    const path = join(dir, 'live.db')
    let db = createDatabase(path)
    await runMigrations(db)
    let store = createLiveStore(db)

    const first = await store.transaction((tx) => tx.nextSeq())
    const second = await store.transaction((tx) => tx.nextSeq())
    expect(second).toBeGreaterThan(first)
    expect(await store.currentSeq()).toBe(second)
    await db.destroy()

    db = createDatabase(path)
    await runMigrations(db)
    store = createLiveStore(db)
    expect(await store.currentSeq()).toBe(second)
    const third = await store.transaction((tx) => tx.nextSeq())
    expect(third).toBeGreaterThan(second)
    await db.destroy()
  })

  it('is persisted in the same transaction as the change it stamps', async () => {
    const db = await memoryDb()
    const store = createLiveStore(db)
    const { eventId } = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'A' })
    const before = await store.currentSeq()

    await expect(
      store.transaction(async (tx) => {
        await tx.putClass(eventId, cls(eventId, 'Muži'))
        await tx.nextSeq()
        throw new Error('rolled back')
      })
    ).rejects.toThrow('rolled back')

    expect(await store.currentSeq()).toBe(before)
    expect(await store.getClass(eventId, 'K1M')).toBeUndefined()
    await db.destroy()
  })
})

describe('live store: the event state (CONTRACTS §8.3)', () => {
  let db: Kysely<Database>

  beforeEach(async () => {
    db = await memoryDb()
  })
  afterEach(async () => {
    await db.destroy()
  })

  it('starts a provisioned event upcoming, its change time the creation time', async () => {
    const store = createLiveStore(db)
    const a = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
    const row = await db.selectFrom('live_events').select('created_at').where('event_id', '=', a.eventId).executeTakeFirstOrThrow()
    expect(await store.getEventState(a.eventId)).toEqual({ status: 'upcoming', statusChangedAt: row.created_at, lastPushAt: null })
    expect(await store.getEventState('evt_nope')).toBeUndefined()
  })

  it('sets the state on request, with the time it changed, and keeps the time when the state is the same', async () => {
    const store = createLiveStore(db)
    const a = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
    await store.transaction((tx) => tx.setEventStatus(a.eventId, 'official', '2026-09-20T16:00:00.000Z'))
    expect(await store.getEventState(a.eventId)).toMatchObject({ status: 'official', statusChangedAt: '2026-09-20T16:00:00.000Z' })
    await store.transaction((tx) => tx.setEventStatus(a.eventId, 'official', '2026-09-20T17:00:00.000Z'))
    expect(await store.getEventState(a.eventId)).toMatchObject({ status: 'official', statusChangedAt: '2026-09-20T16:00:00.000Z' })
    const listed = (await store.listEvents()).find((e) => e.event.eventId === a.eventId)
    expect(listed).toMatchObject({ status: 'official', statusChangedAt: '2026-09-20T16:00:00.000Z', lastPushAt: null })
  })

  it('migrates existing events: upcoming where nothing was ever pushed, finished otherwise', async () => {
    const m017 = await import('../db/migrations/017_live_event_status.js')
    await m017.down(db as unknown as Kysely<unknown>)
    const never = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Never pushed' })
    const pushed = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Pushed' })
    await db.updateTable('live_events').set({ last_push_at: '2026-09-20T15:00:00.000Z' }).where('event_id', '=', pushed.eventId).execute()
    await m017.up(db as unknown as Kysely<unknown>)
    const store = createLiveStore(db)
    expect((await store.getEventState(never.eventId))?.status).toBe('upcoming')
    expect(await store.getEventState(pushed.eventId)).toEqual({
      status: 'finished',
      statusChangedAt: '2026-09-20T15:00:00.000Z',
      lastPushAt: '2026-09-20T15:00:00.000Z',
    })
  })
})
