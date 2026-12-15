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

/** One open stream: how to end it, and the birth-date setting its next message is built with. */
interface OpenStream {
  end: () => void
  /** Unset until the stream's own event read has returned, unless a change has set it first. */
  setting: BirthDatePublication | undefined
}

/** Per live tier, per event, each open stream. */
const openStreams = new WeakMap<LiveContext, Map<string, Set<OpenStream>>>()

/** Ends every open stream of an event, as when it is deleted (CONTRACTS §8.1). */
export function endStreams(ctx: LiveContext, eventId: string): void {
  for (const stream of [...(openStreams.get(ctx)?.get(eventId) ?? [])]) stream.end()
}

/** Applies a changed birth-date publication to the open streams of an event, from their next message on (CONTRACTS §8.4). */
export function applyBirthDatePublication(ctx: LiveContext, eventId: string, setting: BirthDatePublication): void {
  for (const stream of openStreams.get(ctx)?.get(eventId) ?? []) stream.setting = setting
}

function trackStream(ctx: LiveContext, eventId: string, stream: OpenStream): () => void {
  let events = openStreams.get(ctx)
  if (!events) {
    events = new Map()
    openStreams.set(ctx, events)
  }
  let ends = events.get(eventId)
  if (!ends) {
    ends = new Set()
    events.set(eventId, ends)
  }
  ends.add(stream)
  return () => {
    ends.delete(stream)
    if (ends.size === 0) events.delete(eventId)
  }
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

export function registerStream(app: FastifyInstance, ctx: LiveContext): void {
  app.get<{ Params: { eventId: string } }>('/public/events/:eventId/stream', async (request, reply) => {
    const { eventId } = request.params
    // Registered before the reads, so a change of the setting during them is not missed: the read
    // value fills the setting only where no change has set it meanwhile.
    const open: OpenStream = { end: () => undefined, setting: undefined }
    const untrack = trackStream(ctx, eventId, open)
    const record = await ctx.store.getEvent(eventId)
    if (!record) {
      untrack()
      return sendError(reply, 'event-not-found', 'no such event')
    }
    open.setting ??= record.birthDatePublication
    let asOfSeq = await ctx.store.currentSeq()

    // The hijacked response bypasses the header hooks: take what they set (security headers) now.
    const inherited = reply.getHeaders() as OutgoingHttpHeaders
    reply.hijack()
    const raw = reply.raw
    // A client gone during the reads above never fires `close` again: nothing to subscribe.
    if (raw.destroyed) {
      untrack()
      return
    }
    open.end = () => raw.end()
    const write = (message: PublicStreamMessage): void => {
      raw.write(`data: ${JSON.stringify(message)}\n\n`)
    }
    let timer: TimerHandle
    const beat = (): void => {
      const heartbeat: PublicHeartbeat = { type: 'heartbeat', asOfSeq, serverTime: new Date(ctx.clock.now()).toISOString() }
      write(heartbeat)
      timer = ctx.clock.setTimeout(beat, HEARTBEAT_MS)
    }
    const unsubscribe = ctx.bus.subscribe(eventId, (message) => {
      asOfSeq = message.seq
      write(publicMessage(message, open.setting ?? record.birthDatePublication))
    })
    timer = ctx.clock.setTimeout(beat, HEARTBEAT_MS)
    raw.on('close', () => {
      untrack()
      unsubscribe()
      ctx.clock.clearTimeout(timer)
    })
    raw.writeHead(200, { ...inherited, 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
    raw.flushHeaders()
  })
}
