import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify'
import type { Kysely } from 'kysely'
import type {
  AttemptPut,
  ClassPut,
  EntryPut,
  ErrorEnvelope,
  Observed,
  PhasePut,
  PublicAttemptsResponse,
  PublicEntry,
  PublicPerson,
  PublicStanding,
  PublicStreamMessage,
  Attempt,
} from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../../src/db/database.js'
import type { Database } from '../../src/db/schema.js'
import { createLiveBus, type LiveBus, type StampedMessage } from '../../src/live/bus.js'
import type { Clock, TimerHandle } from '../../src/live/clock.js'
import { registerLive } from '../../src/live/plugin.js'
import { provisionEvent, type BirthDatePublication, type ProvisionedEvent } from '../../src/live/provision.js'

// The public stream of CONTRACTS §8.4 (§1.6): Server-Sent Events on a listening server, read by a
// real HTTP client, with the heartbeat driven by a fake Clock.

const T0 = Date.parse('2026-09-15T10:00:00.000Z')
const AT = '2026-09-15T09:59:00.000Z'
const HEARTBEAT_MS = 15_000
const MASTER = 'master-secret-for-tests'

interface FakeClock extends Clock {
  advance(ms: number): void
  pending(): number
}

function fakeClock(): FakeClock {
  let now = T0
  let next = 0
  const timers = new Map<number, { at: number; callback: () => void }>()
  return {
    now: () => now,
    setTimeout(callback, ms) {
      const id = ++next
      timers.set(id, { at: now + ms, callback })
      return id as unknown as TimerHandle
    },
    clearTimeout(handle) {
      timers.delete(handle as unknown as number)
    },
    advance(ms) {
      const end = now + ms
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        now = due[1].at
        due[1].callback()
      }
      now = end
    },
    pending: () => timers.size,
  }
}

