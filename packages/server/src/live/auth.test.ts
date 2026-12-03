import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Kysely } from 'kysely'
import { createDatabase, runMigrations } from '../db/database.js'
import type { Database } from '../db/schema.js'
import { ingestAuth, ingestEventId } from './auth.js'
import { createLiveBus } from './bus.js'
import type { Clock } from './clock.js'
import { createLiveStore } from './store.js'
import type { LiveContext } from './plugin.js'
import { provisionEvent, type ProvisionedEvent } from './provision.js'

// The per-key rate limit on ingest writes (CONTRACTS §1.4, §8.1): 429 rate-limited with Retry-After.

const require = createRequire(import.meta.url)
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Ajv2020 = require('ajv/dist/2020.js').default as new (opts: object) => { compile(schema: object): (data: unknown) => boolean }
const validateError = new Ajv2020({ strict: false }).compile(require('@opencanoetiming/c123-contract/schemas/error.schema.json'))

describe('ingest auth: per-key rate limit', () => {
  let db: Kysely<Database>
  let app: FastifyInstance
  let now: number
  let a: ProvisionedEvent
  let b: ProvisionedEvent

  beforeEach(async () => {
    db = createDatabase(':memory:')
    await runMigrations(db)
    now = Date.parse('2026-09-15T10:00:00.000Z')
    const clock: Clock = { now: () => now, setTimeout: () => { throw new Error('no timers') }, clearTimeout: () => undefined }
    const ctx: LiveContext = { db, store: createLiveStore(db), bus: createLiveBus(), clock }
    app = Fastify({ logger: false })
    app.register(async (scope) => {
      scope.addHook('onRequest', ingestAuth(ctx, { burst: 2, perSecond: 1 }))
      scope.put('/probe', async (request) => ({ eventId: ingestEventId(request) }))
    })
    a = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
    b = await provisionEvent(db, { organiserName: 'KK Brno', name: 'Brněnský slalom' })
    await app.ready()
  })
  afterEach(async () => {
    await app.close()
    await db.destroy()
  })

  const probe = (key: string) => app.inject({ method: 'PUT', url: '/probe', headers: { 'x-api-key': key } })

  it('resolves the key to its event', async () => {
    const res = await probe(a.key)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ eventId: a.eventId })
  })

  it('answers 429 rate-limited with Retry-After once a key exhausts its burst, and lets it through again later', async () => {
    expect((await probe(a.key)).statusCode).toBe(200)
    expect((await probe(a.key)).statusCode).toBe(200)
    const limited = await probe(a.key)
    expect(limited.statusCode).toBe(429)
    expect(limited.headers['retry-after']).toBe('1')
    const body = limited.json()
    expect(body.error.code).toBe('rate-limited')
    expect(validateError(body)).toBe(true)

    // Another key has its own budget.
    expect((await probe(b.key)).statusCode).toBe(200)

    now += 1000
    expect((await probe(a.key)).statusCode).toBe(200)
  })
})
