import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import type { Kysely } from 'kysely'
import { createDatabase, runMigrations } from '../../src/db/database.js'
import type { Database } from '../../src/db/schema.js'
import { createApp } from '../../src/app.js'
import type { Clock } from '../../src/live/clock.js'
import { provisionEvent, revokeKey, type ProvisionedEvent } from '../../src/live/provision.js'

// Public reads are limited per client address, and so are unknown or revoked ingest keys
// (CONTRACTS §8.4 "The service may limit a client address", §8.1; RULINGS R-39), on the injected clock.

vi.mock('../../src/live/provision.js', async (original) => {
  const real = await original<typeof import('../../src/live/provision.js')>()
  return { ...real, resolveKey: vi.fn(real.resolveKey) }
})
const provision = await import('../../src/live/provision.js')

const require = createRequire(import.meta.url)
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Ajv2020 = require('ajv/dist/2020.js').default as new (opts: object) => { compile(schema: object): (data: unknown) => boolean }
const validateError = new Ajv2020({ strict: false }).compile(require('@opencanoetiming/c123-contract/schemas/error.schema.json'))

let now: number
const clock: Clock = {
  now: () => now,
  setTimeout: () => undefined as never,
  clearTimeout: () => undefined,
}

let db: Kysely<Database>
let app: FastifyInstance

async function start(options: { hops?: number; badKey?: { burst: number; perSecond: number } } = {}) {
  app = createApp({
    db,
    logger: false,
    clock,
    trustProxyHops: options.hops ?? 0,
    limits: { publicRead: { burst: 5, perSecond: 1 }, badKey: options.badKey ?? { burst: 3, perSecond: 1 } },
  })
  await app.ready()
}

beforeEach(async () => {
  now = Date.parse('2026-09-15T10:00:00.000Z')
  db = createDatabase(':memory:')
  await runMigrations(db)
  vi.mocked(provision.resolveKey).mockClear()
})
afterEach(async () => {
  await app.close()
  await db.destroy()
})

const read = (remoteAddress: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url: '/public/events', remoteAddress, headers })

describe('public reads are limited per client address', () => {
  it('the sixth read inside a second is 429 with Retry-After and the error envelope; another address and the refill pass', async () => {
    await start()
    for (let i = 0; i < 5; i += 1) expect((await read('10.0.0.1')).statusCode).toBe(200)
    const limited = await read('10.0.0.1')
    expect(limited.statusCode).toBe(429)
    expect(limited.headers['retry-after']).toBe('1')
    expect(limited.json().error.code).toBe('rate-limited')
    expect(validateError(limited.json())).toBe(true)

    expect((await read('10.0.0.2')).statusCode).toBe(200)

    now += 1000
    expect((await read('10.0.0.1')).statusCode).toBe(200)
  })

  it('limits every public read, and only those', async () => {
    await start()
    for (let i = 0; i < 5; i += 1) await app.inject({ method: 'GET', url: '/public/events/e1/oncourse', remoteAddress: '10.0.0.1' })
    const sixth = await app.inject({ method: 'GET', url: '/public/events/e1/classes/K1M/standings', remoteAddress: '10.0.0.1' })
    expect(sixth.statusCode).toBe(429)
    expect((await app.inject({ method: 'GET', url: '/health', remoteAddress: '10.0.0.1' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/admin/v1/events', remoteAddress: '10.0.0.1' })).statusCode).toBe(401)
  })
})

describe('the client address behind a proxy', () => {
  it('with one trusted hop, different X-Forwarded-For count separately', async () => {
    await start({ hops: 1 })
    for (let i = 0; i < 5; i += 1) expect((await read('10.0.0.1', { 'x-forwarded-for': '203.0.113.1' })).statusCode).toBe(200)
    expect((await read('10.0.0.1', { 'x-forwarded-for': '203.0.113.1' })).statusCode).toBe(429)
    expect((await read('10.0.0.1', { 'x-forwarded-for': '203.0.113.2' })).statusCode).toBe(200)
  })

  it('with zero hops the header is ignored', async () => {
    await start({ hops: 0 })
    for (let i = 0; i < 5; i += 1) expect((await read('10.0.0.1', { 'x-forwarded-for': `203.0.113.${i}` })).statusCode).toBe(200)
    expect((await read('10.0.0.1', { 'x-forwarded-for': '203.0.113.99' })).statusCode).toBe(429)
  })
})

describe('unknown and revoked ingest keys are limited before the key lookup', () => {
  let valid: ProvisionedEvent
  const push = (key: string, remoteAddress = '10.0.0.1') =>
    app.inject({ method: 'PUT', url: '/ingest/v2/classes/K1M', remoteAddress, headers: { 'x-api-key': key }, payload: {} })

  beforeEach(async () => {
    await start()
    valid = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
  })

  it('thirty pushes with an unknown key: after the burst they are 429 and the lookup is not called; a valid key from the same address is accepted', async () => {
    expect([401, 403, 429]).not.toContain((await push(valid.key)).statusCode)
    vi.mocked(provision.resolveKey).mockClear()

    const codes: number[] = []
    let retryAfter: unknown
    for (let i = 0; i < 30; i += 1) {
      const res = await push('unknown-key')
      codes.push(res.statusCode)
      if (res.statusCode === 429) retryAfter = res.headers['retry-after']
    }
    expect(codes.slice(0, 3)).toEqual([401, 401, 401])
    expect(codes.slice(3)).toEqual(Array(27).fill(429))
    expect(retryAfter).toBe('1')
    expect(provision.resolveKey).toHaveBeenCalledTimes(3)

    expect([401, 403, 429]).not.toContain((await push(valid.key)).statusCode)
    // another address has its own small bucket
    expect((await push('unknown-key', '10.0.0.2')).statusCode).toBe(401)

    now += 1000
    expect((await push('unknown-key')).statusCode).toBe(401)
  })

  it('a revoked key counts as a bad key', async () => {
    await revokeKey(db, valid.key)
    const codes: number[] = []
    for (let i = 0; i < 5; i += 1) codes.push((await push(valid.key)).statusCode)
    expect(codes).toEqual([403, 403, 403, 429, 429])
  })
})
