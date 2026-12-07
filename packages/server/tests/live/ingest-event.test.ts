import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify'
import type { Kysely } from 'kysely'
import type {
  AdminEvent,
  AdminEventCreateResponse,
  AdminEventResponse,
  ClassPut,
  ErrorEnvelope,
  EventDetails,
  EventPutResponse,
  PhasePut,
  PublicEventResponse,
  PublicEventsResponse,
} from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../../src/db/database.js'
import type { Database } from '../../src/db/schema.js'
import type { StampedMessage } from '../../src/live/bus.js'
import type { Clock } from '../../src/live/clock.js'
import { registerLive, type LiveContext } from '../../src/live/plugin.js'

// The event resource `PUT /ingest/v2/event` (CONTRACTS §8.3) under the event's key (§8.1):
// `name`, `details` (set whole, `known` from an operator write, §2.2) and the state; not results
// data, so it moves neither the state nor `receiving` (§8.4), and it emits nothing.

const MASTER = 'master-secret-for-tests'
const T0 = Date.parse('2026-09-15T10:00:00.000Z')
const AT = new Date(T0).toISOString()

const clock: Clock = {
  now: () => T0,
  setTimeout: () => 0 as unknown as ReturnType<Clock['setTimeout']>,
  clearTimeout: () => undefined,
}

const DETAILS: EventDetails = { subtitle: 'Český pohár', venue: 'Troja', facility: 'Kanál', startDate: '2026-09-19', endDate: '2026-09-20' }

const classBody = (): ClassPut => ({ code: 'K1M', name: 'Muži K1', discipline: 'slalom', ageCategories: [] })

const phaseBody = (status: PhasePut['status']): PhasePut => ({
  classId: 'K1M',
  kind: 'race',
  stage: 'run',
  scoringKind: 'duration',
  pair: null,
  heats: false,
  date: '2026-09-19',
  courseId: null,
  scheduledStart: null,
  programmeOrder: 1,
  title: null,
  status,
})

interface Harness {
  db: Kysely<Database>
  app: FastifyInstance
  live: LiveContext
  create(name: string): Promise<AdminEventCreateResponse>
  admin(method: string, path: string): Promise<LightMyRequestResponse>
  event(headers: Record<string, string>, body: unknown): Promise<LightMyRequestResponse>
  push(key: string, path: string, body: unknown): Promise<LightMyRequestResponse>
  get(url: string): Promise<LightMyRequestResponse>
}

async function open(): Promise<Harness> {
  const db = createDatabase(':memory:')
  await runMigrations(db)
  const app = Fastify({ logger: false })
  const live = registerLive(app, { db, clock, masterPasswords: [MASTER] })
  await app.ready()
  const json = { 'content-type': 'application/json' }
  return {
    db,
    app,
    live,
    create: async (name) => {
      const r = await app.inject({
        method: 'POST',
        url: '/admin/v1/events',
        headers: { 'x-master-key': MASTER, ...json },
        payload: JSON.stringify({ organiserName: 'TJ Slalom Praha', name }),
      })
      expect(r.statusCode, r.body).toBe(201)
      return r.json() as AdminEventCreateResponse
    },
    admin: (method, path) => app.inject({ method: method as 'GET', url: `/admin/v1${path}`, headers: { 'x-master-key': MASTER } }),
    event: (headers, body) =>
      app.inject({ method: 'PUT', url: '/ingest/v2/event', headers: { ...headers, ...json }, payload: JSON.stringify(body) }),
    push: (key, path, body) =>
      app.inject({ method: 'PUT', url: `/ingest/v2/${path}`, headers: { 'x-api-key': key, ...json }, payload: JSON.stringify(body) }),
    get: (url) => app.inject({ method: 'GET', url }),
  }
}

function code(res: LightMyRequestResponse): string {
  return (res.json() as ErrorEnvelope).error.code
}

async function read(h: Harness, eventId: string): Promise<AdminEvent> {
  const r = await h.admin('GET', `/events/${eventId}`)
  expect(r.statusCode, r.body).toBe(200)
  return (r.json() as AdminEventResponse).event
}

async function summary(h: Harness, eventId: string): Promise<PublicEventsResponse['events'][number] | undefined> {
  const r = await h.get('/public/events')
  expect(r.statusCode, r.body).toBe(200)
  return (r.json() as PublicEventsResponse).events.find((e) => e.eventId === eventId)
}

