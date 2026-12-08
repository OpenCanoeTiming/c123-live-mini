import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify'
import type { Kysely } from 'kysely'
import type {
  ClassPut,
  ClassPutResponse,
  CoursePut,
  CoursePutResponse,
  EntryPut,
  EntryPutResponse,
  ErrorEnvelope,
  PhasePut,
  PhasePutResponse,
} from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../db/database.js'
import type { Database } from '../db/schema.js'
import { createLiveBus, type StampedMessage } from './bus.js'
import type { Clock } from './clock.js'
import { registerLive, type LiveContext } from './plugin.js'
import { provisionEvent, revokeKey, type ProvisionedEvent } from './provision.js'

// Ingest v2 entity resources through the live plugin (CONTRACTS §1.4, §1.5, §8.1, §8.3, §8.6),
// on an in-memory database, bodies typed by the contract package.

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

const classBody = (over: Partial<ClassPut> = {}): ClassPut => ({
  code: 'K1M',
  name: 'Muži K1',
  discipline: 'slalom',
  ageCategories: [{ ageCategoryId: 'DM', name: 'Dorost' }],
  ...over,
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
  courseId: null,
  scheduledStart: '2026-09-15T08:00:00.000Z',
  programmeOrder: 1,
  title: null,
  status: 'scheduled',
  ...over,
})

const entryBody = (over: Partial<EntryPut> = {}): EntryPut => ({
  classId: 'K1M',
  displayName: 'NOVÁK Jan',
  isTeam: false,
  club: null,
  nation: 'CZE',
  ageCategoryId: 'DM',
  eventBib: '12',
  members: [{ givenName: 'Jan', familyName: 'Novák', birthDate: '2008-04-01', externalId: null }],
  ...over,
})

interface Harness {
  db: Kysely<Database>
  app: FastifyInstance
  live: LiveContext
  a: ProvisionedEvent
  b: ProvisionedEvent
  published: Map<string, StampedMessage[]>
  put(key: string | undefined, path: string, body: unknown, contentType?: string): Promise<LightMyRequestResponse>
}

async function open(): Promise<Harness> {
  const db = createDatabase(':memory:')
  await runMigrations(db)
  const app = Fastify({ logger: false })
  const live = registerLive(app, { db, bus: createLiveBus(), clock: fakeClock() })
  const a = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
  const b = await provisionEvent(db, { organiserName: 'KK Brno', name: 'Brněnský slalom' })
  const published = new Map<string, StampedMessage[]>()
  for (const id of [a.eventId, b.eventId]) {
    const list: StampedMessage[] = []
    published.set(id, list)
    live.bus.subscribe(id, (m) => list.push(m))
  }
  await app.ready()
  return {
    db,
    app,
    live,
    a,
    b,
    published,
    put: (key, path, body, contentType = 'application/json') =>
      app.inject({
        method: 'PUT',
        url: `/ingest/v2/${path}`,
        headers: { ...(key === undefined ? {} : { 'x-api-key': key }), 'content-type': contentType },
        payload: typeof body === 'string' ? body : JSON.stringify(body),
      }),
  }
}

/** Asserts the status and code, and that the body validates against the package's error schema. */
function expectError(res: LightMyRequestResponse, status: number, code: ErrorEnvelope['error']['code']): ErrorEnvelope['error'] {
  expect(res.statusCode).toBe(status)
  const body = res.json() as ErrorEnvelope
  expect(body.error.code).toBe(code)
  expect(validateError(body), JSON.stringify(validateError.errors)).toBe(true)
  return body.error
}

function refusedFields(res: LightMyRequestResponse): string[] {
  const error = expectError(res, 400, 'validation-failed')
  expect(error.code === 'validation-failed' && Array.isArray(error.details)).toBe(true)
  return error.code === 'validation-failed' ? error.details.map((d) => d.field) : []
}

