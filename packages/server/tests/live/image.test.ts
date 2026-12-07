import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify'
import { sql, type Kysely } from 'kysely'
import type {
  AdminEvent,
  AdminEventCreateResponse,
  AdminEventResponse,
  ErrorEnvelope,
  EventImagePutResponse,
  PublicEventResponse,
  PublicEventsResponse,
} from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../../src/db/database.js'
import type { Database } from '../../src/db/schema.js'
import type { StampedMessage } from '../../src/live/bus.js'
import type { Clock } from '../../src/live/clock.js'
import { registerLive, type LiveContext } from '../../src/live/plugin.js'

// The event image (CONTRACTS §8.3, §8.4): set with the master credential or the event's key, the
// body being the image (`image/png`, `image/jpeg`, `image/webp`, at most 524,288 bytes), served
// without authentication, `imageUrl` versioned and `null` without one. Not results data.

const MASTER = 'master-secret-for-tests'
const T0 = Date.parse('2026-09-15T10:00:00.000Z')
const LIMIT = 524_288

const clock: Clock = {
  now: () => T0,
  setTimeout: () => 0 as unknown as ReturnType<Clock['setTimeout']>,
  clearTimeout: () => undefined,
}

/** A body that starts as the type does, padded to `size` bytes. */
function image(type: 'png' | 'jpeg' | 'webp', size = 64, fill = 7): Buffer {
  const head =
    type === 'png'
      ? Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      : type === 'jpeg'
        ? Buffer.from([0xff, 0xd8, 0xff, 0xe0])
        : Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBP')])
  return Buffer.concat([head, Buffer.alloc(size - head.length, fill)])
}

interface Harness {
  db: Kysely<Database>
  app: FastifyInstance
  live: LiveContext
  create(name?: string): Promise<AdminEventCreateResponse>
  put(url: string, headers: Record<string, string>, type: string | undefined, body: Buffer | string): Promise<LightMyRequestResponse>
  master(eventId: string, type: string | undefined, body: Buffer | string): Promise<LightMyRequestResponse>
  ingest(key: string, type: string | undefined, body: Buffer | string): Promise<LightMyRequestResponse>
  get(url: string): Promise<LightMyRequestResponse>
}

let h: Harness

beforeEach(async () => {
  const db = createDatabase(':memory:')
  await runMigrations(db)
  const app = Fastify({ logger: false })
  const live = registerLive(app, { db, clock, masterPasswords: [MASTER] })
  await app.ready()
  const put: Harness['put'] = (url, headers, type, body) =>
    app.inject({ method: 'PUT', url, headers: { ...headers, ...(type ? { 'content-type': type } : {}) }, payload: body })
  h = {
    db,
    app,
    live,
    create: async (name = 'Jarní slalom') => {
      const r = await app.inject({
        method: 'POST',
        url: '/admin/v1/events',
        headers: { 'x-master-key': MASTER, 'content-type': 'application/json' },
        payload: JSON.stringify({ organiserName: 'TJ Slalom Praha', name }),
      })
      expect(r.statusCode, r.body).toBe(201)
      return r.json() as AdminEventCreateResponse
    },
    put,
    master: (eventId, type, body) => put(`/admin/v1/events/${eventId}/image`, { 'x-master-key': MASTER }, type, body),
    ingest: (key, type, body) => put('/ingest/v2/event/image', { 'x-api-key': key }, type, body),
    get: (url) => app.inject({ method: 'GET', url }),
  }
})

afterEach(async () => {
  await h.app.close()
  await h.db.destroy()
})

const code = (res: LightMyRequestResponse): string => (res.json() as ErrorEnvelope).error.code
const issues = (res: LightMyRequestResponse): unknown => (res.json() as { error: { details?: unknown } }).error.details

async function admin(eventId: string): Promise<AdminEvent> {
  const r = await h.app.inject({ method: 'GET', url: `/admin/v1/events/${eventId}`, headers: { 'x-master-key': MASTER } })
  return (r.json() as AdminEventResponse).event
}

async function entry(eventId: string): Promise<PublicEventsResponse['events'][number]> {
  const r = await h.get('/public/events')
  return (r.json() as PublicEventsResponse).events.find((e) => e.eventId === eventId)!
}

function refusedImage(res: LightMyRequestResponse): void {
  expect(res.statusCode, res.body).toBe(400)
  expect(code(res)).toBe('validation-failed')
  expect(issues(res)).toEqual([expect.objectContaining({ field: 'image' })])
}