describe('the event resource PUT /ingest/v2/event (CONTRACTS §8.3)', () => {
  let h: Harness

  beforeEach(async () => {
    h = await open()
  })
  afterEach(async () => {
    await h.app.close()
    await h.db.destroy()
  })

  describe('the credential (§8.1)', () => {
    it('answers 401 without a key and 401 to the master credential in place of a key, changing nothing', async () => {
      const created = await h.create('Jarní pohár')
      const noKey = await h.event({}, { name: 'X' })
      expect(noKey.statusCode, noKey.body).toBe(401)
      expect(code(noKey)).toBe('unauthorized')
      for (const headers of [{ 'x-master-key': MASTER }, { 'x-api-key': MASTER }]) {
        const r = await h.event(headers, { name: 'X' })
        expect(r.statusCode, r.body).toBe(401)
        expect(code(r)).toBe('unauthorized')
      }
      expect((await read(h, created.event.eventId)).name).toBe('Jarní pohár')
    })

    it('answers 403 forbidden to a revoked key, changing nothing', async () => {
      const created = await h.create('Jarní pohár')
      const revoked = await h.admin('DELETE', `/events/${created.event.eventId}/keys/${created.key.keyId}`)
      expect(revoked.statusCode, revoked.body).toBe(204)
      const r = await h.event({ 'x-api-key': created.key.apiKey }, { name: 'X', details: DETAILS })
      expect(r.statusCode, r.body).toBe(403)
      expect(code(r)).toBe('forbidden')
      const event = await read(h, created.event.eventId)
      expect(event.name).toBe('Jarní pohár')
      expect(event.details).toEqual({ state: 'not-yet' })
    })

    it('changes only the key’s event: event B’s public reads stay byte for byte as they were', async () => {
      const a = await h.create('A')
      const b = await h.create('B')
      expect((await h.push(b.key.apiKey, 'classes/K1M', classBody())).statusCode).toBe(200)
      const before = [await h.get(`/public/events/${b.event.eventId}`), await h.get('/public/events?status=live')]

      const r = await h.event({ 'x-api-key': a.key.apiKey }, { name: 'A renamed', details: DETAILS, status: 'official' })
      expect(r.statusCode, r.body).toBe(200)
      expect((r.json() as EventPutResponse).event.eventId).toBe(a.event.eventId)

      const after = [await h.get(`/public/events/${b.event.eventId}`), await h.get('/public/events?status=live')]
      expect(after.map((x) => x.body)).toEqual(before.map((x) => x.body))
      expect(await read(h, b.event.eventId)).toMatchObject({ name: 'B', details: { state: 'not-yet' }, status: 'live' })
    })
  })

  describe('the body and the answer', () => {
    it('answers 200 { event, status } with details known from an operator write at the time of the request', async () => {
      const created = await h.create('Jarní pohár')
      const r = await h.event({ 'x-api-key': created.key.apiKey }, { name: 'Jarní pohár 2026', details: DETAILS })
      expect(r.statusCode, r.body).toBe(200)
      const answer = r.json() as EventPutResponse
      expect(Object.keys(answer).sort()).toEqual(['event', 'status'])
      expect(answer.status).toBe('upcoming')
      expect(answer.event).toMatchObject({ eventId: created.event.eventId, organiserId: created.event.organiserId, name: 'Jarní pohár 2026' })
      expect(answer.event.details).toEqual({
        state: 'known',
        value: DETAILS,
        observedAt: AT,
        source: 'operator-write',
        confidence: 'authoritative',
        provisional: false,
      })
    })

    it('is idempotent: the same request twice answers the same event', async () => {
      const created = await h.create('Jarní pohár')
      const first = await h.event({ 'x-api-key': created.key.apiKey }, { details: DETAILS })
      const second = await h.event({ 'x-api-key': created.key.apiKey }, { details: DETAILS })
      expect(second.statusCode, second.body).toBe(200)
      expect(second.json()).toEqual(first.json())
    })

    it('a name alone leaves details as they were', async () => {
      const created = await h.create('Jarní pohár')
      const key = { 'x-api-key': created.key.apiKey }
      expect((await h.event(key, { details: DETAILS })).statusCode).toBe(200)
      const r = await h.event(key, { name: 'Renamed' })
      expect(r.statusCode, r.body).toBe(200)
      expect((r.json() as EventPutResponse).event).toMatchObject({ name: 'Renamed', details: { state: 'known', value: DETAILS } })
    })

    it('sets details whole: a later details without venue drops the venue', async () => {
      const created = await h.create('Jarní pohár')
      const key = { 'x-api-key': created.key.apiKey }
      expect((await h.event(key, { details: DETAILS })).statusCode).toBe(200)
      const r = await h.event(key, { details: { startDate: '2026-10-01', endDate: '2026-10-02' } })
      expect(r.statusCode, r.body).toBe(200)
      expect((r.json() as EventPutResponse).event.details).toMatchObject({ state: 'known', value: { startDate: '2026-10-01', endDate: '2026-10-02' } })
      expect(await summary(h, created.event.eventId)).toMatchObject({ venue: null, subtitle: null })
    })

    it.each([
      ['details with only startDate', { details: { startDate: '2026-09-19' } }],
      ['details with only endDate', { details: { endDate: '2026-09-20' } }],
      ['an empty body', {}],
      ['an unknown state', { status: 'closed' }],
      ['a key the resource does not define', { name: 'X', eventId: 'evt_other' }],
    ])('answers 400 validation-failed to %s, changing nothing', async (_what, body) => {
      const created = await h.create('Jarní pohár')
      const r = await h.event({ 'x-api-key': created.key.apiKey }, body)
      expect(r.statusCode, r.body).toBe(400)
      expect(code(r)).toBe('validation-failed')
      expect(await read(h, created.event.eventId)).toMatchObject({ name: 'Jarní pohár', details: { state: 'not-yet' }, status: 'upcoming' })
    })
  })

  describe('not results data', () => {
    it('leaves an upcoming event upcoming and receiving false, with no push recorded', async () => {
      const created = await h.create('Jarní pohár')
      const r = await h.event({ 'x-api-key': created.key.apiKey }, { name: 'Jarní pohár 2026', details: DETAILS })
      expect(r.statusCode, r.body).toBe(200)
      expect((r.json() as EventPutResponse).status).toBe('upcoming')
      expect(await summary(h, created.event.eventId)).toMatchObject({ status: 'upcoming', receiving: false })
      expect(await read(h, created.event.eventId)).toMatchObject({ status: 'upcoming', lastPushAt: null })
    })

    it('emits nothing on the stream and takes no seq', async () => {
      const created = await h.create('Jarní pohár')
      const heard: StampedMessage[] = []
      h.live.bus.subscribe(created.event.eventId, (m) => heard.push(m))
      const seq = await h.live.store.currentSeq()
      const r = await h.event({ 'x-api-key': created.key.apiKey }, { name: 'Renamed', details: DETAILS, status: 'live' })
      expect(r.statusCode, r.body).toBe(200)
      expect(heard).toEqual([])
      expect(await h.live.store.currentSeq()).toBe(seq)
    })
  })

  describe('the state on request', () => {
    it('holds official, set here, against the next pushes', async () => {
      const created = await h.create('Jarní pohár')
      const key = created.key.apiKey
      expect((await h.push(key, 'phases/K1M_R1', phaseBody('running'))).statusCode).toBe(200)
      const r = await h.event({ 'x-api-key': key }, { status: 'official' })
      expect(r.statusCode, r.body).toBe(200)
      expect((r.json() as EventPutResponse).status).toBe('official')

      expect((await h.push(key, 'phases/K1M_R1', phaseBody('official'))).statusCode).toBe(200)
      expect((await h.push(key, 'phases/K1M_R1', phaseBody('running'))).statusCode).toBe(200)
      expect((await read(h, created.event.eventId)).status).toBe('official')
    })
  })

  describe('reaching the calendar (§8.4)', () => {
    it('keeps a name and details set here across the next Class push, in the calendar and the event read', async () => {
      const created = await h.create('Jarní pohár')
      const { eventId } = created.event
      const key = created.key.apiKey
      expect((await h.event({ 'x-api-key': key }, { name: 'Jarní pohár 2026', details: DETAILS })).statusCode).toBe(200)
      expect(await summary(h, eventId)).toMatchObject({
        name: 'Jarní pohár 2026',
        subtitle: 'Český pohár',
        venue: 'Troja',
        dateRange: { start: '2026-09-19', end: '2026-09-20' },
      })

      expect((await h.push(key, 'classes/K1M', classBody())).statusCode).toBe(200)
      expect(await summary(h, eventId)).toMatchObject({
        name: 'Jarní pohár 2026',
        subtitle: 'Český pohár',
        venue: 'Troja',
        dateRange: { start: '2026-09-19', end: '2026-09-20' },
      })
      const r = await h.get(`/public/events/${eventId}`)
      expect(r.statusCode, r.body).toBe(200)
      expect((r.json() as PublicEventResponse).event).toMatchObject({
        name: 'Jarní pohár 2026',
        details: { state: 'known', value: DETAILS, source: 'operator-write' },
      })
    })
  })
})
