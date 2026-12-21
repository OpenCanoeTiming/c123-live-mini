import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify'
import type { Kysely } from 'kysely'
import type { ClassPut, EventDetails, EventStatus, PhasePut, PublicEventsResponse, PublicEventSummary } from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../../src/db/database.js'
import type { Database } from '../../src/db/schema.js'
import type { Clock } from '../../src/live/clock.js'
import { registerLive, type LiveContext } from '../../src/live/plugin.js'
import { provisionEvent, type ProvisionedEvent } from '../../src/live/provision.js'

// The calendar of CONTRACTS §8.4, `GET /public/events`, after pushes through ingest v2 (§8.3),
// on a fake Clock far from the real time, so a calendar reading `Date.now()` fails here.

const T0 = Date.parse('2026-09-15T10:00:00.000Z')
const MIN = 60_000
// The named constants of the calendar's generations (a first page is rebuilt after 5 s; a generation is kept 2 min, at most 25).
const BUILD_EVERY_MS = 5_000
const KEEP_MS = 2 * MIN
const MAX_GENERATIONS = 25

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
  live: LiveContext
  app: FastifyInstance
  clock: FakeClock
  provision(name: string): Promise<ProvisionedEvent>
  put(key: string, path: string, body: unknown): Promise<void>
  calendar(query?: string): Promise<LightMyRequestResponse>
  /** Sets the state as a request would (CONTRACTS §8.3); its routes are not part of this harness. */
  setStatus(eventId: string, status: EventStatus): Promise<void>
  /** Sets the details as live's API would (CONTRACTS §2.2): known, from an operator write. */
  setDetails(eventId: string, details: EventDetails): Promise<void>
}

