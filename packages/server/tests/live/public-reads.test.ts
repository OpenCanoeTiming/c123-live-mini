import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify'
import type { Kysely } from 'kysely'
import type {
  AttemptPut,
  ClassPut,
  CoursePut,
  EntryPut,
  ErrorEnvelope,
  Observed,
  PhasePut,
  PublicAttemptsResponse,
  PublicEntriesResponse,
  PublicEventResponse,
  PublicOnCourseResponse,
  PublicPerson,
  PublicStandingsResponse,
} from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../../src/db/database.js'
import type { Database } from '../../src/db/schema.js'
import { createLiveBus, type StampedMessage } from '../../src/live/bus.js'
import type { Clock } from '../../src/live/clock.js'
import { registerLive, type LiveContext } from '../../src/live/plugin.js'
import { registerPublicReads } from '../../src/live/public-reads.js'
import { provisionEvent, type BirthDatePublication, type ProvisionedEvent } from '../../src/live/provision.js'

// The five public reads of CONTRACTS §8.4, after pushes through ingest v2 (§8.3), each response
// typed by the contract package and validated by ajv against its error and observed schemas.

const require = createRequire(import.meta.url)
// ajv ships with fastify; the error and observed schemas are draft 2020-12.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Ajv2020 = require('ajv/dist/2020.js').default as new (opts: object) => {
  compile(schema: object): ((data: unknown) => boolean) & { errors?: unknown }
}
const ajv = new Ajv2020({ strict: false, allErrors: true })
const validateError = ajv.compile(require('@opencanoetiming/c123-contract/schemas/error.schema.json'))
const validateObserved = ajv.compile(require('@opencanoetiming/c123-contract/schemas/observed.schema.json'))

const T0 = Date.parse('2026-09-15T10:00:00.000Z')
const AT = '2026-09-15T09:59:00.000Z'

function fakeClock(): Clock {
  let now = T0
  return {
    now: () => (now += 1000),
    setTimeout: () => {
      throw new Error('no timers here')
    },
    clearTimeout: () => undefined,
  }
}

function known<T>(value: T): Observed<T> {
  return { state: 'known', value, observedAt: AT, source: 'bridge', confidence: 'authoritative', provisional: false }
}

const classBody = (): ClassPut => ({
  code: 'K1M',
  name: 'Muži K1',
  discipline: 'slalom',
  ageCategories: [{ ageCategoryId: 'DM', name: 'Dorost' }],
})

const courseBody = (): CoursePut => ({
  gates: [
    { number: 1, kind: 'downstream' },
    { number: 2, kind: 'upstream' },
  ],
  sectorEndsAfterGate: [2],
  splitsAfterGate: [1],
})

const phaseBody = (over: Partial<PhasePut> = {}): PhasePut => ({
  classId: 'K1M',
  kind: 'race',
  stage: 'run',
  scoringKind: 'duration',
  pair: { role: 'first', siblingPhaseId: null, combination: 'best' },
  heats: false,
  date: '2026-09-15',
  courseId: '1',
  scheduledStart: null,
  programmeOrder: 1,
  title: null,
  status: 'running',
  ...over,
})

const entryBody = (over: Partial<EntryPut> = {}): EntryPut => ({
  classId: 'K1M',
  displayName: 'NOVÁK Jan',
  isTeam: false,
  club: null,
  nation: 'CZE',
  ageCategoryId: 'DM',
  eventBib: null,
  members: [{ givenName: 'Jan', familyName: 'Novák', birthDate: '2008-04-01', externalId: null }],
  ...over,
})

const finished = (entryId: string, total: number, rank: number): AttemptPut => ({
  entry: known({ entryId }),
  run: known(1),
  status: known('finished'),
  outcome: known({ kind: 'duration', runSeconds: total - 2, penaltySeconds: 2, totalSeconds: total }),
  placement: known({ rank, order: rank }),
})

const onCourse = (entryId: string, courseOrder: number): AttemptPut => ({
  entry: known({ entryId }),
  status: known('on-course'),
  courseOrder: known(courseOrder),
})

