import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import type { Kysely } from 'kysely'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDatabase, runMigrations } from '../../src/db/database.js'
import type { Database } from '../../src/db/schema.js'
import { createApp } from '../../src/app.js'
import { provisionEvent, type ProvisionedEvent } from '../../src/live/provision.js'

// Security headers of the single-origin site (#122, docs/ARCHITECTURE.md "Security headers"): the
// page, a hashed asset, a public read and the event stream all carry them in production mode. The
// stream writes its own head after `reply.hijack()`, so hooks never reach it.

const INDEX_HTML = '<!doctype html><html><body><div id="root"></div></body></html>'

const SAME_ON_EVERY_RESPONSE = [
  'content-security-policy',
  'x-content-type-options',
  'referrer-policy',
  'strict-transport-security',
] as const

describe('security headers in production mode', () => {
  let db: Kysely<Database>
  let app: FastifyInstance
  let dist: string
  let base: string
  let event: ProvisionedEvent
  const saved = { env: process.env.NODE_ENV, dist: process.env.CLIENT_DIST_PATH }

  beforeEach(async () => {
    dist = mkdtempSync(join(tmpdir(), 'c123-live-mini-headers-'))
    writeFileSync(join(dist, 'index.html'), INDEX_HTML)
    mkdirSync(join(dist, 'assets'))
    writeFileSync(join(dist, 'assets', 'index-abc123.js'), 'console.log(1)')
    process.env.NODE_ENV = 'production'
    process.env.CLIENT_DIST_PATH = dist
    db = createDatabase(':memory:')
    await runMigrations(db)
    app = createApp({ db, logger: false, masterPasswords: ['headers-test'] })
    event = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
    base = await app.listen({ port: 0, host: '127.0.0.1' })
  })

  afterEach(async () => {
    await app.close()
    await db.destroy()
    rmSync(dist, { recursive: true, force: true })
    if (saved.env === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = saved.env
    if (saved.dist === undefined) delete process.env.CLIENT_DIST_PATH
    else process.env.CLIENT_DIST_PATH = saved.dist
  })

  async function get(path: string, accept: string): Promise<Response> {
    return fetch(`${base}${path}`, { headers: { accept } })
  }

  function policy(res: Response): Map<string, string> {
    const csp = res.headers.get('content-security-policy')
    expect(csp).not.toBeNull()
    return new Map(
      csp!
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const [name, ...sources] = d.split(/\s+/)
          return [name, sources.join(' ')] as const
        }),
    )
  }

  const routes = (): [string, string, string][] => [
    ['the page', '/', 'text/html'],
    ['a hashed asset', '/assets/index-abc123.js', '*/*'],
    ['the calendar read', '/public/events', 'application/json'],
    ['an event read', `/public/events/${event.eventId}`, 'application/json'],
  ]

  it.each([0, 1, 2, 3])('route %i carries the full set', async (i) => {
    const [, path, accept] = routes()[i]
    const res = await get(path, accept)
    expect(res.status).toBe(200)
    for (const name of SAME_ON_EVERY_RESPONSE) expect(res.headers.get(name), name).not.toBeNull()
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('strict-transport-security')).toMatch(/max-age=\d+/)
    const csp = policy(res)
    expect(csp.get('default-src')).toBe("'self'")
    expect(csp.get('script-src')).toBe("'self'")
    expect(csp.get('connect-src')).toBe("'self'")
    expect(csp.get('frame-ancestors')).toBe("'none'")
  })

  it('the stream carries every header the other public routes carry, with the same policy', async () => {
    const read = await get('/public/events', 'application/json')
    const stream = await get(`/public/events/${event.eventId}/stream`, 'text/event-stream')
    try {
      expect(stream.status).toBe(200)
      expect(stream.headers.get('content-type')).toMatch(/^text\/event-stream/)
      for (const name of SAME_ON_EVERY_RESPONSE) {
        expect(read.headers.get(name), `read ${name}`).not.toBeNull()
        expect(stream.headers.get(name), `stream ${name}`).toBe(read.headers.get(name))
      }
    } finally {
      await stream.body?.cancel()
    }
  })

  it('the policy allows the stream and no WebSocket source', async () => {
    const csp = policy(await get('/', 'text/html'))
    expect(csp.get('connect-src')).toBe("'self'")
    for (const sources of csp.values()) expect(sources).not.toMatch(/\bwss?:/)
  })

  it('sends no HSTS outside production mode', async () => {
    process.env.NODE_ENV = 'test'
    const other = createApp({ db, logger: false, masterPasswords: [] })
    try {
      const res = await other.inject({ method: 'GET', url: '/public/events' })
      expect(res.headers['content-security-policy']).toBeDefined()
      expect(res.headers['strict-transport-security']).toBeUndefined()
    } finally {
      await other.close()
    }
  })
})