async function open(): Promise<Harness> {
  const db = createDatabase(':memory:')
  await runMigrations(db)
  const app = Fastify({ logger: false })
  const clock = fakeClock()
  const live = registerLive(app, { db, clock })
  await app.ready()
  return {
    db,
    live,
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
    setStatus: (eventId, status) =>
      live.store.transaction((tx) => tx.setEventStatus(eventId, status, new Date(clock.now()).toISOString())),
    setDetails: async (eventId, details) => {
      const observed = { state: 'known', value: details, observedAt: new Date(clock.now()).toISOString(), source: 'operator-write', confidence: 'authoritative', provisional: false }
      await db.updateTable('live_events').set({ details: JSON.stringify(observed) }).where('event_id', '=', eventId).execute()
    },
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

  describe('status is the stored state; receiving is ingest recency on the injected Clock', () => {
    it('keeps a live event live an hour after its last push, with receiving false', async () => {
      const event = await h.provision('Jarní pohár')
      await h.put(event.key, 'classes/K1M', classBody())
      expect(byId(ok(await h.calendar()), event.eventId)).toMatchObject({ status: 'live', receiving: true })
      h.clock.set(T0 + 60 * MIN)
      expect(byId(ok(await h.calendar()), event.eventId)).toMatchObject({ status: 'live', receiving: false })
    })

    const cases: { name: string; after: number; receiving: boolean }[] = [
      { name: '4 min 59.999 s', after: 5 * MIN - 1, receiving: true },
      { name: 'exactly 5 min', after: 5 * MIN, receiving: false },
      { name: '5 min 0.001 s', after: 5 * MIN + 1, receiving: false },
    ]
    for (const c of cases) {
      it(`a push ${c.name} ago is live with receiving ${c.receiving}`, async () => {
        const event = await h.provision('Jarní pohár')
        await h.put(event.key, 'classes/K1M', classBody())
        h.clock.set(T0 + c.after)
        expect(byId(ok(await h.calendar()), event.eventId)).toMatchObject({ status: 'live', receiving: c.receiving })
      })
    }

    it('an event whose Phases are all official, pushed a minute ago, is live', async () => {
      const event = await h.provision('Jarní pohár')
      await h.put(event.key, 'phases/K1M_BR1', phaseBody('2026-09-15', { status: 'official' }))
      await h.put(event.key, 'phases/K1M_BR2', phaseBody('2026-09-15', { status: 'official' }))
      h.clock.set(T0 + MIN)
      expect(byId(ok(await h.calendar()), event.eventId)?.status).toBe('live')
    })

    it('an event never pushed is upcoming, not receiving, with no dateRange, subtitle, venue or image', async () => {
      const event = await h.provision('Podzimní pohár')
      expect(byId(ok(await h.calendar()), event.eventId)).toEqual({
        eventId: event.eventId,
        organiserName: 'TJ Slalom Praha',
        name: 'Podzimní pohár',
        subtitle: null,
        venue: null,
        dateRange: null,
        status: 'upcoming',
        receiving: false,
        imageUrl: null,
      })
    })

    it('leaves the state and receiving as they were after a push refused with 400', async () => {
      const event = await h.provision('Jarní pohár')
      const malformed = await h.app.inject({
        method: 'PUT',
        url: '/ingest/v2/classes/K1M',
        headers: { 'x-api-key': event.key, 'content-type': 'application/json' },
        payload: JSON.stringify({ code: 'K1M' }),
      })
      expect(malformed.statusCode).toBe(400)
      expect(byId(ok(await h.calendar()), event.eventId)).toMatchObject({ status: 'upcoming', receiving: false })

      await h.put(event.key, 'phases/K1M_XER', phaseBody('2026-09-15', { kind: 'classification', scoringKind: 'ordinal' }))
      await h.setStatus(event.eventId, 'upcoming')
      const onClassification = await h.app.inject({
        method: 'PUT',
        url: '/ingest/v2/attempts/K1M_XER/9',
        headers: { 'x-api-key': event.key, 'content-type': 'application/json' },
        payload: JSON.stringify({ status: { state: 'known', value: 'finished', observedAt: '2026-09-15T10:00:00.000Z', source: 'tcp', confidence: 'authoritative', provisional: false } }),
      })
      expect(onClassification.statusCode).toBe(400)
      expect(byId(ok(await h.calendar()), event.eventId)?.status).toBe('upcoming')
    })
  })

  describe('dateRange, subtitle and venue', () => {
    it('spans dateRange over the dates of the event’s Phases', async () => {
      const event = await h.provision('Jarní pohár')
      await h.put(event.key, 'phases/K1M_BR1', phaseBody('2026-09-20'))
      await h.put(event.key, 'phases/K1M_BR2', phaseBody('2026-09-19'))
      await h.put(event.key, 'phases/K1M_BR3', phaseBody('2026-09-21'))
      expect(byId(ok(await h.calendar()), event.eventId)?.dateRange).toEqual({ start: '2026-09-19', end: '2026-09-21' })
    })

    it('takes dateRange from the details before the first Phase, and from the Phases once there are any', async () => {
      const event = await h.provision('Jarní pohár')
      await h.setDetails(event.eventId, { subtitle: 'Český pohár', venue: 'Praha Troja', startDate: '2026-09-18', endDate: '2026-09-20' })
      expect(byId(ok(await h.calendar()), event.eventId)).toMatchObject({
        subtitle: 'Český pohár',
        venue: 'Praha Troja',
        dateRange: { start: '2026-09-18', end: '2026-09-20' },
      })
      await h.put(event.key, 'phases/K1M_BR1', phaseBody('2026-09-19'))
      expect(byId(ok(await h.calendar()), event.eventId)?.dateRange).toEqual({ start: '2026-09-19', end: '2026-09-19' })
    })

    it('serves subtitle and venue null where the details lack them', async () => {
      const event = await h.provision('Jarní pohár')
      await h.setDetails(event.eventId, { startDate: '2026-09-18', endDate: '2026-09-18' })
      expect(byId(ok(await h.calendar()), event.eventId)).toMatchObject({ subtitle: null, venue: null })
    })
  })

  describe('order and filter', () => {
    /** Live (two, by latest push), upcoming (dated by details and undated), finished and official. */
    async function mixed() {
      const older = await h.provision('Older finished')
      await h.put(older.key, 'phases/K1M_BR1', phaseBody('2026-08-01'))
      await h.setStatus(older.eventId, 'finished')
      const official = await h.provision('Official')
      await h.put(official.key, 'phases/K1M_BR1', phaseBody('2026-08-05'))
      await h.setStatus(official.eventId, 'official')
      const newer = await h.provision('Newer finished')
      await h.put(newer.key, 'phases/K1M_BR1', phaseBody('2026-08-10'))
      await h.setStatus(newer.eventId, 'finished')
      const undated = await h.provision('Upcoming undated')
      const later = await h.provision('Upcoming later')
      await h.setDetails(later.eventId, { startDate: '2026-10-10', endDate: '2026-10-11' })
      const sooner = await h.provision('Upcoming sooner')
      await h.setDetails(sooner.eventId, { startDate: '2026-10-01', endDate: '2026-10-01' })
      const liveA = await h.provision('Live A')
      await h.put(liveA.key, 'phases/K1M_BR1', phaseBody('2026-09-15'))
      h.clock.set(T0 + 10 * MIN)
      const liveB = await h.provision('Live B')
      await h.put(liveB.key, 'phases/K1M_BR1', phaseBody('2026-09-15'))
      h.clock.set(T0 + 70 * MIN)
      return {
        live: [liveB.eventId, liveA.eventId],
        upcoming: [sooner.eventId, later.eventId, undated.eventId],
        ended: [newer.eventId, official.eventId, older.eventId],
        finished: [newer.eventId, older.eventId],
        official: [official.eventId],
      }
    }

    it('orders an unfiltered list live by latest push, upcoming by start with undated last, then finished and official together by end', async () => {
      const ids = await mixed()
      const events = ok(await h.calendar()).events
      expect(events.map((e) => e.eventId)).toEqual([...ids.live, ...ids.upcoming, ...ids.ended])
      expect(events.map((e) => e.status)).toEqual(['live', 'live', 'upcoming', 'upcoming', 'upcoming', 'finished', 'official', 'finished'])
    })

    it('serves status=all as the unfiltered list and a status filter as its state alone', async () => {
      const ids = await mixed()
      expect(ok(await h.calendar('?status=all')).events).toEqual(ok(await h.calendar()).events)
      expect(ok(await h.calendar('?status=live')).events.map((e) => e.eventId)).toEqual(ids.live)
      expect(ok(await h.calendar('?status=upcoming')).events.map((e) => e.eventId)).toEqual(ids.upcoming)
      expect(ok(await h.calendar('?status=finished')).events.map((e) => e.eventId)).toEqual(ids.finished)
      expect(ok(await h.calendar('?status=official')).events.map((e) => e.eventId)).toEqual(ids.official)
    })

    it('refuses status=past with 400 validation-failed', async () => {
      const res = await h.calendar('?status=past')
      expect(res.statusCode, res.body).toBe(400)
      expect((res.json() as { error: { code: string } }).error.code).toBe('validation-failed')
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
  // One snapshot of the order per generation (CONTRACTS §8.4: the cursor is opaque): a page is cut
  // from the generation the cursor names, its fields read fresh for the page's ids.
  describe('paging from one snapshot of the order', () => {
    const idsOf = (body: PublicEventsResponse) => body.events.map((e) => e.eventId)
    const next = (body: PublicEventsResponse, limit: number) => `?limit=${limit}&cursor=${encodeURIComponent(body.nextCursor as string)}`

    /** Live events pushed one second apart: the last provisioned is the first listed. */
    async function liveEvents(n: number): Promise<ProvisionedEvent[]> {
      const events: ProvisionedEvent[] = []
      for (let i = 0; i < n; i++) {
        const event = await h.provision(`Live ${i}`)
        h.clock.set(T0 + i * 1000)
        await h.put(event.key, 'classes/K1M', classBody())
        events.push(event)
      }
      return events
    }

    it('delivers each of seven events once when a push reorders the list between two pages', async () => {
      const events = await liveEvents(7)
      const page1 = ok(await h.calendar('?limit=3'))
      expect(idsOf(page1)).toEqual([events[6], events[5], events[4]].map((e) => e.eventId))
      h.clock.set(T0 + 10_000)
      await h.put(events[0].key, 'classes/K1M', classBody())
      const page2 = ok(await h.calendar(next(page1, 3)))
      const page3 = ok(await h.calendar(next(page2, 3)))
      expect(page3.nextCursor).toBeNull()
      expect([...idsOf(page1), ...idsOf(page2), ...idsOf(page3)].sort()).toEqual(events.map((e) => e.eventId).sort())
    })

    it('delivers an event that turned finished between two pages with status finished', async () => {
      const events = await liveEvents(4)
      const page1 = ok(await h.calendar('?limit=2'))
      expect(idsOf(page1)).toEqual([events[3], events[2]].map((e) => e.eventId))
      await h.setStatus(events[2].eventId, 'finished')
      await h.setStatus(events[1].eventId, 'finished')
      const page2 = ok(await h.calendar(next(page1, 2)))
      expect(page2.events.map((e) => [e.eventId, e.status])).toEqual([
        [events[1].eventId, 'finished'],
        [events[0].eventId, 'live'],
      ])
    })

    it('reads the event list once for twenty first-page requests inside the build interval, again after it', async () => {
      await liveEvents(3)
      let reads = 0
      const transaction = h.live.store.transaction.bind(h.live.store)
      h.live.store.transaction = (fn) =>
        transaction((tx) => {
          const listEvents = tx.listEvents.bind(tx)
          tx.listEvents = () => {
            reads++
            return listEvents()
          }
          return fn(tx)
        })
      const start = h.clock.now()
      for (let i = 0; i < 20; i++) {
        h.clock.set(start + i * 100)
        ok(await h.calendar())
      }
      expect(reads).toBe(1)
      h.clock.set(start + BUILD_EVERY_MS + 1)
      ok(await h.calendar())
      expect(reads).toBe(2)
    })

    it('answers a cursor whose generation is gone from the newest order at the same position, and an unreadable one with 400', async () => {
      const events = await liveEvents(3)
      const page1 = ok(await h.calendar('?limit=1'))
      h.clock.set(T0 + KEEP_MS + 10_000)
      await h.put(events[0].key, 'classes/K1M', classBody())
      const page2 = ok(await h.calendar(next(page1, 1)))
      expect(idsOf(page2)).toEqual([events[2].eventId])
      const legacy = ok(await h.calendar(`?limit=1&cursor=${encodeURIComponent('eyJvZmZzZXQiOjF9')}`))
      expect(idsOf(legacy)).toEqual([events[2].eventId])
      for (const cursor of ['not-base64-json', Buffer.from('{"g":"x"}').toString('base64url')]) {
        const res = await h.calendar(`?cursor=${encodeURIComponent(cursor)}`)
        expect(res.statusCode, res.body).toBe(400)
        expect(res.json()).toMatchObject({ error: { code: 'validation-failed' } })
      }
    })

    it('keeps no more generations than the bound for a thousand first-page requests over the kept time', async () => {
      await liveEvents(2)
      const start = h.clock.now()
      for (let i = 0; i < 1000; i++) {
        h.clock.set(start + Math.floor((i * KEEP_MS) / 1000))
        ok(await h.calendar())
      }
      expect(h.live.calendarGenerations.size()).toBeLessThanOrEqual(MAX_GENERATIONS)
    })
  })
})
