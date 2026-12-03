import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify'
import type { Kysely } from 'kysely'
import type { ClassPut, PhasePut, PublicEventsResponse, PublicEventSummary } from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../../src/db/database.js'
import type { Database } from '../../src/db/schema.js'
import type { Clock } from '../../src/live/clock.js'
import { registerLive } from '../../src/live/plugin.js'
import { provisionEvent, type ProvisionedEvent } from '../../src/live/provision.js'

// The calendar of CONTRACTS §8.4, `GET /public/events`, after pushes through ingest v2 (§8.3),
// on a fake Clock far from the real time, so a calendar reading `Date.now()` fails here.

const T0 = Date.parse('2026-09-15T10:00:00.000Z')
const MIN = 60_000

interface FakeClock extends Clock {
  set(ms: number): void
}

function fakeClock(): FakeClock {
  let now = T0
  return {
    now: () => now,
    set: (ms) => {
      now = ms
    },
    setTimeout: () => {
      throw new Error('no timers here')
    },
    clearTimeout: () => undefined,
  }
}

const classBody = (): ClassPut => ({ code: 'K1M', name: 'Muži K1', discipline: 'slalom', ageCategories: [] })

const phaseBody = (date: string, over: Partial<PhasePut> = {}): PhasePut => ({
  classId: 'K1M',
  kind: 'race',
  stage: 'run',
  scoringKind: 'duration',
  pair: { role: 'first', siblingPhaseId: null, combination: 'best' },
  heats: false,
  date,
  courseId: null,
  scheduledStart: null,
  programmeOrder: 1,
  title: null,
  status: 'running',
  ...over,
})

interface Harness {
  db: Kysely<Database>
  app: FastifyInstance
  clock: FakeClock
  provision(name: string): Promise<ProvisionedEvent>
  put(key: string, path: string, body: unknown): Promise<void>
  calendar(query?: string): Promise<LightMyRequestResponse>
}

async function open(): Promise<Harness> {
  const db = createDatabase(':memory:')
  await runMigrations(db)
  const app = Fastify({ logger: false })
  const clock = fakeClock()
  registerLive(app, { db, clock })
  await app.ready()
  return {
    db,
    app,
    clock,
    provision: (name) => provisionEvent(db, { organiserName: 'TJ Slalom Praha', name }),
    put: async (key, path, body) => {
      const r = await app.inject({
        method: 'PUT',
        url: `/ingest/v2/${path}`,
        headers: { 'x-api-key': key, 'content-type': 'application/json' },
        payload: JSON.stringify(body),
      })
      expect(r.statusCode, r.body).toBeLessThan(300)
    },
    calendar: (query = '') => app.inject({ method: 'GET', url: `/public/events${query}` }),
  }
}

function ok(res: LightMyRequestResponse): PublicEventsResponse {
  expect(res.statusCode, res.body).toBe(200)
  const body = res.json() as PublicEventsResponse
  expect(Number.isInteger(body.asOfSeq)).toBe(true)
  expect(Object.keys(body)).toContain('nextCursor')
  return body
}

function byId(body: PublicEventsResponse, eventId: string): PublicEventSummary | undefined {
  return body.events.find((e) => e.eventId === eventId)
}