describe('ingest v2 entity resources', () => {
  let h: Harness

  beforeEach(async () => {
    h = await open()
  })
  afterEach(async () => {
    await h.app.close()
    await h.db.destroy()
  })

  describe('the key is the scope', () => {
    it('neither changes nor returns event B’s Class when event A pushes the same classId', async () => {
      expect((await h.put(h.b.key, 'classes/K1M', classBody({ name: 'Brno K1' }))).statusCode).toBe(200)
      const res = await h.put(h.a.key, 'classes/K1M', classBody({ name: 'Praha K1' }))
      expect(res.statusCode).toBe(200)
      const { class: cls } = res.json() as ClassPutResponse
      expect(cls.eventId).toBe(h.a.eventId)
      expect(cls.name).toMatchObject({ state: 'known', value: 'Praha K1' })

      const other = await h.live.store.getClass(h.b.eventId, 'K1M')
      expect(other?.name).toMatchObject({ state: 'known', value: 'Brno K1' })
      expect(h.published.get(h.b.eventId)?.map((m) => m.type)).toEqual(['class.updated'])
      expect(h.published.get(h.a.eventId)?.map((m) => m.type)).toEqual(['class.updated'])
    })

    it('keeps Phases and Entries with equal ids apart between two events', async () => {
      await h.put(h.b.key, 'phases/K1M_BR1_6', phaseBody({ title: 'Brno' }))
      await h.put(h.b.key, 'entries/e12', entryBody({ displayName: 'BRNO Petr' }))
      const phase = await h.put(h.a.key, 'phases/K1M_BR1_6', phaseBody({ title: 'Praha' }))
      const entry = await h.put(h.a.key, 'entries/e12', entryBody())
      expect((phase.json() as PhasePutResponse).phase.title).toMatchObject({ value: 'Praha' })
      expect((entry.json() as EntryPutResponse).entry.displayName).toMatchObject({ value: 'NOVÁK Jan' })
      expect((await h.live.store.getPhase(h.b.eventId, 'K1M_BR1_6'))?.title).toMatchObject({ value: 'Brno' })
      expect((await h.live.store.getEntry(h.b.eventId, 'e12'))?.displayName).toMatchObject({ value: 'BRNO Petr' })
    })
  })

  describe('authentication', () => {
    it('answers 401 unauthorized to a missing key and stores nothing', async () => {
      const before = await h.live.store.currentSeq()
      const res = await h.put(undefined, 'classes/K1M', classBody())
      expectError(res, 401, 'unauthorized')
      expect(await h.live.store.currentSeq()).toBe(before)
      expect(await h.live.store.getClass(h.a.eventId, 'K1M')).toBeUndefined()
    })

    it('answers 401 unauthorized to an unknown key', async () => {
      expectError(await h.put('lmk_not-a-key', 'classes/K1M', classBody()), 401, 'unauthorized')
    })

    it('answers 403 forbidden to a revoked key and stores nothing', async () => {
      await revokeKey(h.db, h.a.key)
      for (const path of ['classes/K1M', 'courses/C1', 'phases/K1M_BR1_6', 'entries/e12']) {
        expectError(await h.put(h.a.key, path, classBody()), 403, 'forbidden')
      }
      expect(await h.live.store.listClasses(h.a.eventId)).toEqual([])
      expect(h.published.get(h.a.eventId)).toEqual([])
    })

    it('authenticates before reading the body: a revoked key with an XML body is 403', async () => {
      await revokeKey(h.db, h.a.key)
      expectError(await h.put(h.a.key, 'classes/K1M', '<?xml version="1.0"?><Canoe123Data/>', 'application/xml'), 403, 'forbidden')
    })
  })

  describe('idempotent upserts', () => {
    const cases: [string, string, unknown][] = [
      ['class', 'classes/K1M', classBody()],
      ['course', 'courses/C1', courseBody()],
      ['phase', 'phases/K1M_BR1_6', phaseBody()],
      ['entry', 'entries/e12', entryBody()],
    ]

    it.each(cases)('answers an identical second %s PUT with the same resource, no message and the same seq', async (noun, path, body) => {
      const first = await h.put(h.a.key, path, body)
      expect(first.statusCode).toBe(200)
      const seq = await h.live.store.currentSeq()
      const count = h.published.get(h.a.eventId)?.length
      const second = await h.put(h.a.key, path, body)
      expect(second.statusCode).toBe(200)
      expect(Object.keys(second.json())).toEqual([noun])
      expect(second.json()).toEqual(first.json())
      expect(await h.live.store.currentSeq()).toBe(seq)
      expect(h.published.get(h.a.eventId)?.length).toBe(count)
    })

    it('puts one message per changed push: the whole resource first, then the changed fields', async () => {
      await h.put(h.a.key, 'classes/K1M', classBody())
      const res = await h.put(h.a.key, 'classes/K1M', classBody({ name: 'Muži kajak' }))
      expect(res.statusCode).toBe(200)
      expect((res.json() as ClassPutResponse).class.name).toMatchObject({ value: 'Muži kajak' })
      const [first, second] = h.published.get(h.a.eventId) ?? []
      expect(first).toMatchObject({ type: 'class.updated', classId: 'K1M' })
      expect(first.type === 'class.updated' && Object.keys(first.fields).sort()).toEqual(['ageCategories', 'code', 'discipline', 'eventId', 'name'])
      expect(second.type === 'class.updated' && Object.keys(second.fields)).toEqual(['name'])
    })

    it.each([
      ['course.updated', 'courses/C1', courseBody()],
      ['phase.updated', 'phases/K1M_BR1_6', phaseBody()],
      ['entry.updated', 'entries/e12', entryBody()],
    ])('puts %s on the bus for a new resource', async (type, path, body) => {
      expect((await h.put(h.a.key, path, body)).statusCode).toBe(200)
      expect(h.published.get(h.a.eventId)?.map((m) => m.type)).toEqual([type])
    })
  })

  describe('stored and served', () => {
    it('serves the Entry with isTeam, birthDate as pushed, a null club as not-applicable and a null externalId as null', async () => {
      const res = await h.put(h.a.key, 'entries/e12', entryBody({ isTeam: true }))
      expect(res.statusCode).toBe(200)
      const { entry } = res.json() as EntryPutResponse
      expect(entry.club).toEqual({ state: 'unavailable', reason: 'not-applicable' })
      expect(entry.isTeam).toMatchObject({ state: 'known', value: true, source: 'bridge', confidence: 'authoritative', provisional: false })
      expect(entry.members).toMatchObject({
        state: 'known',
        value: [{ givenName: 'Jan', familyName: 'Novák', birthDate: '2008-04-01', externalId: null }],
      })
      for (const field of ['displayName', 'members', 'club', 'nation', 'ageCategoryId', 'eventBib', 'isTeam'] as const) {
        expect(validateObserved(entry[field]), `${field}: ${JSON.stringify(validateObserved.errors)}`).toBe(true)
      }
    })

    it('accepts a member without birthDate', async () => {
      const members = [{ givenName: 'Eva', familyName: 'Malá', externalId: { scheme: 'icf', value: '12345' } }]
      const res = await h.put(h.a.key, 'entries/e13', entryBody({ members }))
      expect(res.statusCode).toBe(200)
      expect((res.json() as EntryPutResponse).entry.members).toMatchObject({ state: 'known', value: members })
    })

    it('serves the Phase as LivePhase: stage, kind, scoringKind, pair with a null sibling, heats, no format', async () => {
      const res = await h.put(h.a.key, 'phases/K1M_BR1_6', phaseBody({ stage: 'semi-final', heats: true }))
      expect(res.statusCode).toBe(200)
      const { phase } = res.json() as PhasePutResponse
      expect(phase).toMatchObject({
        phaseId: 'K1M_BR1_6',
        classId: 'K1M',
        kind: 'race',
        stage: 'semi-final',
        scoringKind: 'duration',
        pair: { role: 'first', siblingPhaseId: null, combination: 'best' },
        heats: true,
        date: '2026-09-15',
        courseId: { state: 'unavailable', reason: 'not-applicable' },
        status: { state: 'known', value: 'scheduled' },
      })
      expect(phase).not.toHaveProperty('format')
    })

    it('serves the Course with the pushed gates', async () => {
      const res = await h.put(h.a.key, 'courses/C1', courseBody())
      expect(res.statusCode).toBe(200)
      const { course } = res.json() as CoursePutResponse
      expect(course).toMatchObject({ courseId: 'C1', eventId: h.a.eventId, gates: { state: 'known', value: courseBody().gates } })
    })

    // CONTRACTS §2.12, §8.3 "A Course is results data": present layout keys are known, absent ones not-yet.
    const layoutFields = (): Pick<CoursePut, 'layout' | 'slots' | 'captions'> => ({
      layout: 'NRSD',
      slots: [
        { slot: 1, kind: 'gate', gateNumber: 1, caption: 'Kámen' },
        { slot: 2, kind: 'gate', gateNumber: 2 },
        { slot: 3, kind: 'start-ramp' },
      ],
      captions: ['Kámen', '', ''],
    })

    it('stores a Course pushed with layout, slots and captions known, in the answer, the public read and course.updated', async () => {
      const res = await h.put(h.a.key, 'courses/C1', { ...courseBody(), ...layoutFields() })
      expect(res.statusCode, res.body).toBe(200)
      const fields = layoutFields()
      const expected = {
        layout: { state: 'known', value: fields.layout, source: 'bridge', confidence: 'authoritative', provisional: false },
        slots: { state: 'known', value: fields.slots, source: 'bridge' },
        captions: { state: 'known', value: fields.captions, source: 'bridge' },
      }
      const { course } = res.json() as CoursePutResponse
      expect(course).toMatchObject(expected)
      for (const field of ['layout', 'slots', 'captions'] as const) {
        expect(validateObserved(course[field]), `${field}: ${JSON.stringify(validateObserved.errors)}`).toBe(true)
      }

      const read = await h.app.inject({ method: 'GET', url: `/public/events/${h.a.eventId}` })
      expect(read.statusCode, read.body).toBe(200)
      expect((read.json() as { courses: unknown[] }).courses).toEqual([course])

      const message = h.published.get(h.a.eventId)?.find((m) => m.type === 'course.updated')
      expect(message?.type === 'course.updated' && message.course).toEqual(course)
    })

    it('serves layout, slots and captions not-yet after a later push of the same Course that leaves them out', async () => {
      expect((await h.put(h.a.key, 'courses/C1', { ...courseBody(), ...layoutFields() })).statusCode).toBe(200)
      const res = await h.put(h.a.key, 'courses/C1', courseBody())
      expect(res.statusCode, res.body).toBe(200)
      const notYet = { layout: { state: 'not-yet' }, slots: { state: 'not-yet' }, captions: { state: 'not-yet' } }
      expect((res.json() as CoursePutResponse).course).toMatchObject(notYet)

      const read = await h.app.inject({ method: 'GET', url: `/public/events/${h.a.eventId}` })
      expect((read.json() as { courses: unknown[] }).courses).toEqual([(res.json() as CoursePutResponse).course])

      const messages = h.published.get(h.a.eventId)?.filter((m) => m.type === 'course.updated') ?? []
      expect(messages).toHaveLength(2)
      expect(messages[1].type === 'course.updated' && messages[1].course).toMatchObject(notYet)
    })
  })

  describe('forward references', () => {
    it('accepts a Phase naming a Class and a Course not yet pushed, and the later pushes fill them', async () => {
      const phase = await h.put(h.a.key, 'phases/K1M_BR1_6', phaseBody({ courseId: 'C1' }))
      expect(phase.statusCode).toBe(200)
      expect((phase.json() as PhasePutResponse).phase.courseId).toMatchObject({ state: 'known', value: 'C1' })

      const cls = await h.put(h.a.key, 'classes/K1M', classBody())
      expect(cls.statusCode).toBe(200)
      const course = await h.put(h.a.key, 'courses/C1', courseBody())
      expect(course.statusCode).toBe(200)
      expect((await h.live.store.getClass(h.a.eventId, 'K1M'))?.name).toMatchObject({ value: 'Muži K1' })
      const classMessage = h.published.get(h.a.eventId)?.find((m) => m.type === 'class.updated')
      expect(classMessage?.type === 'class.updated' && classMessage.fields).toMatchObject({
        code: 'K1M',
        discipline: 'slalom',
        name: { value: 'Muži K1' },
      })
    })

    it('accepts an Entry naming a Class not yet pushed', async () => {
      expect((await h.put(h.a.key, 'entries/e12', entryBody({ classId: 'C1W' }))).statusCode).toBe(200)
    })
  })

  describe('validation', () => {
    async function expectNothingStored(): Promise<void> {
      expect(await h.live.store.currentSeq()).toBe(0)
      expect(h.published.get(h.a.eventId)).toEqual([])
    }

    it('refuses a member without the externalId key', async () => {
      const members = [{ givenName: 'Jan', familyName: 'Novák' }]
      expect(refusedFields(await h.put(h.a.key, 'entries/e12', { ...entryBody(), members }))).toEqual(['members.0.externalId'])
      await expectNothingStored()
    })

    it('refuses a member whose externalId is a bare string', async () => {
      const members = [{ givenName: 'Jan', familyName: 'Novák', externalId: '12345' }]
      expect(refusedFields(await h.put(h.a.key, 'entries/e12', { ...entryBody(), members }))).toEqual(['members.0.externalId'])
    })

    it('refuses a member whose externalId lacks scheme', async () => {
      const members = [{ givenName: 'Jan', familyName: 'Novák', externalId: { value: '12345' } }]
      expect(refusedFields(await h.put(h.a.key, 'entries/e12', { ...entryBody(), members }))).toEqual(['members.0.externalId.scheme'])
    })

    it.each([
      ['classes/K1M', { ...classBody(), discipline: 'sprint' }, 'discipline'],
      ['phases/K1M_BR1_6', { ...phaseBody(), scoringKind: 'points' }, 'scoringKind'],
      ['phases/K1M_BR1_6', { ...phaseBody(), kind: 'heat' }, 'kind'],
      ['phases/K1M_BR1_6', { ...phaseBody(), stage: 'repechage' }, 'stage'],
      ['phases/K1M_BR1_6', { ...phaseBody(), pair: { role: 'first', siblingPhaseId: null, combination: 'average' } }, 'pair.combination'],
      ['phases/K1M_BR1_6', { ...phaseBody(), status: 'finished' }, 'status'],
      ['courses/C1', { ...courseBody(), gates: [{ number: 1, kind: 'reverse' }] }, 'gates.0.kind'],
    ])('refuses a value outside the closed vocabulary: %s %j', async (path, body, field) => {
      expect(refusedFields(await h.put(h.a.key, path, body))).toEqual([field])
      await expectNothingStored()
    })

    it.each([
      ['classes/K1M', 'discipline'],
      ['phases/K1M_BR1_6', 'classId'],
      ['phases/K1M_BR1_6', 'date'],
      ['entries/e12', 'classId'],
      ['entries/e12', 'members'],
      ['courses/C1', 'gates'],
    ])('refuses a %s body missing %s', async (path, key) => {
      const full = { classes: classBody(), phases: phaseBody(), entries: entryBody(), courses: courseBody() }[path.split('/')[0]] as Record<string, unknown>
      const { [key]: _omitted, ...body } = full
      expect(refusedFields(await h.put(h.a.key, path, body))).toEqual([key])
      await expectNothingStored()
    })

    it('names every refused field', async () => {
      const fields = refusedFields(await h.put(h.a.key, 'classes/K1M', { ...classBody(), discipline: 'sprint', name: 7 }))
      expect(fields.sort()).toEqual(['discipline', 'name'])
    })

    it('refuses a Phase body carrying a format token', async () => {
      expect(refusedFields(await h.put(h.a.key, 'phases/K1M_BR1_6', { ...phaseBody(), format: 'BR1' }))).toEqual(['format'])
    })

    it('refuses a body that is not JSON', async () => {
      expectError(await h.put(h.a.key, 'classes/K1M', '{"code":', 'application/json'), 400, 'validation-failed')
    })
  })

  describe('vendor payloads', () => {
    it.each(['application/xml', 'text/xml', 'text/plain'])('refuses an XML document sent as %s with vendor-payload-rejected', async (type) => {
      const xml = '<?xml version="1.0" encoding="utf-8"?><Canoe123Data><Participants/></Canoe123Data>'
      expectError(await h.put(h.a.key, 'classes/K1M', xml, type), 400, 'vendor-payload-rejected')
      expect(h.published.get(h.a.eventId)).toEqual([])
    })

    it.each([
      ['xml', { xml: '<Canoe123Data/>' }],
      ['results', { results: [{ raceId: 'K1M_BR1_6', bib: '12', time: 9123 }] }],
      ['oncourse', { oncourse: [{ raceId: 'K1M_BR1_6', bib: '12' }] }],
    ])('refuses a JSON body in the legacy ingest’s %s shape with vendor-payload-rejected', async (_name, body) => {
      expectError(await h.put(h.a.key, 'entries/e12', body), 400, 'vendor-payload-rejected')
      expect(await h.live.store.currentSeq()).toBe(0)
    })
  })
})
