import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify'
import type { Kysely } from 'kysely'
import type {
  AttemptPut,
  AttemptPutResponse,
  ClassificationPut,
  ClassificationPutResponse,
  EntryPut,
  ErrorEnvelope,
  Observed,
  OnCoursePutResponse,
  PhaseAttemptsPutResponse,
  PhasePut,
} from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../db/database.js'
import type { Database } from '../db/schema.js'
import { createLiveBus, type StampedMessage } from './bus.js'
import type { Clock } from './clock.js'
import { registerLive, type LiveContext } from './plugin.js'
import { provisionEvent, type ProvisionedEvent } from './provision.js'

// Ingest v2 Attempt-level resources through the live plugin (CONTRACTS §8.3, §8.5, §8.6): partial
// Attempt PUTs, both DELETEs, the Phase replace, the on-course set and the classification rows,
// read back through the store and the bus.

const T0 = Date.parse('2026-09-15T10:00:00.000Z')

interface TestClock extends Clock {
  advance(ms: number): void
}

function testClock(): TestClock {
  let now = T0
  return {
    now: () => now,
    advance: (ms) => {
      now += ms
    },
    setTimeout: () => {
      throw new Error('no timers here')
    },
    clearTimeout: () => undefined,
  }
}

const AT = '2026-09-15T09:59:00.000Z'

function known<T>(value: T, source: 'bridge' | 'operator-write' = 'bridge'): Observed<T> {
  return { state: 'known', value, observedAt: AT, source, confidence: 'authoritative', provisional: false }
}
const NOT_YET = { state: 'not-yet' } as const

const phaseBody = (over: Partial<PhasePut> = {}): PhasePut => ({
  classId: 'K1M',
  kind: 'race',
  stage: 'run',
  scoringKind: 'duration',
  pair: null,
  heats: false,
  date: '2026-09-15',
  courseId: null,
  scheduledStart: null,
  programmeOrder: 1,
  title: null,
  status: 'running',
  ...over,
})

const classificationPhase = (): PhasePut =>
  phaseBody({ kind: 'classification', stage: 'classification', scoringKind: 'ordinal' })

const entryBody = (over: Partial<EntryPut> = {}): EntryPut => ({
  classId: 'K1M',
  displayName: 'NOVÁK Jan',
  isTeam: false,
  club: null,
  nation: 'CZE',
  ageCategoryId: null,
  eventBib: null,
  members: [{ givenName: 'Jan', familyName: 'Novák', externalId: null }],
  ...over,
})

const finished = (entryId: string, total: number): AttemptPut => ({
  entry: known({ entryId }),
  run: known(1),
  status: known('finished'),
  outcome: known({ kind: 'duration', runSeconds: total - 2, penaltySeconds: 2, totalSeconds: total }),
  gates: known([
    { number: 1, penalty: 0 },
    { number: 2, penalty: 2 },
  ]),
})

const classification = (over: Partial<ClassificationPut> = {}): ClassificationPut => ({
  rows: [
    { entryId: 'e12', bib: '12', rank: 1, order: 1, decidedIn: 'F' },
    { entryId: 'e7', bib: '7', rank: 2, order: 2, decidedIn: 'SF' },
  ],
  asOf: '2026-09-15T09:30:00.000Z',
  ...over,
})

interface Harness {
  db: Kysely<Database>
  app: FastifyInstance
  live: LiveContext
  clock: TestClock
  a: ProvisionedEvent
  published: StampedMessage[]
  put(path: string, body: unknown): Promise<LightMyRequestResponse>
  del(path: string): Promise<LightMyRequestResponse>
}

