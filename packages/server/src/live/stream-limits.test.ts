import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import type { PublicStreamMessage } from '@opencanoetiming/c123-contract'
import { createLiveBus } from './bus.js'
import type { Clock } from './clock.js'
import type { LiveContext } from './plugin.js'
import type { LiveStore } from './store.js'
import { DEFAULT_STREAM_LIMITS, openStreamCount, registerStream, reserveStream, serveStream, type StreamLimits, type StreamSocket } from './stream.js'

// The caps on open public streams and the drop of a slow reader (CONTRACTS §8.4, RULINGS R-39),
// on an injected clock and, for the reader, a fake socket.

function fakeClock() {
  let now = Date.parse('2026-09-15T10:00:00.000Z')
  let nextId = 1
  const timers = new Map<number, { at: number; callback: () => void }>()
  const clock: Clock & { advance(ms: number): void } = {
    now: () => now,
    setTimeout: (callback, ms) => {
      const id = nextId++
      timers.set(id, { at: now + ms, callback })
      return id as unknown as ReturnType<typeof setTimeout>
    },
    clearTimeout: (handle) => {
      timers.delete(handle as unknown as number)
    },
    advance(ms) {
      const until = now + ms
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        now = due[1].at
        due[1].callback()
      }
      now = until
    },
  }
  return clock
}

const LIMITS: StreamLimits = { total: 3, perAddress: 2, maxPendingBytes: 1000, maxBlockedMs: 30_000 }

function makeCtx(limits: StreamLimits, clock: Clock = fakeClock()): LiveContext {
  const store = {
    getEvent: async () => ({ birthDatePublication: 'year' }),
    currentSeq: async () => 0,
  } as unknown as LiveStore
  return { store, bus: createLiveBus(), clock, limits: { stream: limits } } as unknown as LiveContext
}

describe('open streams: the caps', () => {
  let app: FastifyInstance
  let ctx: LiveContext
  let base: string
  const open: http.ClientRequest[] = []

  async function start(limits: StreamLimits) {
    ctx = makeCtx(limits)
    app = Fastify({ logger: false, trustProxy: true })
    registerStream(app, ctx)
    await app.listen({ port: 0, host: '127.0.0.1' })
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  }
  const get = (address: string) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string; req: http.ClientRequest }>((resolve) => {
      const req = http.get(`${base}/public/events/e1/stream`, { headers: { 'x-forwarded-for': address } }, (res) => {
        open.push(req)
        if (res.statusCode !== 200) {
          let body = ''
          res.on('data', (c) => (body += c))
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body, req }))
        } else resolve({ status: 200, headers: res.headers, body: '', req })
      })
    })
  const settled = async (count: number) => {
    for (let i = 0; i < 200 && openStreamCount(ctx) !== count; i += 1) await new Promise((r) => setImmediate(r))
    expect(openStreamCount(ctx)).toBe(count)
  }

  afterEach(async () => {
    for (const req of open.splice(0)) req.destroy()
    await app.close()
  })

  it('refuses the third stream of one address with 429 and Retry-After, opens one from another, and frees a slot on close', async () => {
    await start({ ...LIMITS, total: 100 })
    const a1 = await get('10.0.0.1')
    await get('10.0.0.1')
    const refused = await get('10.0.0.1')
    expect(refused.status).toBe(429)
    expect(Number(refused.headers['retry-after'])).toBeGreaterThanOrEqual(1)
    expect(JSON.parse(refused.body).error.code).toBe('rate-limited')
    await settled(2)
    expect((await get('10.0.0.2')).status).toBe(200)
    await settled(3)
    a1.req.destroy()
    await settled(2)
    expect((await get('10.0.0.1')).status).toBe(200)
  })

  it('refuses a stream over the total cap whatever the address, and frees a slot on close', async () => {
    await start({ ...LIMITS, perAddress: 100 })
    const first = await get('10.0.0.1')
    await get('10.0.0.2')
    await get('10.0.0.3')
    const refused = await get('10.0.0.4')
    expect(refused.status).toBe(429)
    expect(Number(refused.headers['retry-after'])).toBeGreaterThanOrEqual(1)
    await settled(3)
    first.req.destroy()
    await settled(2)
    expect((await get('10.0.0.4')).status).toBe(200)
  })
})

describe('the default caps', () => {
  it('hold the streams of a 300-phone venue twice over, so a phone that reconnects before the service has seen its old stream close is not refused', () => {
    const ctx = makeCtx(DEFAULT_STREAM_LIMITS)
    for (let i = 0; i < 600; i += 1) expect(typeof reserveStream(ctx, 'e1', 'venue')).toBe('object')
    expect(openStreamCount(ctx)).toBe(600)
  })

  it('leave room as backlog for two of the largest recorded re-baselines (372 KiB each), so a healthy reader is never dropped for a big unit', () => {
    expect(DEFAULT_STREAM_LIMITS.maxPendingBytes).toBeGreaterThanOrEqual(2 * 372 * 1024)
  })
})

function fakeSocket(options: { writeResult: () => boolean } = { writeResult: () => true }) {
  const handlers = new Map<string, () => void>()
  const written: string[] = []
  let pending = 0
  const socket = {
    destroyed: false,
    get writableLength() {
      return pending
    },
    set writableLength(value: number) {
      pending = value
    },
    write(chunk: string) {
      written.push(chunk)
      pending += chunk.length
      return options.writeResult()
    },
    end() {},
    destroy() {
      socket.destroyed = true
    },
    on(event: string, listener: () => void) {
      handlers.set(event, listener)
    },
    writeHead() {},
    flushHeaders() {},
  }
  return { socket: socket as unknown as StreamSocket & { destroyed: boolean; writableLength: number }, written, emit: (e: string) => handlers.get(e)?.() }
}

