import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import type { Kysely } from 'kysely'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  AttemptPut,
  ClassPut,
  EntryPut,
  Observed,
  PhasePut,
  PublicEventsResponse,
  PublicStreamMessage,
} from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../../src/db/database.js'
import type { Database } from '../../src/db/schema.js'
import { createApp } from '../../src/app.js'
import { provisionEvent, type ProvisionedEvent } from '../../src/live/provision.js'

// The site after the live switch (#297): the whole app in production mode on an in-memory
// database serves the SPA, the calendar and an event's stream from one origin, fed through
// /ingest/v2 (CONTRACTS §8.3, §8.4).

const INDEX_HTML = '<!doctype html><html><body><div id="root"></div></body></html>'
const AT = new Date().toISOString()

function known<T>(value: T): Observed<T> {
  return { state: 'known', value, observedAt: AT, source: 'bridge', confidence: 'authoritative', provisional: false }
}

const classBody: ClassPut = {
  code: 'K1M',
  name: 'Muži K1',
  discipline: 'slalom',
  ageCategories: [{ ageCategoryId: 'DM', name: 'Dorost' }],
}

const phaseBody: PhasePut = {
  classId: 'K1M',
  kind: 'race',
  stage: 'run',
  scoringKind: 'duration',
  pair: { role: 'first', siblingPhaseId: null, combination: 'best' },
  heats: false,
  date: AT.slice(0, 10),
  courseId: '1',
  scheduledStart: null,
  programmeOrder: 1,
  title: null,
  status: 'running',
}

const entryBody: EntryPut = {
  classId: 'K1M',
  displayName: 'NOVÁK Jan',
  isTeam: false,
  club: null,
  nation: 'CZE',
  ageCategoryId: 'DM',
  eventBib: null,
  members: [{ givenName: 'Jan', familyName: 'Novák', birthDate: '2008-04-01', externalId: null }],
}

const attemptBody: AttemptPut = {
  entry: known({ entryId: 'e12' }),
  run: known(1),
  status: known('finished'),
  outcome: known({ kind: 'duration', runSeconds: 90.5, penaltySeconds: 2, totalSeconds: 92.5 }),
}

/** Reads SSE frames until one of each wanted type has come, or two seconds pass. */
async function readStream(res: Response, wanted: string[]): Promise<PublicStreamMessage[]> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  const received: PublicStreamMessage[] = []
  let buffer = ''
  const deadline = setTimeout(() => void reader.cancel(), 2000)
  try {
    while (!wanted.every((t) => received.some((m) => m.type === t))) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value
      let cut: number
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const data = buffer
          .slice(0, cut)
          .split('\n')
          .find((l) => l.startsWith('data:'))
        buffer = buffer.slice(cut + 2)
        if (data) received.push(JSON.parse(data.slice('data:'.length)) as PublicStreamMessage)
      }
    }
  } finally {
    clearTimeout(deadline)
    await reader.cancel().catch(() => undefined)
  }
  return received
}

describe('the site on the new API', () => {
  let db: Kysely<Database>
  let app: FastifyInstance
  let dist: string
  let base: string
  let event: ProvisionedEvent
  const saved = { env: process.env.NODE_ENV, dist: process.env.CLIENT_DIST_PATH }

  beforeEach(async () => {
    dist = mkdtempSync(join(tmpdir(), 'c123-live-mini-site-'))
    writeFileSync(join(dist, 'index.html'), INDEX_HTML)
    process.env.NODE_ENV = 'production'
    process.env.CLIENT_DIST_PATH = dist
    db = createDatabase(':memory:')
    await runMigrations(db)
    app = createApp({ db, logger: false, masterPasswords: ['site-test'] })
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

  async function put(path: string, body: unknown): Promise<void> {
    const res = await fetch(`${base}/ingest/v2/${path}`, {
      method: 'PUT',
      headers: { 'x-api-key': event.key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    expect(res.status, await res.text()).toBeLessThan(300)
  }

  it('serves the page, the calendar and the stream of a pushed event from one origin', async () => {
    const stream = await fetch(`${base}/public/events/${event.eventId}/stream`, { headers: { accept: 'text/event-stream' } })
    expect(stream.status).toBe(200)
    expect(stream.headers.get('content-type')).toMatch(/^text\/event-stream/)

    await put('classes/K1M', classBody)
    await put('phases/K1M_BR1', phaseBody)
    await put('entries/e12', entryBody)
    await put('attempts/K1M_BR1/12', attemptBody)

    const types = (await readStream(stream, ['class.updated', 'phase.updated', 'entry.updated', 'attempt.updated'])).map(
      (m) => m.type,
    )
    expect(types).toEqual(expect.arrayContaining(['class.updated', 'phase.updated', 'entry.updated', 'attempt.updated']))

    const page = await fetch(`${base}/`, { headers: { accept: 'text/html' } })
    expect(page.status).toBe(200)
    expect(await page.text()).toBe(INDEX_HTML)

    const calendar = await fetch(`${base}/public/events`, { headers: { accept: 'application/json' } })
    expect(calendar.status).toBe(200)
    const body = (await calendar.json()) as PublicEventsResponse
    expect(body.events).toEqual([
      expect.objectContaining({ eventId: event.eventId, name: 'Jarní pohár', status: 'live' }),
    ])

    const read = await fetch(`${base}/public/events/${event.eventId}`)
    expect(read.status).toBe(200)
  })
})