interface Harness {
  db: Kysely<Database>
  app: FastifyInstance
  live: LiveContext
  event: ProvisionedEvent
  published: StampedMessage[]
  provision(birthDatePublication?: BirthDatePublication): Promise<ProvisionedEvent>
  put(key: string, path: string, body: unknown): Promise<LightMyRequestResponse>
  get(path: string, headers?: Record<string, string>): Promise<LightMyRequestResponse>
}

async function open(): Promise<Harness> {
  const db = createDatabase(':memory:')
  await runMigrations(db)
  const app = Fastify({ logger: false })
  const live = registerLive(app, { db, bus: createLiveBus(), clock: fakeClock() })
  const event = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
  const published: StampedMessage[] = []
  live.bus.subscribe(event.eventId, (m) => published.push(m))
  await app.ready()
  return {
    db,
    app,
    live,
    event,
    published,
    provision: (birthDatePublication) =>
      provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Podzimní pohár', birthDatePublication }),
    put: (key, path, body) =>
      app.inject({
        method: 'PUT',
        url: `/ingest/v2/${path}`,
        headers: { 'x-api-key': key, 'content-type': 'application/json' },
        payload: JSON.stringify(body),
      }),
    get: (path, headers = {}) => app.inject({ method: 'GET', url: `/public/events/${path}`, headers }),
  }
}

async function pushed(res: Promise<LightMyRequestResponse>): Promise<void> {
  const r = await res
  expect(r.statusCode, r.body).toBeLessThan(300)
}

/** Every object carrying `state` validates against the observed schema; no `eventTime: null` anywhere. */
function expectEnvelopes(value: unknown, path = '$'): void {
  if (Array.isArray(value)) {
    value.forEach((item, i) => expectEnvelopes(item, `${path}[${i}]`))
    return
  }
  if (value === null || typeof value !== 'object') return
  const object = value as Record<string, unknown>
  expect(object.eventTime, `${path}.eventTime`).not.toBeNull()
  if (typeof object.state === 'string') {
    expect(validateObserved(object), `${path}: ${JSON.stringify(validateObserved.errors)}`).toBe(true)
  }
  for (const [key, child] of Object.entries(object)) expectEnvelopes(child, `${path}.${key}`)
}

function ok<T>(res: LightMyRequestResponse): T {
  expect(res.statusCode, res.body).toBe(200)
  const body = res.json() as T & { asOfSeq: number }
  expect(Number.isInteger(body.asOfSeq)).toBe(true)
  expectEnvelopes(body)
  return body
}

function expectError(res: LightMyRequestResponse, code: ErrorEnvelope['error']['code']): void {
  expect(res.statusCode, res.body).toBe(404)
  const body = res.json() as ErrorEnvelope
  expect(body.error.code).toBe(code)
  expect(validateError(body), JSON.stringify(validateError.errors)).toBe(true)
}

function members(body: PublicEntriesResponse, entryId: string): PublicPerson[] {
  const entry = body.entries.find((e) => e.entryId === entryId)
  expect(entry?.members.state).toBe('known')
  return entry?.members.state === 'known' ? entry.members.value : []
}

