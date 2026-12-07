import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify'
import type { Kysely } from 'kysely'
import type {
  AdminEvent,
  AdminEventCreateResponse,
  AdminEventResponse,
  AdminEventsResponse,
  AdminKey,
  ClassPut,
  EntryPut,
  ErrorEnvelope,
  EventDetails,
  PhasePut,
  PublicEntriesResponse,
  PublicEventsResponse,
} from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../../src/db/database.js'
import type { Database } from '../../src/db/schema.js'
import type { Clock } from '../../src/live/clock.js'
import { registerLive } from '../../src/live/plugin.js'

// The master routes of CONTRACTS §8.1 under `/admin/v1`, with the service's master credential
// sent as `X-Master-Key`; results pushes through ingest v2 (§8.3) and public reads (§8.4).

const MASTER = 'master-secret-for-tests'
const T0 = Date.parse('2026-09-15T10:00:00.000Z')

// Time stands still: the stream's heartbeat timer is taken and never fires.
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
  pair: { role: 'first', siblingPhaseId: null, combination: 'best' },
  heats: false,
  date: '2026-09-19',
  courseId: null,
  scheduledStart: null,
  programmeOrder: 1,
  title: null,
  status,
})

const entryBody = (displayName: string): EntryPut => ({
  classId: 'K1M',
  displayName,
  isTeam: false,
  club: null,
  nation: 'CZE',
  ageCategoryId: null,
  eventBib: null,
  members: [{ givenName: 'Jan', familyName: displayName, externalId: null }],
})

