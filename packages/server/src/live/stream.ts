import type { OutgoingHttpHeaders } from 'node:http'
import type { FastifyInstance } from 'fastify'
import type { Entry, PublicHeartbeat, PublicStreamMessage } from '@opencanoetiming/c123-contract'
import type { StampedMessage } from './bus.js'
import type { TimerHandle } from './clock.js'
import { sendError } from './errors.js'
import type { LiveContext } from './plugin.js'
import type { BirthDatePublication } from './provision.js'
import { publicEntry, publicStanding } from './serialise.js'

// The public stream of the live tier (CONTRACTS §8.4, §1.6): Server-Sent Events, each frame a
// default `message` event whose `data` is one JSON object. The bus delivers a unit's messages after
// its commit, in `seq` order; subscribing before the response opens is what makes a snapshot read
// afterwards safe. There is no replay: a reconnecting client hydrates again.

export const HEARTBEAT_MS = 15_000

/** Open streams in total, and per client address (a venue shares one address); RULINGS R-39. */
export const STREAM_CAP_TOTAL = 5000
// Twice a 300-phone venue: a phone that reconnects opens its new stream before the service has seen the old one close.
export const STREAM_CAP_PER_ADDRESS = 600
/**
 * A stream whose unread bytes, counted before a write, pass this, or that stays blocked longer than the time, is dropped. The
 * backlog is what was already unread before the frame now written, never that frame: a reader is slow when the frames before
 * have not drained, not because one frame is big (a re-baseline of a Phase of 117 boats and 23 gates is a frame of 325 KiB, 372 KiB
 * with its unit), so a frame is delivered whatever its size. The cap must carry two such units; a MiB does. What one stream can
 * hold is this and the one frame being written, about 1.4 MiB; see docs/RUNBOOK.md for what that makes of one address.
 */
export const STREAM_MAX_PENDING_BYTES = 1024 * 1024
export const STREAM_MAX_BLOCKED_MS = 30_000
/** Seconds a refused client waits before it repeats the handshake. */
export const STREAM_RETRY_AFTER_S = 10

export interface StreamLimits {
  total: number
  perAddress: number
  maxPendingBytes: number
  maxBlockedMs: number
}

export const DEFAULT_STREAM_LIMITS: StreamLimits = {
  total: STREAM_CAP_TOTAL,
  perAddress: STREAM_CAP_PER_ADDRESS,
  maxPendingBytes: STREAM_MAX_PENDING_BYTES,
  maxBlockedMs: STREAM_MAX_BLOCKED_MS,
}

/** The part of the response a stream uses; the tests give it a fake. */
export interface StreamSocket {
  destroyed: boolean
  /** Bytes written and not yet taken by the network. */
  writableLength: number
  write(chunk: string): boolean
  end(): void
  destroy(): void
  on(event: 'close' | 'drain', listener: () => void): unknown
  writeHead(status: number, headers: OutgoingHttpHeaders): unknown
  flushHeaders(): void
}

/** One open stream: how to end it, and the birth-date setting its next message is built with. */
interface OpenStream {
  address: string
  end: () => void
  /** Unset until the stream's own event read has returned, unless a change has set it first. */
  setting: BirthDatePublication | undefined
}

/** Per live tier: each open stream by event, and the counts the caps read. The one place that counts them. */
interface Registry {
  byEvent: Map<string, Set<OpenStream>>
  total: number
  byAddress: Map<string, number>
}
const openStreams = new WeakMap<LiveContext, Registry>()

function registryOf(ctx: LiveContext): Registry {
  let registry = openStreams.get(ctx)
  if (!registry) {
    registry = { byEvent: new Map(), total: 0, byAddress: new Map() }
    openStreams.set(ctx, registry)
  }
  return registry
}

/** Open streams of the live tier, in total. */
export function openStreamCount(ctx: LiveContext): number {
  return openStreams.get(ctx)?.total ?? 0
}

/** Ends every open stream of an event, as when it is deleted (CONTRACTS §8.1). */
export function endStreams(ctx: LiveContext, eventId: string): void {
  for (const stream of [...(openStreams.get(ctx)?.byEvent.get(eventId) ?? [])]) stream.end()
}

/** Applies a changed birth-date publication to the open streams of an event, from their next message on (CONTRACTS §8.4). */
export function applyBirthDatePublication(ctx: LiveContext, eventId: string, setting: BirthDatePublication): void {
  for (const stream of openStreams.get(ctx)?.byEvent.get(eventId) ?? []) stream.setting = setting
}

/** Reserves a slot for a stream, or says why not (the cap in total, or per address). */
export function reserveStream(ctx: LiveContext, eventId: string, address: string): { open: OpenStream; untrack: () => void } | 'total' | 'address' {
  const limits = ctx.limits?.stream ?? DEFAULT_STREAM_LIMITS
  const registry = registryOf(ctx)
  if (registry.total >= limits.total) return 'total'
  if ((registry.byAddress.get(address) ?? 0) >= limits.perAddress) return 'address'
  const open: OpenStream = { address, end: () => undefined, setting: undefined }
  let ends = registry.byEvent.get(eventId)
  if (!ends) {
    ends = new Set()
    registry.byEvent.set(eventId, ends)
  }
  ends.add(open)
  registry.total += 1
  registry.byAddress.set(address, (registry.byAddress.get(address) ?? 0) + 1)
  let released = false
  const untrack = (): void => {
    if (released) return
    released = true
    ends.delete(open)
    if (ends.size === 0) registry.byEvent.delete(eventId)
    registry.total -= 1
    const left = (registry.byAddress.get(address) ?? 1) - 1
    if (left <= 0) registry.byAddress.delete(address)
    else registry.byAddress.set(address, left)
  }
  return { open, untrack }
}