/** A bus that counts the stream's live subscriptions. */
function countingBus(): { bus: LiveBus; active(): number } {
  const inner = createLiveBus()
  let active = 0
  return {
    bus: {
      publish: (eventId, message) => inner.publish(eventId, message),
      subscribe(eventId, listener) {
        active++
        const off = inner.subscribe(eventId, listener)
        return () => {
          active--
          off()
        }
      },
    },
    active: () => active,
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

const phaseBody = (): PhasePut => ({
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

const finished = (entryId: string, total: number): AttemptPut => ({
  entry: known({ entryId }),
  run: known(1),
  status: known('finished'),
  outcome: known({ kind: 'duration', runSeconds: total - 2, penaltySeconds: 2, totalSeconds: total }),
})

/** One frame per the §8.4 framing: a default `message` event whose `data` is one JSON object carrying `type`. */
function parseFrame(frame: string): PublicStreamMessage {
  const lines = frame.split('\n')
  for (const line of lines) expect(line, frame).not.toMatch(/^event:/)
  const data = lines.filter((line) => line.startsWith('data:'))
  expect(data, frame).toHaveLength(1)
  const message = JSON.parse(data[0].slice('data:'.length)) as PublicStreamMessage
  expect(typeof message, frame).toBe('object')
  expect(typeof message.type, frame).toBe('string')
  return message
}

interface Stream {
  status: number
  contentType: string | null
  /** Every message received so far, in arrival order. */
  received: PublicStreamMessage[]
  /** The next message, or a failure after two seconds of real time with none; `untimed` waits for the message alone. */
  next(untimed?: boolean): Promise<PublicStreamMessage>
  /** Reads until a message satisfies the predicate; returns it. */
  until(predicate: (m: PublicStreamMessage) => boolean, untimed?: boolean): Promise<PublicStreamMessage>
  close(): void
}

async function openStream(url: string): Promise<Stream> {
  const abort = new AbortController()
  const res = await fetch(url, { headers: { accept: 'text/event-stream' }, signal: abort.signal })
  const received: PublicStreamMessage[] = []
  const queue: PublicStreamMessage[] = []
  const waiters: Array<(m: PublicStreamMessage) => void> = []
  let failure: unknown
  if (res.ok && res.body) {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    void (async () => {
      let buffer = ''
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) return
          buffer += value
          let cut: number
          while ((cut = buffer.indexOf('\n\n')) >= 0) {
            const frame = buffer.slice(0, cut)
            buffer = buffer.slice(cut + 2)
            let message: PublicStreamMessage
            try {
              message = parseFrame(frame)
            } catch (e) {
              failure = e
              continue
            }
            received.push(message)
            const waiter = waiters.shift()
            if (waiter) waiter(message)
            else queue.push(message)
          }
        }
      } catch {
        // aborted
      }
    })()
  }
  const next = (untimed = false): Promise<PublicStreamMessage> => {
    if (failure) return Promise.reject(failure)
    const queued = queue.shift()
    if (queued) return Promise.resolve(queued)
    return new Promise((resolve, reject) => {
      const timer = untimed ? undefined : setTimeout(() => reject(failure ?? new Error('no frame within 2 s')), 2000)
      waiters.push((m) => {
        clearTimeout(timer)
        resolve(m)
      })
    })
  }
  return {
    status: res.status,
    contentType: res.headers.get('content-type'),
    received,
    next,
    async until(predicate, untimed) {
      for (;;) {
        const m = await next(untimed)
        if (predicate(m)) return m
      }
    },
    close: () => {
      abort.abort()
      if (!res.ok) void res.body?.cancel().catch(() => undefined)
    },
    ...(res.ok ? {} : { body: await res.text() }),
  } as Stream
}

function seqOf(m: PublicStreamMessage): number | undefined {
  return (m as { seq?: number }).seq
}

async function waitUntil(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met within 2 s')
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe('public stream', () => {
  let db: Kysely<Database>
  let app: FastifyInstance
  let clock: FakeClock
  let counting: ReturnType<typeof countingBus>
  let base: string
  let event: ProvisionedEvent
  let streams: Stream[]
  let live: ReturnType<typeof registerLive>

  beforeEach(async () => {
    db = createDatabase(':memory:')
    await runMigrations(db)
    app = Fastify({ logger: false })
    clock = fakeClock()
    counting = countingBus()
    live = registerLive(app, { db, bus: counting.bus, clock, masterPasswords: [MASTER] })
    event = await provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' })
    base = await app.listen({ port: 0, host: '127.0.0.1' })
    streams = []
  })
  afterEach(async () => {
    for (const s of streams) s.close()
    await app.close()
    await db.destroy()
  })

  async function stream(eventId: string): Promise<Stream> {
    const s = await openStream(`${base}/public/events/${eventId}/stream`)
    streams.push(s)
    return s
  }

  function put(key: string, path: string, body: unknown): Promise<LightMyRequestResponse> {
    return app.inject({
      method: 'PUT',
      url: `/ingest/v2/${path}`,
      headers: { 'x-api-key': key, 'content-type': 'application/json' },
      payload: JSON.stringify(body),
    })
  }

  async function pushed(res: Promise<LightMyRequestResponse>): Promise<void> {
    const r = await res
    expect(r.statusCode, r.body).toBeLessThan(300)
  }

  function provision(birthDatePublication?: BirthDatePublication): Promise<ProvisionedEvent> {
    return provisionEvent(db, { organiserName: 'TJ Slalom Praha', name: 'Podzimní pohár', birthDatePublication })
  }

  it('answers 404 event-not-found for an unknown event', async () => {
    const res = await fetch(`${base}/public/events/evt_unknown/stream`, { headers: { accept: 'text/event-stream' } })
    expect(res.status).toBe(404)
    expect(((await res.json()) as ErrorEnvelope).error.code).toBe('event-not-found')
  })

  it('serves text/event-stream whose every frame is one default message event with one JSON object carrying type', async () => {
    const s = await stream(event.eventId)
    expect(s.status).toBe(200)
    expect(s.contentType).toMatch(/^text\/event-stream/)
    await pushed(put(event.key, 'classes/K1M', classBody()))
    await pushed(put(event.key, 'phases/K1M_BR1', phaseBody()))
    await pushed(put(event.key, 'entries/e12', entryBody()))
    await pushed(put(event.key, 'attempts/K1M_BR1/12', finished('e12', 92.5)))
    clock.advance(HEARTBEAT_MS)
    await s.until((m) => m.type === 'heartbeat')
    const types = new Set(s.received.map((m) => m.type))
    for (const type of ['class.updated', 'phase.updated', 'entry.updated', 'attempt.updated', 'standing.updated', 'heartbeat']) {
      expect(types, type).toContain(type)
    }
  })

  describe('a re-baseline of a large Phase', () => {
    const BOATS = 117
    const GATES = 23
    /** An Attempt as the recorded race of 2026-09-19 carries it: every gate with the penalties of the crew, the splits, the faults. */
    const boat = (i: number): AttemptPut & { bib: string } => ({
      bib: String(i + 1),
      entry: known({ entryId: `e${i + 1}` }),
      run: known(1),
      startOrder: known(i + 1),
      status: known('finished'),
      outcome: known({ kind: 'duration', runSeconds: 88 + i / 10, penaltySeconds: 2, totalSeconds: 90 + i / 10 }),
      gates: known(Array.from({ length: GATES }, (_, g) => ({ number: g + 1, penalty: g % 7 === 0 ? 2 : 0, memberPenalties: [0, g % 7 === 0 ? 2 : 0] }))),
      splits: known(Array.from({ length: GATES }, (_, g) => ({ number: g + 1, elapsedSeconds: 3.5 + g * 3.7 }))),
      faults: known({ count: 3, gates: ['2', '9', '16'], lastCleanSlot: 1 }),
      placement: known({ rank: i + 1, order: i + 1 }),
      courseOrder: known(i + 1),
    })

    it('reaches a reader that takes everything, whole, and keeps it: a big frame is not a slow reader', async () => {
      await pushed(put(event.key, 'classes/K1M', classBody()))
      await pushed(put(event.key, 'phases/K1M_BR1', phaseBody()))
      for (let i = 0; i < BOATS; i += 1) await pushed(put(event.key, `entries/e${i + 1}`, entryBody({ displayName: `BOAT ${i + 1}` })))
      const s = await stream(event.eventId)
      await pushed(put(event.key, 'phases/K1M_BR1/attempts', { attempts: Array.from({ length: BOATS }, (_, i) => boat(i)) }))
      const replaced = await s.until((m) => m.type === 'scope.replaced', true)
      expect(replaced.type === 'scope.replaced' && replaced.attempts).toHaveLength(BOATS)
      // The frame is bigger than the cap a reader may leave unread, which is the point of the case.
      expect(JSON.stringify(replaced).length).toBeGreaterThan(256 * 1024)
      clock.advance(HEARTBEAT_MS)
      await s.until((m) => m.type === 'heartbeat', true)
    })
  })

  describe('heartbeat', () => {
    it('sends a heartbeat within every 15 s of Clock time, with asOfSeq and serverTime and no seq', async () => {
      const s = await stream(event.eventId)
      clock.advance(HEARTBEAT_MS)
      const first = await s.next()
      expect(first).toEqual({ type: 'heartbeat', asOfSeq: expect.any(Number), serverTime: new Date(T0 + HEARTBEAT_MS).toISOString() })
      expect(first).not.toHaveProperty('seq')

      await pushed(put(event.key, 'classes/K1M', classBody()))
      const message = await s.next()
      expect(message.type).toBe('class.updated')
      clock.advance(HEARTBEAT_MS)
      const second = await s.until((m) => m.type === 'heartbeat')
      expect(second).not.toHaveProperty('seq')
      expect((second as { asOfSeq: number }).asOfSeq).toBe(seqOf(message))
    })
  })

  it('carries every message with its seq, in seq order', async () => {
    const s = await stream(event.eventId)
    await pushed(put(event.key, 'classes/K1M', classBody()))
    await pushed(put(event.key, 'phases/K1M_BR1', phaseBody()))
    for (let bib = 1; bib <= 20; bib++) {
      await pushed(put(event.key, `entries/e${bib}`, entryBody({ displayName: `RACER ${bib}` })))
      await pushed(put(event.key, `attempts/K1M_BR1/${bib}`, finished(`e${bib}`, 90 + bib)))
    }
    const last = (await app.inject({ method: 'GET', url: `/public/events/${event.eventId}/phases/K1M_BR1/attempts` })).json<PublicAttemptsResponse>()
    await s.until((m) => seqOf(m) === last.asOfSeq)
    const seqs = s.received.map(seqOf)
    for (const seq of seqs) expect(Number.isInteger(seq)).toBe(true)
    for (let i = 1; i < seqs.length; i++) expect(seqs[i]!).toBeGreaterThan(seqs[i - 1]!)
  })

  it('never carries one event’s messages on another event’s stream', async () => {
    const other = await provision()
    const a = await stream(event.eventId)
    const b = await stream(other.eventId)
    await pushed(put(other.key, 'classes/C1W', { ...classBody(), code: 'C1W', name: 'Ženy C1' }))
    await pushed(put(event.key, 'classes/K1M', classBody()))
    expect(await a.next()).toMatchObject({ type: 'class.updated', classId: 'K1M' })
    expect(await b.next()).toMatchObject({ type: 'class.updated', classId: 'C1W' })
    expect(a.received.filter((m) => m.type === 'class.updated').map((m) => (m as { classId: string }).classId)).toEqual(['K1M'])
  })

  it('drops a closed connection from the fan-out and stops its heartbeat', async () => {
    const s = await stream(event.eventId)
    expect(counting.active()).toBe(1)
    expect(clock.pending()).toBe(1)
    s.close()
    await waitUntil(() => counting.active() === 0 && clock.pending() === 0)
    await pushed(put(event.key, 'classes/K1M', classBody()))
  })

  it('leaves no subscription and no heartbeat for a client that left before the stream opened', async () => {
    // A second server whose hook holds the request until its client has gone, so the handler
    // starts only after the connection closed.
    const late = Fastify({ logger: false })
    const lateClock = fakeClock()
    const lateBus = countingBus()
    let arrived!: () => void
    const entered = new Promise<void>((resolve) => (arrived = resolve))
    late.addHook('onRequest', async (request) => {
      if (!request.url.endsWith('/stream')) return
      const closed = new Promise((resolve) => request.raw.socket.once('close', resolve))
      arrived()
      await closed
    })
    registerLive(late, { db, bus: lateBus.bus, clock: lateClock })
    const url = await late.listen({ port: 0, host: '127.0.0.1' })
    try {
      const abort = new AbortController()
      const res = fetch(`${url}/public/events/${event.eventId}/stream`, { signal: abort.signal }).catch(() => undefined)
      await entered
      abort.abort()
      await res
      await new Promise((r) => setTimeout(r, 100))
      expect(lateBus.active()).toBe(0)
      expect(lateClock.pending()).toBe(0)
    } finally {
      await late.close()
    }
  })

  describe('a change of the birth-date publication while a stream is open', () => {
    const setting = async (eventId: string, birthDatePublication: BirthDatePublication): Promise<void> => {
      const res = await app.inject({
        method: 'PATCH',
        url: `/admin/v1/events/${eventId}`,
        headers: { 'x-master-key': MASTER, 'content-type': 'application/json' },
        payload: JSON.stringify({ birthDatePublication }),
      })
      expect(res.statusCode, res.body).toBe(200)
    }
    const nextMembers = async (s: Stream): Promise<PublicPerson[]> => {
      const m = (await s.until((x) => x.type === 'entry.updated')) as { fields: Partial<PublicEntry> }
      return m.fields.members?.state === 'known' ? m.fields.members.value : []
    }

    it("applies 'none' to the next message of a stream opened under 'full'", async () => {
      const ev = await provision('full')
      const s = await stream(ev.eventId)
      await pushed(put(ev.key, 'entries/e12', entryBody()))
      expect((await nextMembers(s))[0].birthDate).toBe('2008-04-01')
      await setting(ev.eventId, 'none')
      await pushed(put(ev.key, 'entries/e13', entryBody()))
      const [person] = await nextMembers(s)
      expect(person).not.toHaveProperty('birthDate')
      expect(person).not.toHaveProperty('birthYear')
    })

    it("applies 'year' to the next message of a stream opened under 'full'", async () => {
      const ev = await provision('full')
      const s = await stream(ev.eventId)
      await setting(ev.eventId, 'year')
      await pushed(put(ev.key, 'entries/e12', entryBody()))
      const [person] = await nextMembers(s)
      expect(person).not.toHaveProperty('birthDate')
      expect(person.birthYear).toBe(2008)
    })

    it('applies a change made while the stream is still reading the event', async () => {
      const ev = await provision('full')
      // The stream's event read is held back: it returns the value read before the change.
      const read = live.store.getEvent.bind(live.store)
      let release!: () => void
      const gate = new Promise<void>((resolve) => (release = resolve))
      let held!: () => void
      const reading = new Promise<void>((resolve) => (held = resolve))
      live.store.getEvent = async (eventId) => {
        const record = await read(eventId)
        live.store.getEvent = read
        held()
        await gate
        return record
      }
      const opening = stream(ev.eventId)
      await reading
      await setting(ev.eventId, 'none')
      release()
      const s = await opening
      await pushed(put(ev.key, 'entries/e12', entryBody()))
      const [person] = await nextMembers(s)
      expect(person).not.toHaveProperty('birthDate')
      expect(person).not.toHaveProperty('birthYear')
    })

    it('leaves the streams of another event as they were', async () => {
      const ev = await provision('full')
      const other = await provision('full')
      const s = await stream(other.eventId)
      await setting(ev.eventId, 'none')
      await pushed(put(other.key, 'entries/e12', entryBody()))
      expect((await nextMembers(s))[0].birthDate).toBe('2008-04-01')
    })
  })

  describe('public shapes', () => {
    async function entryMembers(setting: BirthDatePublication): Promise<{ e12: PublicPerson[]; e7: PublicPerson[]; rename: PublicStreamMessage }> {
      const ev = await provision(setting)
      const s = await stream(ev.eventId)
      await pushed(put(ev.key, 'entries/e12', entryBody()))
      await pushed(put(ev.key, 'entries/e7', entryBody({ displayName: 'DVOŘÁK Petr', members: [{ givenName: 'Petr', familyName: 'Dvořák', externalId: null }] })))
      await pushed(put(ev.key, 'entries/e12', entryBody({ displayName: 'NOVÁK Jan st.' })))
      const members = async (): Promise<PublicPerson[]> => {
        const m = (await s.until((x) => x.type === 'entry.updated')) as { fields: Partial<PublicEntry> }
        expect(m.fields.members?.state).toBe('known')
        return m.fields.members?.state === 'known' ? m.fields.members.value : []
      }
      const e12 = await members()
      const e7 = await members()
      const rename = await s.until((x) => x.type === 'entry.updated')
      return { e12, e7, rename }
    }

    it("serves birthYear only under 'year', null without a pushed birthDate", async () => {
      const { e12, e7, rename } = await entryMembers('year')
      expect(e12[0]).not.toHaveProperty('birthDate')
      expect(e12[0].birthYear).toBe(2008)
      expect(e7[0]).not.toHaveProperty('birthDate')
      expect(e7[0].birthYear).toBeNull()
      expect((rename as { fields: object }).fields).toEqual({ displayName: expect.objectContaining({ value: 'NOVÁK Jan st.' }) })
    })

    it("serves birthDate as pushed under 'full', absent where none was", async () => {
      const { e12, e7 } = await entryMembers('full')
      expect(e12[0].birthDate).toBe('2008-04-01')
      expect(e12[0]).not.toHaveProperty('birthYear')
      expect(e7[0]).not.toHaveProperty('birthDate')
      expect(e7[0]).not.toHaveProperty('birthYear')
    })

    it("serves neither key under 'none'", async () => {
      const { e12, e7 } = await entryMembers('none')
      for (const p of [...e12, ...e7]) {
        expect(p).not.toHaveProperty('birthDate')
        expect(p).not.toHaveProperty('birthYear')
      }
    })

    it('serves no standing with anomalies, in standing.updated and scope.replaced', async () => {
      const s = await stream(event.eventId)
      await pushed(put(event.key, 'phases/K1M_BR1', phaseBody()))
      await pushed(put(event.key, 'attempts/K1M_BR1/12', finished('e12', 92.5)))
      const standing = ((await s.until((m) => m.type === 'standing.updated')) as { standing: PublicStanding }).standing
      expect(standing).not.toHaveProperty('anomalies')
      // A standing that reaches the bus with anomalies (§2.7's on-site shape) is stripped too.
      const withAnomalies = { ...standing, anomalies: [{ kind: 'order-disagreement' }] }
      counting.bus.publish(event.eventId, { type: 'standing.updated', seq: 1000, standing: withAnomalies } as unknown as StampedMessage)
      counting.bus.publish(event.eventId, {
        type: 'scope.replaced',
        seq: 1001,
        scope: { kind: 'phase', phaseId: 'K1M_BR1' },
        attempts: [],
        standings: [withAnomalies],
      } as unknown as StampedMessage)
      const updated = (await s.until((m) => seqOf(m) === 1000)) as { standing: PublicStanding }
      expect(updated.standing).not.toHaveProperty('anomalies')
      const replaced = (await s.until((m) => seqOf(m) === 1001)) as { standings: PublicStanding[] }
      expect(replaced.standings[0]).not.toHaveProperty('anomalies')
    })
  })

  // Waits for its frames, not for a time: 200 pushes take what the machine takes, so the limit
  // only guards against a hang.
  it('subscribe before snapshot: snapshot plus the messages above its asOfSeq equal the final state', { timeout: 120_000 }, async () => {
    const s = await stream(event.eventId)
    await pushed(put(event.key, 'classes/K1M', classBody()))
    await pushed(put(event.key, 'phases/K1M_BR1', phaseBody()))
    const read = (): Promise<PublicAttemptsResponse> =>
      app.inject({ method: 'GET', url: `/public/events/${event.eventId}/phases/K1M_BR1/attempts` }).then((r) => r.json<PublicAttemptsResponse>())
    let snapshot: Promise<PublicAttemptsResponse> | undefined
    // The snapshot is read while the pushes run: started after the 100th, not awaited before the 101st.
    for (let bib = 1; bib <= 200; bib++) {
      await pushed(put(event.key, `attempts/K1M_BR1/${bib}`, finished(`e${bib}`, 90 + bib / 10)))
      if (bib === 100) snapshot = read()
    }
    const mid = await snapshot!
    expect(mid.attempts.length).toBeGreaterThan(0)
    expect(mid.attempts.length).toBeLessThan(200)
    const final = await read()
    await s.until((m) => seqOf(m) === final.asOfSeq, true)

    const state = new Map<string, Attempt>(mid.attempts.map((a) => [a.attemptId, a]))
    for (const m of s.received) {
      if (m.type !== 'attempt.updated' || m.seq <= mid.asOfSeq) continue
      state.set(m.attemptId, { ...state.get(m.attemptId), attemptId: m.attemptId, ...m.fields } as Attempt)
    }
    const byId = (list: Attempt[]): Attempt[] => [...list].sort((x, y) => x.attemptId.localeCompare(y.attemptId))
    expect(byId([...state.values()])).toEqual(byId(final.attempts))
    const seqs = s.received.map(seqOf).filter((seq): seq is number => seq !== undefined)
    for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBeGreaterThan(seqs[i - 1])
  })
})