const message = (seq: number): PublicStreamMessage => ({ seq, type: 'attempt.deleted', attemptId: `a${seq}` }) as PublicStreamMessage
const seqs = (written: string[]) => written.map((w) => JSON.parse(w.slice(6)) as { seq?: number; type: string }).filter((m) => m.type !== 'heartbeat').map((m) => m.seq)

describe('a slow reader', () => {
  function serve(socket: StreamSocket, limits: StreamLimits = LIMITS) {
    const clock = fakeClock()
    const ctx = makeCtx(limits, clock)
    const slot = reserveStream(ctx, 'e1', '10.0.0.1')
    if (typeof slot === 'string') throw new Error(slot)
    const logs: string[] = []
    serveStream(ctx, 'e1', slot, socket, { birthDatePublication: 'year' }, 0, {}, (l) => logs.push(l))
    return { ctx, clock, logs }
  }

  it('is dropped once it stays blocked past the time: destroyed, out of the registry, never written to again', () => {
    const { socket, written } = fakeSocket({ writeResult: () => false })
    const { ctx, clock, logs } = serve(socket)
    ctx.bus.publish('e1', message(1) as never)
    expect(openStreamCount(ctx)).toBe(1)
    clock.advance(29_999)
    expect(socket.destroyed).toBe(false)
    clock.advance(1)
    expect(socket.destroyed).toBe(true)
    expect(openStreamCount(ctx)).toBe(0)
    const writes = written.length
    ctx.bus.publish('e1', message(2) as never)
    expect(written.length).toBe(writes)
    expect(logs).toHaveLength(1)
  })

  it('is dropped once the unsent bytes pass the size, before the time', () => {
    const { socket, written } = fakeSocket({ writeResult: () => false })
    const { ctx, logs } = serve(socket, { ...LIMITS, maxPendingBytes: 100 })
    for (let seq = 1; seq <= 10 && !socket.destroyed; seq += 1) ctx.bus.publish('e1', message(seq) as never)
    expect(socket.destroyed).toBe(true)
    expect(openStreamCount(ctx)).toBe(0)
    const writes = written.length
    ctx.bus.publish('e1', message(99) as never)
    expect(written.length).toBe(writes)
    expect(logs).toHaveLength(1)
  })

  it('is not dropped for one frame bigger than the cap when nothing before it is unread: a frame is delivered whatever its size', () => {
    const { socket, written } = fakeSocket({ writeResult: () => false })
    const { ctx, logs } = serve(socket, { ...LIMITS, maxPendingBytes: 100 })
    ctx.bus.publish('e1', { seq: 1, type: 'attempt.deleted', attemptId: 'x'.repeat(10_000) } as never)
    expect(seqs(written)).toEqual([1])
    expect(socket.destroyed).toBe(false)
    expect(logs).toHaveLength(0)
  })

  it('is dropped at the next write when the frame before it, however big, is still unread', () => {
    const { socket, written } = fakeSocket({ writeResult: () => false })
    const { ctx } = serve(socket, { ...LIMITS, maxPendingBytes: 100 })
    ctx.bus.publish('e1', { seq: 1, type: 'attempt.deleted', attemptId: 'x'.repeat(10_000) } as never)
    ctx.bus.publish('e1', message(2) as never)
    expect(socket.destroyed).toBe(true)
    expect(seqs(written)).toEqual([1])
  })

  it('stays when it drains before the limits, and later messages arrive in seq order', () => {
    let result = false
    const { socket, written, emit } = fakeSocket({ writeResult: () => result })
    const { ctx, clock } = serve(socket)
    ctx.bus.publish('e1', message(1) as never)
    clock.advance(10_000)
    result = true
    socket.writableLength = 0
    emit('drain')
    clock.advance(60_000)
    ctx.bus.publish('e1', message(2) as never)
    ctx.bus.publish('e1', message(3) as never)
    expect(socket.destroyed).toBe(false)
    expect(openStreamCount(ctx)).toBe(1)
    expect(seqs(written)).toEqual([1, 2, 3])
  })

  it('is sent no heartbeat while blocked', () => {
    const { socket, written } = fakeSocket({ writeResult: () => false })
    const { ctx, clock } = serve(socket)
    ctx.bus.publish('e1', message(1) as never)
    const writes = written.length
    clock.advance(15_000)
    clock.advance(10_000)
    expect(socket.destroyed).toBe(false)
    expect(written.length).toBe(writes)
  })
})

describe('a stream whose reads fail', () => {
  it.each(['getEvent', 'currentSeq'] as const)('leaves no slot reserved when %s throws', async (failing) => {
    const ctx = makeCtx(LIMITS)
    ;(ctx.store as unknown as Record<string, () => Promise<unknown>>)[failing] = async () => {
      throw new Error('database down')
    }
    const app = Fastify({ logger: false })
    registerStream(app, ctx)
    const res = await app.inject({ method: 'GET', url: '/public/events/e1/stream' })
    expect(res.statusCode).toBe(500)
    expect(openStreamCount(ctx)).toBe(0)
    await app.close()
  })
})