/** A bus message in its public shape: birth data per the event's setting, no `anomalies`. */
function publicMessage(message: StampedMessage, setting: BirthDatePublication): PublicStreamMessage {
  switch (message.type) {
    case 'entry.updated': {
      const members = message.fields.members as Entry['members'] | undefined
      if (members === undefined) return message
      return { ...message, fields: { ...message.fields, members: publicEntry({ members } as Entry, setting).members } }
    }
    case 'standing.updated':
      return { ...message, standing: publicStanding(message.standing) }
    case 'scope.replaced':
      return { ...message, standings: message.standings.map(publicStanding) }
    default:
      return message
  }
}

/**
 * Serves one open stream on a response: writes each bus message and a heartbeat, and drops a reader
 * that does not take them (a blocked write that outlasts the time, or too many unsent bytes).
 */
export function serveStream(
  ctx: LiveContext,
  eventId: string,
  slot: { open: OpenStream; untrack: () => void },
  raw: StreamSocket,
  record: { birthDatePublication: BirthDatePublication },
  asOfSeqAtStart: number,
  inherited: OutgoingHttpHeaders,
  log: (line: string) => void,
): void {
  const { open, untrack } = slot
  const limits = ctx.limits?.stream ?? DEFAULT_STREAM_LIMITS
  let asOfSeq = asOfSeqAtStart
  let blocked = false
  let blockTimer: TimerHandle | undefined
  let timer: TimerHandle | undefined
  let unsubscribe: (() => void) | undefined
  let finished = false

  const finish = (): void => {
    if (finished) return
    finished = true
    untrack()
    unsubscribe?.()
    if (timer !== undefined) ctx.clock.clearTimeout(timer)
    if (blockTimer !== undefined) ctx.clock.clearTimeout(blockTimer)
  }
  const drop = (reason: string): void => {
    if (finished) return
    log(`public stream dropped: ${reason} (event ${eventId}, address ${open.address})`)
    finish()
    raw.destroy()
  }

  open.end = () => raw.end()
  const write = (message: PublicStreamMessage): void => {
    if (finished) return
    // The backlog before this write, not after it: the chunk just handed to the socket counts as unread until it is written.
    if (raw.writableLength > limits.maxPendingBytes) return drop('unsent bytes over the limit')
    const ok = raw.write(`data: ${JSON.stringify(message)}\n\n`)
    if (!ok && !blocked) {
      blocked = true
      blockTimer = ctx.clock.setTimeout(() => drop('blocked for too long'), limits.maxBlockedMs)
    }
  }
  raw.on('drain', () => {
    blocked = false
    if (blockTimer !== undefined) ctx.clock.clearTimeout(blockTimer)
    blockTimer = undefined
  })
  const beat = (): void => {
    // A blocked reader gets no heartbeat queued behind what it has not taken.
    if (!blocked) write({ type: 'heartbeat', asOfSeq, serverTime: new Date(ctx.clock.now()).toISOString() } satisfies PublicHeartbeat)
    if (!finished) timer = ctx.clock.setTimeout(beat, HEARTBEAT_MS)
  }
  unsubscribe = ctx.bus.subscribe(eventId, (message) => {
    asOfSeq = message.seq
    write(publicMessage(message, open.setting ?? record.birthDatePublication))
  })
  timer = ctx.clock.setTimeout(beat, HEARTBEAT_MS)
  raw.on('close', finish)
  raw.writeHead(200, { ...inherited, 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
  raw.flushHeaders()
}

export function registerStream(app: FastifyInstance, ctx: LiveContext): void {
  app.get<{ Params: { eventId: string } }>('/public/events/:eventId/stream', async (request, reply) => {
    const { eventId } = request.params
    // Reserved before the reads, so a change of the setting during them is not missed (the read
    // value fills the setting only where no change has set it meanwhile) and a burst of requests
    // cannot pass the caps together.
    const slot = reserveStream(ctx, eventId, request.ip)
    if (typeof slot === 'string') {
      request.log.warn(`public stream refused: ${slot === 'total' ? 'too many open streams' : 'too many open streams from this address'} (address ${request.ip})`)
      reply.header('Retry-After', String(STREAM_RETRY_AFTER_S))
      return sendError(reply, 'rate-limited', 'too many open streams')
    }
    const { open, untrack } = slot
    let record: Awaited<ReturnType<typeof ctx.store.getEvent>>
    let asOfSeq: number
    try {
      record = await ctx.store.getEvent(eventId)
      if (!record) {
        untrack()
        return sendError(reply, 'event-not-found', 'no such event')
      }
      open.setting ??= record.birthDatePublication
      asOfSeq = await ctx.store.currentSeq()
    } catch (error) {
      untrack()
      throw error
    }

    // The hijacked response bypasses the header hooks: take what they set (security headers) now.
    const inherited = reply.getHeaders() as OutgoingHttpHeaders
    reply.hijack()
    const raw = reply.raw
    // A client gone during the reads above never fires `close` again: nothing to subscribe.
    if (raw.destroyed) {
      untrack()
      return
    }
    serveStream(ctx, eventId, slot, raw, record, asOfSeq, inherited, (line) => request.log.warn(line))
  })
}