describe('public reads', () => {
  let h: Harness

  beforeEach(async () => {
    h = await open()
  })
  afterEach(async () => {
    await h.app.close()
    await h.db.destroy()
  })

  /** A class with a Course, a Phase, two finished entries and one on course. */
  async function race(key: string): Promise<void> {
    await pushed(h.put(key, 'classes/K1M', classBody()))
    await pushed(h.put(key, 'courses/1', courseBody()))
    await pushed(h.put(key, 'phases/K1M_BR1', phaseBody()))
    await pushed(h.put(key, 'entries/e12', entryBody()))
    await pushed(
      h.put(key, 'entries/e7', entryBody({ displayName: 'DVOŘÁK Petr', members: [{ givenName: 'Petr', familyName: 'Dvořák', externalId: null }] })),
    )
    await pushed(h.put(key, 'entries/e3', entryBody({ displayName: 'SVOBODA Jiří' })))
    await pushed(h.put(key, 'attempts/K1M_BR1/12', finished('e12', 92.5, 1)))
    await pushed(h.put(key, 'attempts/K1M_BR1/7', finished('e7', 95.1, 2)))
    await pushed(h.put(key, 'attempts/K1M_BR1/3', onCourse('e3', 1)))
  }

  describe('without authentication and without knowing the organiser', () => {
    it('answers every read 200 without a key, and with another event’s key, never 401, 403 or 429', async () => {
      await race(h.event.key)
      const other = await h.provision()
      const id = h.event.eventId
      const paths = [
        id,
        `${id}/classes/K1M/entries`,
        `${id}/classes/K1M/standings`,
        `${id}/phases/K1M_BR1/attempts`,
        `${id}/oncourse`,
      ]
      for (let round = 0; round < 20; round++) {
        for (const path of paths) {
          expect((await h.get(path)).statusCode, path).toBe(200)
          expect((await h.get(path, { 'x-api-key': other.key })).statusCode, path).toBe(200)
        }
      }
    })
  })

  describe('GET /public/events/{eventId}', () => {
    it('carries status, receiving and imageUrl as the calendar does', async () => {
      const fresh = ok<PublicEventResponse>(await h.get(h.event.eventId))
      expect({ status: fresh.status, receiving: fresh.receiving, imageUrl: fresh.imageUrl }).toEqual({
        status: 'upcoming',
        receiving: false,
        imageUrl: null,
      })
      await race(h.event.key)
      const body = ok<PublicEventResponse>(await h.get(h.event.eventId))
      expect({ status: body.status, receiving: body.receiving, imageUrl: body.imageUrl }).toEqual({
        status: 'live',
        receiving: true,
        imageUrl: null,
      })
    })

    it('serves the Event, Classes, Phases and Courses whole, with not-yet where nothing set them', async () => {
      await race(h.event.key)
      const body = ok<PublicEventResponse>(await h.get(h.event.eventId))
      expect(body.event).toEqual({
        eventId: h.event.eventId,
        organiserId: h.event.organiserId,
        name: 'Jarní pohár',
        details: { state: 'not-yet' },
      })
      expect(body.classes.map((c) => c.classId)).toEqual(['K1M'])
      expect(body.courses).toHaveLength(1)
      expect(body.courses[0]).toMatchObject({
        courseId: '1',
        layout: { state: 'not-yet' },
        slots: { state: 'not-yet' },
        captions: { state: 'not-yet' },
      })
      expect(body.phases).toHaveLength(1)
      expect(body.phases[0]).not.toHaveProperty('format')
      expect(body.phases[0]).toMatchObject({
        phaseId: 'K1M_BR1',
        classId: 'K1M',
        stage: 'run',
        pair: { role: 'first', siblingPhaseId: null, combination: 'best' },
      })
    })

    it('lists only pushed Classes and Courses while a Phase names ones not yet pushed', async () => {
      await pushed(h.put(h.event.key, 'phases/C1W_BR1', phaseBody({ classId: 'C1W', courseId: '2' })))
      const body = ok<PublicEventResponse>(await h.get(h.event.eventId))
      expect(body.classes).toEqual([])
      expect(body.courses).toEqual([])
      expect(body.phases.map((p) => p.phaseId)).toEqual(['C1W_BR1'])
    })
  })

  describe('GET …/classes/{classId}/entries: birth data per birthDatePublication', () => {
    async function entriesUnder(setting: BirthDatePublication | undefined): Promise<PublicEntriesResponse> {
      const event = await h.provision(setting)
      await race(event.key)
      return ok<PublicEntriesResponse>(await h.get(`${event.eventId}/classes/K1M/entries`))
    }

    it("'year' (the default) serves birthYear only, null where no birthDate was pushed", async () => {
      const body = await entriesUnder(undefined)
      const [withDate] = members(body, 'e12')
      expect(withDate.birthYear).toBe(2008)
      expect(withDate).not.toHaveProperty('birthDate')
      const [without] = members(body, 'e7')
      expect(without.birthYear).toBeNull()
      expect(without).not.toHaveProperty('birthDate')
    })

    it("'full' serves birthDate as pushed and no key where none was", async () => {
      const body = await entriesUnder('full')
      const [withDate] = members(body, 'e12')
      expect(withDate.birthDate).toBe('2008-04-01')
      expect(withDate).not.toHaveProperty('birthYear')
      const [without] = members(body, 'e7')
      expect(without).not.toHaveProperty('birthDate')
      expect(without).not.toHaveProperty('birthYear')
    })

    it("'none' serves neither key", async () => {
      const body = await entriesUnder('none')
      for (const entryId of ['e12', 'e7']) {
        const [person] = members(body, entryId)
        expect(person).not.toHaveProperty('birthDate')
        expect(person).not.toHaveProperty('birthYear')
        expect(person).toMatchObject({ givenName: expect.any(String), externalId: null })
      }
    })

    it('serves an Entry pushed before its Class under that classId', async () => {
      await pushed(h.put(h.event.key, 'entries/e40', entryBody({ classId: 'C2M' })))
      const body = ok<PublicEntriesResponse>(await h.get(`${h.event.eventId}/classes/C2M/entries`))
      expect(body.entries.map((e) => e.entryId)).toEqual(['e40'])
      expect(ok<PublicStandingsResponse>(await h.get(`${h.event.eventId}/classes/C2M/standings`)).standings).toEqual([])
    })
  })

  describe('GET …/classes/{classId}/standings', () => {
    it('serves a class named only by a Phase, before its Class and any Entry are pushed', async () => {
      await pushed(h.put(h.event.key, 'phases/C1W_BR1', phaseBody({ classId: 'C1W' })))
      expect(ok<PublicStandingsResponse>(await h.get(`${h.event.eventId}/classes/C1W/standings`)).standings).toEqual([])
      expect(ok<PublicEntriesResponse>(await h.get(`${h.event.eventId}/classes/C1W/entries`)).entries).toEqual([])
    })

    it('serves every standing without anomalies', async () => {
      await race(h.event.key)
      const body = ok<PublicStandingsResponse>(await h.get(`${h.event.eventId}/classes/K1M/standings`))
      expect(body.standings.length).toBeGreaterThan(0)
      for (const standing of body.standings) {
        expect(standing.classId).toBe('K1M')
        expect(standing).not.toHaveProperty('anomalies')
      }
      const whole = body.standings.find((s) => s.ageCategoryId === null)
      expect(whole?.entries.slice(0, 2).map((e) => [e.entryId, e.rank])).toEqual([
        ['e12', 1],
        ['e7', 2],
      ])
    })
  })

  describe('GET …/phases/{phaseId}/attempts', () => {
    it('serves the Attempts of the Phase', async () => {
      await race(h.event.key)
      const body = ok<PublicAttemptsResponse>(await h.get(`${h.event.eventId}/phases/K1M_BR1/attempts`))
      expect(body.attempts.map((a) => a.attemptId).sort()).toEqual(['K1M_BR1:12', 'K1M_BR1:3', 'K1M_BR1:7'])
      expect(body.attempts.find((a) => a.bib === '12')?.placement).toMatchObject({ value: { rank: 1, order: 1 } })
    })
  })

  describe('GET …/oncourse', () => {
    it('answers an empty set with asOf null before the first on-course push', async () => {
      await race(h.event.key)
      const body = ok<PublicOnCourseResponse>(await h.get(`${h.event.eventId}/oncourse`))
      expect(body).toMatchObject({ attempts: [], featuredByUpstream: null, asOf: null })
    })

    it('serves the Attempts in the pushed course order, featuredByUpstream and asOf', async () => {
      await race(h.event.key)
      await pushed(h.put(h.event.key, 'attempts/K1M_BR1/20', onCourse('e12', 2)))
      const set = ['K1M_BR1:3', 'K1M_BR1:20', 'K1M_BR1:12']
      const put = await h.put(h.event.key, 'oncourse', { attemptIds: set, featuredByUpstream: 'K1M_BR1:20' })
      expect(put.statusCode).toBe(200)
      const body = ok<PublicOnCourseResponse>(await h.get(`${h.event.eventId}/oncourse`))
      expect(body.attempts.map((a) => a.attemptId)).toEqual(set)
      expect(body.featuredByUpstream).toBe('K1M_BR1:20')
      expect(body.asOf).toBe((put.json() as { asOf: string }).asOf)
    })

    it('keeps an attemptId not yet pushed in its place as a stub', async () => {
      await race(h.event.key)
      const set = ['K1M_BR1:3', 'K1M_BR1:99']
      await pushed(h.put(h.event.key, 'oncourse', { attemptIds: set, featuredByUpstream: null }))
      const body = ok<PublicOnCourseResponse>(await h.get(`${h.event.eventId}/oncourse`))
      expect(body.attempts.map((a) => a.attemptId)).toEqual(set)
      expect(body.attempts[1]).toMatchObject({ phaseId: 'K1M_BR1', bib: '99', status: { state: 'not-yet' } })
    })
  })

  describe('errors', () => {
    it('answers event-not-found on every read of an unknown event', async () => {
      for (const path of ['evt_none', 'evt_none/classes/K1M/entries', 'evt_none/classes/K1M/standings', 'evt_none/phases/K1M_BR1/attempts', 'evt_none/oncourse']) {
        expectError(await h.get(path), 'event-not-found')
      }
    })

    it('answers class-not-found and phase-not-found under a known event', async () => {
      await race(h.event.key)
      expectError(await h.get(`${h.event.eventId}/classes/C1W/entries`), 'class-not-found')
      expectError(await h.get(`${h.event.eventId}/classes/C1W/standings`), 'class-not-found')
      expectError(await h.get(`${h.event.eventId}/phases/C1W_BR1/attempts`), 'phase-not-found')
    })
  })

  describe('asOfSeq', () => {
    it('equals the seq of the last change after the pushes', async () => {
      await race(h.event.key)
      const last = h.published[h.published.length - 1].seq
      expect(ok<PublicEventResponse>(await h.get(h.event.eventId)).asOfSeq).toBe(last)
      expect(ok<PublicEntriesResponse>(await h.get(`${h.event.eventId}/classes/K1M/entries`)).asOfSeq).toBe(last)
    })

    it('is never lower than the seq of a change the body already contains, with a push landing between store calls', async () => {
      await pushed(h.put(h.event.key, 'classes/K1M', classBody()))
      // A second app serves the reads over a store that lets a push land after every call made
      // outside a transaction; calls inside one see no push until it commits.
      let n = 0
      const store = new Proxy(h.live.store, {
        get(target, prop, receiver) {
          const member = Reflect.get(target, prop, receiver) as unknown
          if (typeof member !== 'function') return member
          if (prop === 'transaction') return member.bind(target)
          return async (...args: unknown[]) => {
            const result = await (member as (...a: unknown[]) => Promise<unknown>).apply(target, args)
            n++
            await pushed(h.put(h.event.key, `entries/x${n}`, entryBody({ displayName: `LATE ${n}` })))
            await pushed(h.put(h.event.key, `classes/X${n}`, classBody()))
            return result
          }
        },
      })
      const reads = Fastify({ logger: false })
      registerPublicReads(reads, { ...h.live, store })
      await reads.ready()
      try {
        const seqOf = (type: string, id: string): number => {
          const m = h.published.find((p) => p.type === type && ('entryId' in p ? p.entryId : 'classId' in p ? p.classId : '') === id)
          return m?.seq ?? Infinity
        }
        const get = (path: string) => reads.inject({ method: 'GET', url: `/public/events/${h.event.eventId}${path}` })
        const entries = ok<PublicEntriesResponse>(await get('/classes/K1M/entries'))
        for (const e of entries.entries) expect(entries.asOfSeq, e.entryId).toBeGreaterThanOrEqual(seqOf('entry.updated', e.entryId))
        const event = ok<PublicEventResponse>(await get(''))
        for (const c of event.classes) expect(event.asOfSeq, c.classId).toBeGreaterThanOrEqual(seqOf('class.updated', c.classId))
      } finally {
        await reads.close()
      }
    })
  })
})
