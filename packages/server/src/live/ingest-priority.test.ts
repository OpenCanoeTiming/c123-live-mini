import { describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import type { PublicEventResponse } from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../db/database.js'
import { createLiveBus, type StampedMessage } from './bus.js'
import { provisionEvent } from './provision.js'
import { registerLive, type LiveLimits } from './plugin.js'
import { createReadScheduler, type ReadScheduler } from './read-scheduler.js'

// What a storm of public reads does to an ingest request: the reads queue for the service's one core and
// one connection, and the timing data coming in is served between them, not after them. And a read
// queued behind others is still answered as of the moment it runs (CONTRACTS §1.6): a client that
// drops a message for what it has not read relies on a later read already including it.

const classBody = { code: 'K1M', name: 'Muži K1', discipline: 'slalom', ageCategories: [] }

async function open(options: { readScheduler?: ReadScheduler; limits?: LiveLimits } = {}) {
  const db = createDatabase(':memory:')
  await runMigrations(db)
  const app = Fastify({ logger: false })
  // Every read costs 1 ms of a clock that moves only with the reads, and a slice is 4 ms.
  let now = 0
  const readScheduler = options.readScheduler ?? createReadScheduler({ sliceMs: 4, now: () => (now += 1), yieldToLoop: (resume) => setImmediate(resume) })
  const live = registerLive(app, { db, bus: createLiveBus(), readScheduler, limits: options.limits })
  const event = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
  const published: StampedMessage[] = []
  live.bus.subscribe(event.eventId, (m) => published.push(m))
  await app.ready()
  const read = () => app.inject({ method: 'GET', url: `/public/events/${event.eventId}` })
  const putClass = () =>
    app.inject({
      method: 'PUT',
      url: '/ingest/v2/classes/K1M',
      headers: { 'x-api-key': event.key, 'content-type': 'application/json' },
      payload: JSON.stringify(classBody),
    })
  return { read, putClass, published }
}

describe('an ingest request among queued public reads', () => {
  it('is answered after a few reads, not after all of them', async () => {
    const { read, putClass } = await open()
    const order: string[] = []
    const reads = Array.from({ length: 100 }, (_, i) => read().then(() => order.push(`r${i}`)))
    const ingest = putClass().then((res) => {
      expect(res.statusCode).toBe(200)
      order.push('ingest')
    })
    await Promise.all([...reads, ingest])
    expect(order.indexOf('ingest')).toBeLessThanOrEqual(8)
  })
})

describe('a read that has not had its turn', () => {
  it('has done none of its HTTP work yet (the limit, the handler), while an ingest request is answered', async () => {
    // A scheduler that never gives a turn, and a limit of no reads at all: a read that is let through to its limit is answered 429 at once.
    const { read, putClass } = await open({ readScheduler: { run: () => new Promise(() => undefined) }, limits: { publicRead: { burst: 0, perSecond: 1 } } })
    const outcome = await Promise.race([read().then((res) => res.statusCode), new Promise((resolve) => setTimeout(() => resolve('waiting'), 50))])
    expect(outcome).toBe('waiting')
    expect((await putClass()).statusCode).toBe(200)
  })
})

describe('a read that waited in the queue', () => {
  it('is answered as of the moment it runs: it has the change if and only if its asOfSeq has the change', async () => {
    const { read, putClass, published } = await open()
    const reads = Array.from({ length: 30 }, () => read())
    const ingest = await putClass()
    expect(ingest.statusCode).toBe(200)
    const seq = published[0]!.seq
    const later = await read()
    for (const res of [...(await Promise.all(reads)), later]) {
      const body = res.json() as PublicEventResponse
      const hasChange = body.classes.some((c) => c.classId === 'K1M')
      expect(body.asOfSeq >= seq).toBe(hasChange)
    }
    expect((later.json() as PublicEventResponse).asOfSeq).toBeGreaterThanOrEqual(seq)
  })
})