async function open(): Promise<Harness> {
  const db = createDatabase(':memory:')
  await runMigrations(db)
  const app = Fastify({ logger: false })
  const clock = testClock()
  const live = registerLive(app, { db, bus: createLiveBus(), clock })
  const a = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
  const published: StampedMessage[] = []
  live.bus.subscribe(a.eventId, (m) => published.push(m))
  await app.ready()
  return {
    db,
    app,
    live,
    clock,
    a,
    published,
    put: (path, body) =>
      app.inject({
        method: 'PUT',
        url: `/ingest/v2/${path}`,
        headers: { 'x-api-key': a.key, 'content-type': 'application/json' },
        payload: JSON.stringify(body),
      }),
    del: (path) => app.inject({ method: 'DELETE', url: `/ingest/v2/${path}`, headers: { 'x-api-key': a.key } }),
  }
}

function expectRefused(res: LightMyRequestResponse): ErrorEnvelope['error'] {
  expect(res.statusCode).toBe(400)
  const body = res.json() as ErrorEnvelope
  expect(body.error.code).toBe('validation-failed')
  return body.error
}

describe('ingest v2 Attempt-level resources', () => {
  let h: Harness

  beforeEach(async () => {
    h = await open()
  })
  afterEach(async () => {
    await h.app.close()
    await h.db.destroy()
  })

  const types = () => h.published.map((m) => m.type)
  const attempt = (phaseId: string, bib: string) => h.live.store.getAttempt(h.a.eventId, phaseId, bib)

  describe('PUT /ingest/v2/attempts/{phaseId}/{bib}', () => {
    it('creates the Attempt and answers 200 with it under `attempt`', async () => {
      const res = await h.put('attempts/K1M_BR1/12', finished('e12', 92.5))
      expect(res.statusCode).toBe(200)
      const body = res.json() as AttemptPutResponse
      expect(body.attempt).toMatchObject({ attemptId: 'K1M_BR1:12', phaseId: 'K1M_BR1', bib: '12' })
      expect(body.attempt.outcome).toMatchObject({ state: 'known', value: { totalSeconds: 92.5 } })
      expect(body.attempt.placement).toEqual(NOT_YET)
      expect(types()).toEqual(['attempt.updated'])
    })

    it('applies a push carrying only outcome partially: gates stay as stored', async () => {
      await h.put('attempts/K1M_BR1/12', finished('e12', 92.5))
      const res = await h.put('attempts/K1M_BR1/12', {
        outcome: known({ kind: 'duration', runSeconds: 88, penaltySeconds: 2, totalSeconds: 90 }),
      })
      expect(res.statusCode).toBe(200)
      const stored = await attempt('K1M_BR1', '12')
      expect(stored?.gates).toMatchObject({ state: 'known', value: [{ number: 1, penalty: 0 }, { number: 2, penalty: 2 }] })
      expect(stored?.outcome).toMatchObject({ value: { totalSeconds: 90 } })
      expect(stored?.status).toMatchObject({ value: 'finished' })
    })

    it('resets a field on an explicit not-yet, and the entry leaves the standing', async () => {
      await h.put('phases/K1M_BR1', phaseBody())
      await h.put('entries/e12', entryBody())
      await h.put('attempts/K1M_BR1/12', finished('e12', 92.5))
      const before = await h.live.store.listStandings(h.a.eventId)
      expect(before.find((s) => s.standingKey === 'phase:K1M_BR1/all')?.entries.map((e) => e.entryId)).toEqual(['e12'])

      h.published.length = 0
      const res = await h.put('attempts/K1M_BR1/12', { outcome: NOT_YET, status: NOT_YET })
      expect(res.statusCode).toBe(200)
      expect((res.json() as AttemptPutResponse).attempt.outcome).toEqual(NOT_YET)
      expect((await attempt('K1M_BR1', '12'))?.outcome).toEqual(NOT_YET)
      const after = await h.live.store.listStandings(h.a.eventId)
      expect(after.find((s) => s.standingKey === 'phase:K1M_BR1/all')?.entries).toEqual([])
      expect(types()).toEqual(['attempt.updated', 'standing.updated'])
    })

    it('answers 200 with the same Attempt to an identical push and puts nothing on the bus', async () => {
      const first = await h.put('attempts/K1M_BR1/12', finished('e12', 92.5))
      h.published.length = 0
      const second = await h.put('attempts/K1M_BR1/12', finished('e12', 92.5))
      expect(second.statusCode).toBe(200)
      expect(second.json()).toEqual(first.json())
      expect(types()).toEqual([])
    })

    it('refuses an empty body', async () => {
      const res = await h.put('attempts/K1M_BR1/12', {})
      expect(expectRefused(res).code).toBe('validation-failed')
      expect(await attempt('K1M_BR1', '12')).toBeUndefined()
      expect(types()).toEqual([])
    })

    it('refuses a bare value where an envelope is required, and a field outside Observed', async () => {
      expectRefused(await h.put('attempts/K1M_BR1/12', { run: 1 }))
      expectRefused(await h.put('attempts/K1M_BR1/12', { bib: known('12') }))
      expectRefused(await h.put('attempts/K1M_BR1/12', { status: known('swimming') }))
      expect(await attempt('K1M_BR1', '12')).toBeUndefined()
    })

    it('refuses an Attempt pushed to a classification Phase', async () => {
      await h.put('phases/K1M_CL', classificationPhase())
      expectRefused(await h.put('attempts/K1M_CL/12', finished('e12', 92.5)))
      expect(await attempt('K1M_CL', '12')).toBeUndefined()
    })

    it('accepts an organiser correction as operator-write and keeps it over a routine bridge re-push', async () => {
      await h.put('attempts/K1M_BR1/12', { gates: known([{ number: 1, penalty: 50 }]) })
      const correction = await h.put('attempts/K1M_BR1/12', {
        gates: known([{ number: 1, penalty: 0 }], 'operator-write'),
      })
      expect(correction.statusCode).toBe(200)
      expect((correction.json() as AttemptPutResponse).attempt.gates).toMatchObject({
        source: 'operator-write',
        value: [{ number: 1, penalty: 0 }],
      })
      await h.put('attempts/K1M_BR1/12', { gates: known([{ number: 1, penalty: 50 }]) })
      expect((await attempt('K1M_BR1', '12'))?.gates).toMatchObject({ source: 'operator-write', value: [{ number: 1, penalty: 0 }] })
    })

    it('re-points a mis-bibbed run to another Entry', async () => {
      await h.put('attempts/K1M_BR1/12', finished('e12', 92.5))
      const res = await h.put('attempts/K1M_BR1/12', { entry: known({ entryId: 'e21' }, 'operator-write') })
      expect(res.statusCode).toBe(200)
      expect((await attempt('K1M_BR1', '12'))?.entry).toMatchObject({ value: { entryId: 'e21' } })
    })
  })

  describe('DELETE /ingest/v2/attempts/{phaseId}/{bib}', () => {
    it('answers 204 twice and puts one attempt.deleted on the bus', async () => {
      await h.put('attempts/K1M_BR1/12', finished('e12', 92.5))
      h.published.length = 0
      const first = await h.del('attempts/K1M_BR1/12')
      const second = await h.del('attempts/K1M_BR1/12')
      expect(first.statusCode).toBe(204)
      expect(second.statusCode).toBe(204)
      expect(await attempt('K1M_BR1', '12')).toBeUndefined()
      expect(types()).toEqual(['attempt.deleted'])
    })

    it('answers 204 to an Attempt that never existed', async () => {
      expect((await h.del('attempts/K1M_BR1/99')).statusCode).toBe(204)
      expect(types()).toEqual([])
    })

    it('lets a later PUT create the Attempt again, whole from the push', async () => {
      await h.put('attempts/K1M_BR1/12', finished('e12', 92.5))
      await h.del('attempts/K1M_BR1/12')
      await h.put('attempts/K1M_BR1/12', { status: known('at-start') })
      const stored = await attempt('K1M_BR1', '12')
      expect(stored?.status).toMatchObject({ value: 'at-start' })
      expect(stored?.gates).toEqual(NOT_YET)
    })
  })

  describe('DELETE /ingest/v2/phases/{phaseId}', () => {
    it('answers 204 whether or not the Phase existed, and puts one phase.deleted on the bus', async () => {
      await h.put('phases/K1M_BR1', phaseBody())
      h.published.length = 0
      expect((await h.del('phases/K1M_BR1')).statusCode).toBe(204)
      expect((await h.del('phases/K1M_BR1')).statusCode).toBe(204)
      expect((await h.del('phases/NONE')).statusCode).toBe(204)
      expect(types()).toEqual(['phase.deleted'])
    })

    it('removes the Attempts: a later PUT of the Phase brings none of them back', async () => {
      await h.put('phases/K1M_BR1', phaseBody())
      await h.put('entries/e12', entryBody())
      await h.put('attempts/K1M_BR1/12', finished('e12', 92.5))
      await h.del('phases/K1M_BR1')
      const again = await h.put('phases/K1M_BR1', phaseBody())
      expect(again.statusCode).toBe(200)
      expect(await h.live.store.listAttempts(h.a.eventId, 'K1M_BR1')).toEqual([])
      expect((await h.live.store.listStandings(h.a.eventId)).filter((s) => s.entries.length > 0)).toEqual([])
    })
  })

  describe('PUT /ingest/v2/phases/{phaseId}/attempts', () => {
    it('replaces every Attempt of the Phase: one absent from the body is removed', async () => {
      await h.put('attempts/K1M_BR1/12', finished('e12', 92.5))
      await h.put('attempts/K1M_BR1/7', finished('e7', 95))
      h.published.length = 0
      const res = await h.put('phases/K1M_BR1/attempts', { attempts: [{ bib: '7', ...finished('e7', 94) }] })
      expect(res.statusCode).toBe(200)
      const body = res.json() as PhaseAttemptsPutResponse
      expect(body.attempts.map((a) => a.bib)).toEqual(['7'])
      expect(await attempt('K1M_BR1', '12')).toBeUndefined()
      expect((await attempt('K1M_BR1', '7'))?.outcome).toMatchObject({ value: { totalSeconds: 94 } })
      expect(types()[0]).toBe('scope.replaced')
    })

    it('refuses Attempts pushed to a classification Phase', async () => {
      await h.put('phases/K1M_CL', classificationPhase())
      expectRefused(await h.put('phases/K1M_CL/attempts', { attempts: [{ bib: '12', ...finished('e12', 92.5) }] }))
      expect(await h.live.store.listAttempts(h.a.eventId, 'K1M_CL')).toEqual([])
    })

    it('refuses an element without bib', async () => {
      expectRefused(await h.put('phases/K1M_BR1/attempts', { attempts: [finished('e12', 92.5)] }))
    })
  })

  describe('PUT /ingest/v2/oncourse', () => {
    it('keeps the course order as pushed and an attemptId not yet pushed, with asOf the ingest time', async () => {
      await h.put('attempts/K1M_BR1/12', { status: known('on-course') })
      const res = await h.put('oncourse', { attemptIds: ['K1M_BR1:12', 'K1M_BR1:3', 'K1M_BR1:20'], featuredByUpstream: 'K1M_BR1:3' })
      expect(res.statusCode).toBe(200)
      const body = res.json() as OnCoursePutResponse
      expect(body).toEqual({
        attemptIds: ['K1M_BR1:12', 'K1M_BR1:3', 'K1M_BR1:20'],
        featuredByUpstream: 'K1M_BR1:3',
        asOf: new Date(T0).toISOString(),
      })
      expect((await h.live.store.getOnCourse(h.a.eventId))?.attemptIds).toEqual(['K1M_BR1:12', 'K1M_BR1:3', 'K1M_BR1:20'])
      expect(types()).toEqual(['attempt.updated', 'oncourse.updated'])
    })

    it('clears nothing by time: five minutes without a push leave the set and the running values', async () => {
      const running = known({ kind: 'running', elapsedSeconds: 41.2, penaltySeconds: 2 })
      await h.put('attempts/K1M_BR1/12', { status: known('on-course'), outcome: running })
      await h.put('oncourse', { attemptIds: ['K1M_BR1:12'], featuredByUpstream: null })
      h.clock.advance(5 * 60 * 1000)
      await h.put('classes/K1M', { code: 'K1M', name: 'Muži K1', discipline: 'slalom', ageCategories: [] })
      expect((await h.live.store.getOnCourse(h.a.eventId))?.attemptIds).toEqual(['K1M_BR1:12'])
      expect((await attempt('K1M_BR1', '12'))?.outcome).toEqual(running)
    })

    it('refuses a body without featuredByUpstream', async () => {
      expectRefused(await h.put('oncourse', { attemptIds: [] }))
    })

    it.each([
      ['an attemptId without ":"', { attemptIds: ['K1M_BR1:12', 'K1M_BR112'], featuredByUpstream: null }],
      ['a featured attemptId without ":"', { attemptIds: [], featuredByUpstream: 'K1M_BR112' }],
      ['an attemptId with an empty bib', { attemptIds: ['K1M_BR1:'], featuredByUpstream: null }],
      ['an attemptId with an empty phaseId', { attemptIds: [':12'], featuredByUpstream: null }],
    ])('refuses %s (CONTRACTS §2 attemptId = phaseId:bib) and stores nothing', async (_name, body) => {
      const error = expectRefused(await h.put('oncourse', body))
      expect(error.details).toEqual(expect.arrayContaining([expect.objectContaining({ issue: expect.any(String) })]))
      expect(await h.live.store.getOnCourse(h.a.eventId)).toBeUndefined()
    })
  })

  describe('PUT /ingest/v2/phases/{phaseId}/classification', () => {
    it('stores the rows and answers 200 with the classification standing', async () => {
      await h.put('phases/K1M_CL', classificationPhase())
      const res = await h.put('phases/K1M_CL/classification', classification())
      expect(res.statusCode).toBe(200)
      const { standing } = res.json() as ClassificationPutResponse
      expect(standing.scope).toEqual({ kind: 'classification', phaseId: 'K1M_CL' })
      expect(standing.entries.map((e) => [e.entryId, e.rank, e.decidedIn])).toEqual([
        ['e12', 1, 'F'],
        ['e7', 2, 'SF'],
      ])
      expect(types()).toEqual(['phase.updated', 'standing.updated'])
    })

    it('replaces the rows whole on every push', async () => {
      await h.put('phases/K1M_CL', classificationPhase())
      await h.put('phases/K1M_CL/classification', classification())
      const res = await h.put('phases/K1M_CL/classification', classification({ rows: [{ entryId: 'e7', bib: '7', rank: 1, order: 1, decidedIn: 'F' }] }))
      expect((res.json() as ClassificationPutResponse).standing.entries.map((e) => e.entryId)).toEqual(['e7'])
      expect((await h.live.store.getClassification(h.a.eventId, 'K1M_CL'))?.rows).toHaveLength(1)
    })

    it('refuses rows: [] and keeps the stored classification', async () => {
      await h.put('phases/K1M_CL', classificationPhase())
      await h.put('phases/K1M_CL/classification', classification())
      h.published.length = 0
      expectRefused(await h.put('phases/K1M_CL/classification', classification({ rows: [] })))
      expect((await h.live.store.getClassification(h.a.eventId, 'K1M_CL'))?.rows).toHaveLength(2)
      expect(types()).toEqual([])
    })

    it('refuses a classification for a Phase that is not kind classification', async () => {
      await h.put('phases/K1M_BR1', phaseBody())
      expectRefused(await h.put('phases/K1M_BR1/classification', classification()))
      expect(await h.live.store.getClassification(h.a.eventId, 'K1M_BR1')).toBeUndefined()
    })
  })
})