interface Harness {
  db: Kysely<Database>
  app: FastifyInstance
  admin(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<LightMyRequestResponse>
  create(body?: Record<string, unknown>): Promise<AdminEventCreateResponse>
  push(key: string, path: string, body: unknown): Promise<LightMyRequestResponse>
}

async function open(masterPasswords?: string[]): Promise<Harness> {
  const db = createDatabase(':memory:')
  await runMigrations(db)
  const app = Fastify({ logger: false })
  registerLive(app, { db, clock, masterPasswords })
  await app.ready()
  const admin: Harness['admin'] = (method, path, body, headers = { 'x-master-key': MASTER }) =>
    app.inject({
      method: method as 'GET',
      url: `/admin/v1${path}`,
      headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    })
  return {
    db,
    app,
    admin,
    create: async (body = { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' }) => {
      const r = await admin('POST', '/events', body)
      expect(r.statusCode, r.body).toBe(201)
      return r.json() as AdminEventCreateResponse
    },
    push: (key, path, body) =>
      app.inject({
        method: 'PUT',
        url: `/ingest/v2/${path}`,
        headers: { 'x-api-key': key, 'content-type': 'application/json' },
        payload: JSON.stringify(body),
      }),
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

describe('master routes /admin/v1 (CONTRACTS §8.1)', () => {
  let h: Harness

  beforeEach(async () => {
    h = await open([MASTER])
  })
  afterEach(async () => {
    await h.app.close()
    await h.db.destroy()
  })

  describe('the master credential', () => {
    const routes = (eventId: string, keyId: string): [string, string, unknown?][] => [
      ['POST', '/events', { organiserName: 'X', name: 'Y' }],
      ['GET', '/events'],
      ['GET', `/events/${eventId}`],
      ['PATCH', `/events/${eventId}`, { name: 'Z' }],
      ['DELETE', `/events/${eventId}`],
      ['POST', `/events/${eventId}/keys`],
      ['DELETE', `/events/${eventId}/keys/${keyId}`],
    ]

    it('answers 401 unauthorized on every master route without the header, with a wrong value, or with an event key in either header', async () => {
      const created = await h.create()
      const { eventId } = created.event
      const eventKey = created.key.apiKey
      const credentials: [string, Record<string, string>][] = [
        ['no header', {}],
        ['wrong value', { 'x-master-key': `${MASTER}x` }],
        ['empty value', { 'x-master-key': '' }],
        ['event key as X-Master-Key', { 'x-master-key': eventKey }],
        ['event key as X-API-Key', { 'x-api-key': eventKey }],
      ]
      for (const [method, path, body] of routes(eventId, created.key.keyId)) {
        for (const [what, headers] of credentials) {
          const r = await h.admin(method, path, body, headers)
          expect(r.statusCode, `${method} ${path} ${what}: ${r.body}`).toBe(401)
          expect(code(r)).toBe('unauthorized')
        }
      }
      // Nothing above changed the event.
      const event = await read(h, eventId)
      expect(event.name).toBe('Jarní pohár')
      expect(event.keys).toHaveLength(1)
      expect(event.keys[0].revokedAt).toBeNull()
    })

    it('answers 401 on every master route of a service with no master secret configured', async () => {
      for (const passwords of [undefined, [] as string[]]) {
        const bare = await open(passwords)
        try {
          for (const [method, path, body] of routes('evt_x', 'key_x')) {
            for (const headers of [{}, { 'x-master-key': '' }, { 'x-master-key': MASTER }]) {
              const r = await bare.admin(method, path, body, headers)
              expect(r.statusCode, `${method} ${path}: ${r.body}`).toBe(401)
              expect(code(r)).toBe('unauthorized')
            }
          }
        } finally {
          await bare.app.close()
          await bare.db.destroy()
        }
      }
    })

    it('refuses the master credential on a results push', async () => {
      const r = await h.push(MASTER, 'classes/K1M', classBody())
      expect(r.statusCode).toBe(401)
    })
  })

  describe('creating an event and its keys', () => {
    it('creates an upcoming event whose first key, in clear once, is accepted by an ingest PUT', async () => {
      const created = await h.create({ organiserName: 'TJ Slalom Praha', name: 'Jarní pohár', birthDatePublication: 'full' })
      expect(created.event).toMatchObject({
        organiserName: 'TJ Slalom Praha',
        name: 'Jarní pohár',
        birthDatePublication: 'full',
        status: 'upcoming',
        details: { state: 'not-yet' },
        imageUrl: null,
        lastPushAt: null,
      })
      expect(created.event.eventId).toEqual(expect.any(String))
      expect(created.event.organiserId).toEqual(expect.any(String))
      expect(created.event.keys).toEqual([{ keyId: created.key.keyId, createdAt: expect.any(String), revokedAt: null }])
      expect(created.key.apiKey).toEqual(expect.any(String))
      expect(created.key.keyId).not.toBe(created.key.apiKey)

      const r = await h.push(created.key.apiKey, 'classes/K1M', classBody())
      expect(r.statusCode, r.body).toBeLessThan(300)
    })

    it('defaults birthDatePublication to year', async () => {
      const created = await h.create()
      expect(created.event.birthDatePublication).toBe('year')
    })

    it('never shows a key in clear in the list, a read, a PATCH answer or a later key issue', async () => {
      const created = await h.create()
      const secret = created.key.apiKey
      const { eventId } = created.event
      const answers = [
        await h.admin('GET', '/events'),
        await h.admin('GET', `/events/${eventId}`),
        await h.admin('PATCH', `/events/${eventId}`, { name: 'Renamed' }),
        await h.admin('POST', `/events/${eventId}/keys`),
      ]
      for (const r of answers) {
        expect(r.statusCode, r.body).toBeLessThan(300)
        expect(r.body).not.toContain(secret)
      }
      const listed = (answers[0].json() as AdminEventsResponse).events.find((e) => e.eventId === eventId)
      expect(listed?.keys.map((k) => k.keyId)).toContain(created.key.keyId)
    })

    it('issues another key, and revoking one key answers 403 for it while the other still writes', async () => {
      const created = await h.create()
      const { eventId } = created.event
      const issued = await h.admin('POST', `/events/${eventId}/keys`)
      expect(issued.statusCode, issued.body).toBe(201)
      const second = issued.json() as AdminKey
      expect(second.keyId).not.toBe(created.key.keyId)
      expect((await h.push(second.apiKey, 'classes/K1M', classBody())).statusCode).toBeLessThan(300)

      const revoked = await h.admin('DELETE', `/events/${eventId}/keys/${created.key.keyId}`)
      expect(revoked.statusCode, revoked.body).toBe(204)

      const refused = await h.push(created.key.apiKey, 'classes/K1M', classBody())
      expect(refused.statusCode).toBe(403)
      expect(code(refused)).toBe('forbidden')
      expect((await h.push(second.apiKey, 'classes/K1M', classBody())).statusCode).toBeLessThan(300)

      const keys = (await read(h, eventId)).keys
      expect(keys.find((k) => k.keyId === created.key.keyId)?.revokedAt).toEqual(expect.any(String))
      expect(keys.find((k) => k.keyId === second.keyId)?.revokedAt).toBeNull()
    })

    it('gives an event created with another event’s organiserId that same organiserId', async () => {
      const first = await h.create({ organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
      const second = await h.create({ organiserName: 'TJ Slalom Praha', name: 'Podzimní pohár', organiserId: first.event.organiserId })
      expect(second.event.organiserId).toBe(first.event.organiserId)
      const third = await h.create({ organiserName: 'TJ Slalom Praha', name: 'Zimní pohár' })
      expect(third.event.organiserId).not.toBe(first.event.organiserId)
    })

    it('renames the organiser for all its events when organiserName is set', async () => {
      const first = await h.create({ organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
      const second = await h.create({ organiserName: 'Slalom Praha', name: 'Podzimní pohár', organiserId: first.event.organiserId })
      expect((await read(h, first.event.eventId)).organiserName).toBe('Slalom Praha')
      await h.admin('PATCH', `/events/${second.event.eventId}`, { organiserName: 'SK Praha' })
      expect((await read(h, first.event.eventId)).organiserName).toBe('SK Praha')
    })
  })

  describe('the calendar and details', () => {
    it('lists a created event in GET /public/events as upcoming with the dates of its details', async () => {
      const created = await h.create({ organiserName: 'TJ Slalom Praha', name: 'Jarní pohár', details: DETAILS })
      const r = await h.app.inject({ method: 'GET', url: '/public/events?status=upcoming' })
      const summary = (r.json() as PublicEventsResponse).events.find((e) => e.eventId === created.event.eventId)
      expect(summary).toMatchObject({
        status: 'upcoming',
        organiserName: 'TJ Slalom Praha',
        name: 'Jarní pohár',
        subtitle: 'Český pohár',
        venue: 'Troja',
        dateRange: { start: '2026-09-19', end: '2026-09-20' },
      })
    })

    it('keeps details given at creation, known from an operator write, across the next Class push', async () => {
      const created = await h.create({ organiserName: 'TJ Slalom Praha', name: 'Jarní pohár', details: DETAILS })
      expect(created.event.details).toMatchObject({ state: 'known', value: DETAILS, source: 'operator-write' })
      expect((await h.push(created.key.apiKey, 'classes/K1M', classBody())).statusCode).toBeLessThan(300)
      const event = await read(h, created.event.eventId)
      expect(event.details).toMatchObject({ state: 'known', value: DETAILS, source: 'operator-write' })
      expect(event.name).toBe('Jarní pohár')
    })

    it('PATCH sets only the keys it carries, details whole', async () => {
      const created = await h.create({ organiserName: 'TJ Slalom Praha', name: 'Jarní pohár', details: DETAILS })
      const r = await h.admin('PATCH', `/events/${created.event.eventId}`, {
        details: { startDate: '2026-10-01', endDate: '2026-10-01' },
        birthDatePublication: 'none',
      })
      expect(r.statusCode, r.body).toBe(200)
      const event = (r.json() as AdminEventResponse).event
      expect(event.details).toMatchObject({ state: 'known', value: { startDate: '2026-10-01', endDate: '2026-10-01' } })
      expect(event.details.state === 'known' && event.details.value.venue).toBeUndefined()
      expect(event).toMatchObject({ name: 'Jarní pohár', organiserName: 'TJ Slalom Praha', birthDatePublication: 'none' })
    })
  })

  describe('the state on request', () => {
    it('holds official, set by PATCH, against the next push', async () => {
      const created = await h.create()
      const { eventId } = created.event
      expect((await h.push(created.key.apiKey, 'classes/K1M', classBody())).statusCode).toBeLessThan(300)
      expect((await h.push(created.key.apiKey, 'phases/K1M_R1', phaseBody('running'))).statusCode).toBeLessThan(300)
      expect((await read(h, eventId)).status).toBe('live')

      const r = await h.admin('PATCH', `/events/${eventId}`, { status: 'official' })
      expect(r.statusCode, r.body).toBe(200)
      expect((r.json() as AdminEventResponse).event.status).toBe('official')

      expect((await h.push(created.key.apiKey, 'phases/K1M_R1', phaseBody('official'))).statusCode).toBeLessThan(300)
      expect((await h.push(created.key.apiKey, 'phases/K1M_R1', phaseBody('running'))).statusCode).toBeLessThan(300)
      expect((await read(h, eventId)).status).toBe('official')
    })
  })

  describe('deleting an event', () => {
    it('removes event A and its keys, leaves event B with the same local ids intact, and A reads 404 event-not-found', async () => {
      const a = await h.create({ organiserName: 'TJ Slalom Praha', name: 'A' })
      const b = await h.create({ organiserName: 'SK Brno', name: 'B' })
      for (const created of [a, b]) {
        expect((await h.push(created.key.apiKey, 'classes/K1M', classBody())).statusCode).toBeLessThan(300)
        expect((await h.push(created.key.apiKey, 'entries/E1', entryBody(created.event.name))).statusCode).toBeLessThan(300)
      }

      const r = await h.admin('DELETE', `/events/${a.event.eventId}`)
      expect(r.statusCode, r.body).toBe(204)

      for (const url of [`/public/events/${a.event.eventId}`, `/public/events/${a.event.eventId}/classes/K1M/entries`]) {
        const gone = await h.app.inject({ method: 'GET', url })
        expect(gone.statusCode, url).toBe(404)
        expect(code(gone)).toBe('event-not-found')
      }
      const missing = await h.admin('GET', `/events/${a.event.eventId}`)
      expect(missing.statusCode).toBe(404)
      expect(code(missing)).toBe('event-not-found')
      expect((await h.push(a.key.apiKey, 'classes/K1M', classBody())).statusCode).toBe(401)

      const entries = await h.app.inject({ method: 'GET', url: `/public/events/${b.event.eventId}/classes/K1M/entries` })
      expect(entries.statusCode, entries.body).toBe(200)
      const kept = (entries.json() as PublicEntriesResponse).entries
      expect(kept.map((e) => e.entryId)).toEqual(['E1'])
      expect(kept[0].displayName).toMatchObject({ state: 'known', value: 'B' })
      expect((await read(h, b.event.eventId)).keys).toHaveLength(1)
      expect((await h.push(b.key.apiKey, 'classes/K1M', classBody())).statusCode).toBeLessThan(300)
    })

    it('ends an open stream of the deleted event', async () => {
      const a = await h.create()
      const base = await h.app.listen({ port: 0, host: '127.0.0.1' })
      const abort = new AbortController()
      const res = await fetch(`${base}/public/events/${a.event.eventId}/stream`, { signal: abort.signal })
      expect(res.status).toBe(200)
      const reader = res.body!.getReader()
      try {
        expect((await h.admin('DELETE', `/events/${a.event.eventId}`)).statusCode).toBe(204)
        const ended = await Promise.race([
          (async () => {
            for (;;) {
              const { done } = await reader.read()
              if (done) return true
            }
          })().catch(() => true),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2000)),
        ])
        expect(ended).toBe(true)
      } finally {
        abort.abort()
      }
    })
  })

  describe('errors', () => {
    it('answers 404 event-not-found for an unknown eventId', async () => {
      for (const [method, path, body] of [
        ['GET', '/events/evt_none'],
        ['PATCH', '/events/evt_none', { name: 'Z' }],
        ['DELETE', '/events/evt_none'],
        ['POST', '/events/evt_none/keys'],
        ['DELETE', '/events/evt_none/keys/key_none'],
      ] as [string, string, unknown?][]) {
        const r = await h.admin(method, path, body)
        expect(r.statusCode, `${method} ${path}`).toBe(404)
        expect(code(r)).toBe('event-not-found')
      }
    })

    it('answers 400 validation-failed for a malformed body and an empty PATCH', async () => {
      const created = await h.create()
      for (const [method, path, body] of [
        ['POST', '/events', { name: 'no organiser' }],
        ['POST', '/events', { organiserName: 'X', name: 'Y', birthDatePublication: 'month' }],
        ['POST', '/events', { organiserName: 'X', name: 'Y', details: { venue: 'Troja' } }],
        ['PATCH', `/events/${created.event.eventId}`, {}],
        ['PATCH', `/events/${created.event.eventId}`, { status: 'draft' }],
        ['PATCH', `/events/${created.event.eventId}`, { eventId: 'evt_mine' }],
      ] as [string, string, unknown][]) {
        const r = await h.admin(method, path, body)
        expect(r.statusCode, `${method} ${path} ${JSON.stringify(body)}`).toBe(400)
        expect(code(r)).toBe('validation-failed')
      }
    })
  })
})
