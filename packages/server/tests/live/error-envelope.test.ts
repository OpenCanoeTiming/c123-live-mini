import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import type { Kysely } from 'kysely'
import type { ErrorEnvelope } from '@opencanoetiming/c123-contract'
import { createApp } from '../../src/app.js'
import { createDatabase, runMigrations } from '../../src/db/database.js'
import type { Database } from '../../src/db/schema.js'
import { provisionEvent, type ProvisionedEvent } from '../../src/live/provision.js'

// An error no route answers itself is still the envelope (CONTRACTS §1.4): a body that cannot be
// read as the route's JSON is `400 validation-failed` naming `body`, a body larger than the server
// reads is `413 payload-too-large`, anything else is `500 internal-error` that names no internals.
// The event image over its limit stays `400 validation-failed` naming `image` (§8.3).

const MASTER = 'master-secret-for-tests'
const JSON_TYPE = { 'content-type': 'application/json' }

let db: Kysely<Database>
let app: FastifyInstance
let event: ProvisionedEvent
const savedEnv = process.env.NODE_ENV

beforeEach(async () => {
  db = createDatabase(':memory:')
  await runMigrations(db)
  app = createApp({ db, logger: false, masterPasswords: [MASTER] })
  event = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
  await app.ready()
})

afterEach(async () => {
  process.env.NODE_ENV = savedEnv
  await app.close()
  await db.destroy()
})

function envelope(r: LightMyRequestResponse): ErrorEnvelope['error'] {
  const body = r.json() as Record<string, unknown>
  expect(Object.keys(body)).toEqual(['error'])
  return (body as unknown as ErrorEnvelope).error
}

const ingest = (payload: string | Buffer, headers: Record<string, string> = JSON_TYPE) =>
  app.inject({ method: 'PUT', url: '/ingest/v2/event', headers: { 'x-api-key': event.key, ...headers }, payload })

describe('a body the server cannot read as the route JSON: 400 validation-failed naming body', () => {
  const bodyIssue = (r: LightMyRequestResponse) => {
    expect(r.statusCode).toBe(400)
    const error = envelope(r)
    expect(error.code).toBe('validation-failed')
    expect(error).toHaveProperty('details', [expect.objectContaining({ field: 'body' })])
  }

  it('on an ingest route: malformed JSON', async () => bodyIssue(await ingest('{"name":')))
  it('on an ingest route: an empty JSON body', async () => bodyIssue(await ingest('')))
  it('on an admin route: malformed JSON', async () =>
    bodyIssue(
      await app.inject({ method: 'POST', url: '/admin/v1/events', headers: { 'x-master-key': MASTER, ...JSON_TYPE }, payload: '{' }),
    ))
})

describe('a body larger than the server reads: 413 payload-too-large', () => {
  const big = JSON.stringify({ name: 'x'.repeat(2 * 1024 * 1024) })
  const tooLarge = (r: LightMyRequestResponse) => {
    expect(r.statusCode).toBe(413)
    expect(envelope(r).code).toBe('payload-too-large')
  }

  it('on an ingest route', async () => tooLarge(await ingest(big)))
  it('on an admin route', async () =>
    tooLarge(await app.inject({ method: 'POST', url: '/admin/v1/events', headers: { 'x-master-key': MASTER, ...JSON_TYPE }, payload: big })))
})

describe('the event image over its limit stays 400 validation-failed naming image (§8.3)', () => {
  it('answers image, not payload-too-large', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(524_288)])
    const r = await app.inject({
      method: 'PUT',
      url: '/ingest/v2/event/image',
      headers: { 'x-api-key': event.key, 'content-type': 'image/png' },
      payload: png,
    })
    expect(r.statusCode).toBe(400)
    const error = envelope(r)
    expect(error.code).toBe('validation-failed')
    expect(error).toHaveProperty('details', [{ field: 'image', issue: 'too-large' }])
  })
})

describe('anything else: 500 internal-error naming no internals, in any NODE_ENV', () => {
  for (const env of ['development', 'production', 'test']) {
    it(`a database failure on a public read (NODE_ENV=${env})`, async () => {
      process.env.NODE_ENV = env
      await app.inject({ method: 'GET', url: '/health' })
      await db.destroy()
      const r = await app.inject({ method: 'GET', url: `/public/events/${event.eventId}` })
      expect(r.statusCode).toBe(500)
      const error = envelope(r)
      expect(error.code).toBe('internal-error')
      expect(error.message).not.toMatch(/sqlite|kysely|destroy|database|live_|select/i)
    })
  }
})