describe('setting the image', () => {
  it.each(['png', 'jpeg', 'webp'] as const)('stores %s with the master credential and serves exactly those bytes and that type', async (type) => {
    const { event } = await h.create()
    const bytes = image(type, 300)
    const put = await h.master(event.eventId, `image/${type}`, bytes)
    expect(put.statusCode, put.body).toBe(200)
    const url = (put.json() as EventImagePutResponse).imageUrl
    expect(url).toMatch(new RegExp(`^/public/events/${event.eventId}/image\\?v=`))
    const got = await h.get(url)
    expect(got.statusCode).toBe(200)
    expect(got.rawPayload.equals(bytes)).toBe(true)
    expect(got.headers['content-type']).toBe(`image/${type}`)
    expect(got.headers['x-content-type-options']).toBe('nosniff')
    expect(got.headers['cache-control']).toMatch(/max-age=86400/)
  })

  it('stores it with the event key, on the key\'s own event only', async () => {
    const a = await h.create('A')
    const b = await h.create('B')
    const put = await h.ingest(a.key.apiKey, 'image/png', image('png'))
    expect(put.statusCode, put.body).toBe(200)
    expect((await h.get(`/public/events/${a.event.eventId}/image`)).statusCode).toBe(200)
    const other = await h.get(`/public/events/${b.event.eventId}/image`)
    expect(other.statusCode).toBe(404)
    expect(code(other)).toBe('image-not-found')
    expect((await admin(b.event.eventId)).imageUrl).toBeNull()
  })

  it('accepts 524,288 bytes and refuses 524,289 without storing them', async () => {
    const { event } = await h.create()
    expect((await h.master(event.eventId, 'image/png', image('png', LIMIT))).statusCode).toBe(200)
    const stored = (await h.get(`/public/events/${event.eventId}/image`)).rawPayload.length
    expect(stored).toBe(LIMIT)
    refusedImage(await h.master(event.eventId, 'image/jpeg', image('jpeg', LIMIT + 1)))
    const after = await h.get(`/public/events/${event.eventId}/image`)
    expect(after.headers['content-type']).toBe('image/png')
    const fresh = await h.create('Fresh')
    refusedImage(await h.ingest(fresh.key.apiKey, 'image/png', image('png', LIMIT + 1)))
    expect((await admin(fresh.event.eventId)).imageUrl).toBeNull()
  })

  it.each([
    ['image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['text/html', Buffer.from('<html></html>')],
    ['application/json', Buffer.from('{}')],
    ['image/jpeg', image('png')],
    ['image/png', image('jpeg')],
    ['image/webp', image('png')],
    ['image/png', Buffer.from('not an image at all')],
    ['image/png', Buffer.alloc(0)],
  ])('refuses %s with such a body, on both routes', async (type, body) => {
    const { event, key } = await h.create()
    refusedImage(await h.master(event.eventId, type, body))
    refusedImage(await h.ingest(key.apiKey, type, body))
    expect((await admin(event.eventId)).imageUrl).toBeNull()
  })

  it('refuses a body without a content type', async () => {
    const { event } = await h.create()
    refusedImage(await h.master(event.eventId, undefined, image('png')))
  })

  it('refuses a master image for an unknown event', async () => {
    const r = await h.master('evt_nope', 'image/png', image('png'))
    expect(r.statusCode).toBe(404)
    expect(code(r)).toBe('event-not-found')
  })
})

describe('who may set it', () => {
  it('refuses without a credential, with a wrong one, with the wrong kind and with a revoked key', async () => {
    const { event, key } = await h.create()
    const png = image('png')
    expect((await h.put(`/admin/v1/events/${event.eventId}/image`, {}, 'image/png', png)).statusCode).toBe(401)
    expect((await h.put(`/admin/v1/events/${event.eventId}/image`, { 'x-master-key': 'wrong' }, 'image/png', png)).statusCode).toBe(401)
    expect((await h.put(`/admin/v1/events/${event.eventId}/image`, { 'x-api-key': key.apiKey }, 'image/png', png)).statusCode).toBe(401)
    expect((await h.put('/ingest/v2/event/image', {}, 'image/png', png)).statusCode).toBe(401)
    expect((await h.put('/ingest/v2/event/image', { 'x-api-key': 'unknown' }, 'image/png', png)).statusCode).toBe(401)
    expect((await h.put('/ingest/v2/event/image', { 'x-master-key': MASTER }, 'image/png', png)).statusCode).toBe(401)
    const revoke = await h.app.inject({ method: 'DELETE', url: `/admin/v1/events/${event.eventId}/keys/${key.keyId}`, headers: { 'x-master-key': MASTER } })
    expect(revoke.statusCode).toBe(204)
    expect((await h.ingest(key.apiKey, 'image/png', png)).statusCode).toBe(403)
    expect((await admin(event.eventId)).imageUrl).toBeNull()
  })

  it('refuses the removal without a credential or with a revoked key', async () => {
    const { event, key } = await h.create()
    await h.master(event.eventId, 'image/png', image('png'))
    expect((await h.app.inject({ method: 'DELETE', url: `/admin/v1/events/${event.eventId}/image` })).statusCode).toBe(401)
    expect((await h.app.inject({ method: 'DELETE', url: '/ingest/v2/event/image' })).statusCode).toBe(401)
    await h.app.inject({ method: 'DELETE', url: `/admin/v1/events/${event.eventId}/keys/${key.keyId}`, headers: { 'x-master-key': MASTER } })
    expect((await h.app.inject({ method: 'DELETE', url: '/ingest/v2/event/image', headers: { 'x-api-key': key.apiKey } })).statusCode).toBe(403)
    expect((await h.get(`/public/events/${event.eventId}/image`)).statusCode).toBe(200)
  })
})

describe('imageUrl', () => {
  it('is null without an image and a new string after every upload, on the calendar, the event read and AdminEvent', async () => {
    const { event, key } = await h.create()
    const id = event.eventId
    expect((await entry(id)).imageUrl).toBeNull()
    expect((await admin(id)).imageUrl).toBeNull()

    await h.master(id, 'image/png', image('png'))
    const first = (await entry(id)).imageUrl
    expect(first).toMatch(/^\/public\/events\/[^/]+\/image\?v=./)
    expect((await admin(id)).imageUrl).toBe(first)
    const read = await h.get(`/public/events/${id}`)
    expect((read.json() as PublicEventResponse).imageUrl).toBe(first)

    // The same bytes again, through the other route: still a new version.
    await h.ingest(key.apiKey, 'image/png', image('png'))
    const second = (await entry(id)).imageUrl
    expect(second).not.toBe(first)
    expect((await admin(id)).imageUrl).toBe(second)
  })

  it('is null after DELETE on either route, which answers 204 with or without an image', async () => {
    const { event, key } = await h.create()
    const id = event.eventId
    await h.master(id, 'image/png', image('png'))
    const viaMaster = await h.app.inject({ method: 'DELETE', url: `/admin/v1/events/${id}/image`, headers: { 'x-master-key': MASTER } })
    expect(viaMaster.statusCode).toBe(204)
    expect((await entry(id)).imageUrl).toBeNull()
    expect((await admin(id)).imageUrl).toBeNull()
    const gone = await h.get(`/public/events/${id}/image`)
    expect(gone.statusCode).toBe(404)
    expect(code(gone)).toBe('image-not-found')

    const none = await h.app.inject({ method: 'DELETE', url: '/ingest/v2/event/image', headers: { 'x-api-key': key.apiKey } })
    expect(none.statusCode).toBe(204)
    await h.ingest(key.apiKey, 'image/webp', image('webp'))
    const viaKey = await h.app.inject({ method: 'DELETE', url: '/ingest/v2/event/image', headers: { 'x-api-key': key.apiKey } })
    expect(viaKey.statusCode).toBe(204)
    expect((await entry(id)).imageUrl).toBeNull()
  })

  it('is not the same as an earlier version after a removal and a new upload', async () => {
    const { event } = await h.create()
    const id = event.eventId
    await h.master(id, 'image/png', image('png'))
    const before = (await entry(id)).imageUrl
    await h.app.inject({ method: 'DELETE', url: `/admin/v1/events/${id}/image`, headers: { 'x-master-key': MASTER } })
    await h.master(id, 'image/png', image('png'))
    expect((await entry(id)).imageUrl).not.toBe(before)
  })
})

describe('serving it', () => {
  it('answers 404 event-not-found for an unknown event and 404 image-not-found for one without an image', async () => {
    const { event } = await h.create()
    const none = await h.get(`/public/events/${event.eventId}/image`)
    expect(none.statusCode).toBe(404)
    expect(code(none)).toBe('image-not-found')
    const unknown = await h.get('/public/events/evt_nope/image')
    expect(unknown.statusCode).toBe(404)
    expect(code(unknown)).toBe('event-not-found')
  })

  it('does not leave the image readable when the event is deleted', async () => {
    const { event } = await h.create()
    const id = event.eventId
    await h.master(id, 'image/png', image('png'))
    const del = await h.app.inject({ method: 'DELETE', url: `/admin/v1/events/${id}`, headers: { 'x-master-key': MASTER } })
    expect(del.statusCode).toBe(204)
    expect((await h.get(`/public/events/${id}/image`)).statusCode).toBe(404)
    const left = await sql<{ n: number }>`SELECT count(*) AS n FROM live_event_images`.execute(h.db)
    expect(left.rows[0]!.n).toBe(0)
    // An event created again under a new id does not inherit it.
    const again = await h.create('Again')
    expect((await h.get(`/public/events/${again.event.eventId}/image`)).statusCode).toBe(404)
  })
})

describe('not results data', () => {
  it('moves neither the state nor receiving, records no push and emits nothing', async () => {
    const { event, key } = await h.create()
    const id = event.eventId
    const seen: StampedMessage[] = []
    h.live.bus.subscribe(id, (m) => seen.push(m))
    const seq = await h.live.store.currentSeq()

    await h.master(id, 'image/png', image('png'))
    await h.ingest(key.apiKey, 'image/jpeg', image('jpeg'))
    await h.app.inject({ method: 'DELETE', url: '/ingest/v2/event/image', headers: { 'x-api-key': key.apiKey } })

    const read = await admin(id)
    expect(read.status).toBe('upcoming')
    expect(read.lastPushAt).toBeNull()
    expect((await entry(id)).receiving).toBe(false)
    expect(seen).toEqual([])
    expect(await h.live.store.currentSeq()).toBe(seq)
  })
})