describe('GET /public/events', () => {
  let h: Harness

  beforeEach(async () => {
    h = await open()
  })
  afterEach(async () => {
    await h.app.close()
    await h.db.destroy()
  })

  describe('status from ingest recency on the injected Clock', () => {
    const cases: { name: string; after: number; status: 'live' | 'past' }[] = [
      { name: '4 min 59.999 s', after: 5 * MIN - 1, status: 'live' },
      { name: 'exactly 5 min', after: 5 * MIN, status: 'past' },
      { name: '5 min 0.001 s', after: 5 * MIN + 1, status: 'past' },
    ]
    for (const c of cases) {
      it(`a push ${c.name} ago is ${c.status}`, async () => {
        const event = await h.provision('Jarní pohár')
        await h.put(event.key, 'classes/K1M', classBody())
        h.clock.set(T0 + c.after)
        expect(byId(ok(await h.calendar()), event.eventId)?.status).toBe(c.status)
      })
    }

    it('an event whose Phases are all official, pushed a minute ago, is live', async () => {
      const event = await h.provision('Jarní pohár')
      await h.put(event.key, 'phases/K1M_BR1', phaseBody('2026-09-15', { status: 'official' }))
      await h.put(event.key, 'phases/K1M_BR2', phaseBody('2026-09-15', { status: 'official' }))
      h.clock.set(T0 + MIN)
      expect(byId(ok(await h.calendar()), event.eventId)?.status).toBe('live')
    })

    it('an event never pushed is upcoming with no dateRange', async () => {
      const event = await h.provision('Podzimní pohár')
      expect(byId(ok(await h.calendar()), event.eventId)).toEqual({
        eventId: event.eventId,
        organiserName: 'TJ Slalom Praha',
        name: 'Podzimní pohár',
        dateRange: null,
        status: 'upcoming',
      })
    })
  })

  it('spans dateRange over the dates of the event’s Phases', async () => {
    const event = await h.provision('Jarní pohár')
    await h.put(event.key, 'phases/K1M_BR1', phaseBody('2026-09-20'))
    await h.put(event.key, 'phases/K1M_BR2', phaseBody('2026-09-19'))
    await h.put(event.key, 'phases/K1M_BR3', phaseBody('2026-09-21'))
    expect(byId(ok(await h.calendar()), event.eventId)?.dateRange).toEqual({ start: '2026-09-19', end: '2026-09-21' })
  })

  describe('order and filter', () => {
    async function mixed(): Promise<{ live: string; upcoming: string[]; past: string[] }> {
      const older = await h.provision('Older past')
      await h.put(older.key, 'phases/K1M_BR1', phaseBody('2026-08-01'))
      const newer = await h.provision('Newer past')
      await h.put(newer.key, 'phases/K1M_BR1', phaseBody('2026-08-10'))
      const up1 = await h.provision('Upcoming 1')
      const up2 = await h.provision('Upcoming 2')
      h.clock.set(T0 + 10 * MIN)
      const live = await h.provision('Live')
      await h.put(live.key, 'phases/K1M_BR1', phaseBody('2026-09-15'))
      h.clock.set(T0 + 11 * MIN)
      return { live: live.eventId, upcoming: [up1.eventId, up2.eventId], past: [newer.eventId, older.eventId] }
    }

    it('orders an unfiltered list live, then upcoming, then past by most recent end', async () => {
      const ids = await mixed()
      const events = ok(await h.calendar()).events
      expect(events.map((e) => e.status)).toEqual(['live', 'upcoming', 'upcoming', 'past', 'past'])
      expect(events[0].eventId).toBe(ids.live)
      expect(events.slice(1, 3).map((e) => e.eventId).sort()).toEqual([...ids.upcoming].sort())
      expect(events.slice(3).map((e) => e.eventId)).toEqual(ids.past)
    })

    it('serves status=all as the unfiltered list and a status filter as its group alone', async () => {
      const ids = await mixed()
      expect(ok(await h.calendar('?status=all')).events).toEqual(ok(await h.calendar()).events)
      expect(ok(await h.calendar('?status=past')).events.map((e) => e.eventId)).toEqual(ids.past)
      expect(ok(await h.calendar('?status=live')).events.map((e) => e.eventId)).toEqual([ids.live])
    })

    it('answers no match with an empty list, never 404', async () => {
      await h.provision('Upcoming')
      const body = ok(await h.calendar('?status=live'))
      expect(body.events).toEqual([])
      expect(body.nextCursor).toBeNull()
    })

    it('answers an empty calendar with an empty list', async () => {
      const body = ok(await h.calendar())
      expect(body.events).toEqual([])
      expect(body.nextCursor).toBeNull()
    })
  })

  describe('paging', () => {
    it('walks the list by cursor, with nextCursor null on the last page', async () => {
      for (let i = 0; i < 5; i++) await h.provision(`Event ${i}`)
      const whole = ok(await h.calendar()).events.map((e) => e.eventId)
      const walked: string[] = []
      let cursor: string | null = null
      let pages = 0
      do {
        const query: string = cursor === null ? '?limit=2' : `?limit=2&cursor=${encodeURIComponent(cursor)}`
        const body = ok(await h.calendar(query))
        walked.push(...body.events.map((e) => e.eventId))
        cursor = body.nextCursor
        pages++
      } while (cursor !== null && pages < 10)
      expect(pages).toBe(3)
      expect(walked).toEqual(whole)
    })

    it('defaults limit to 50 and caps it at 200', async () => {
      for (let i = 0; i < 201; i++) await h.provision(`Event ${i}`)
      const first = ok(await h.calendar())
      expect(first.events).toHaveLength(50)
      expect(typeof first.nextCursor).toBe('string')
      const capped = ok(await h.calendar('?limit=500'))
      expect(capped.events).toHaveLength(200)
      expect(typeof capped.nextCursor).toBe('string')
      const last = ok(await h.calendar(`?limit=200&cursor=${encodeURIComponent(capped.nextCursor as string)}`))
      expect(last.events).toHaveLength(1)
      expect(last.nextCursor).toBeNull()
    })
  })
})
