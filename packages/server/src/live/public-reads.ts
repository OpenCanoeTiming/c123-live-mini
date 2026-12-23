import type { FastifyInstance, FastifyReply } from 'fastify'
import type {
  Attempt,
  PublicAttemptsResponse,
  PublicEntriesResponse,
  PublicEventResponse,
  PublicOnCourseResponse,
  PublicStandingsResponse,
} from '@opencanoetiming/c123-contract'
import { isReceiving } from './calendar-status.js'
import { imageUrl } from './image.js'
import { sendError } from './errors.js'
import { emptyAttempt } from './merge.js'
import type { LiveContext } from './plugin.js'
import { publicEntry, publicStanding } from './serialise.js'
import type { LiveStoreReader } from './store.js'

// The public reads of the live tier (CONTRACTS §8.4): no key, no organiser in the path. Each read
// runs in one transaction, so its `asOfSeq` is the counter as of the data it serves.

type NotFound = 'event-not-found' | 'class-not-found' | 'phase-not-found'
type Params = { Params: Record<string, string> }

const MESSAGE: Record<NotFound, string> = {
  'event-not-found': 'no such event',
  'class-not-found': 'no such class in this event',
  'phase-not-found': 'no such phase in this event',
}

/**
 * A class is known once pushed, or once a Phase or an Entry names it: a forward reference (§8.3)
 * is read like a class with what is stored.
 */
async function classKnown(tx: LiveStoreReader, eventId: string, classId: string): Promise<boolean> {
  if (await tx.getClass(eventId, classId)) return true
  if ((await tx.listPhases(eventId, classId)).length > 0) return true
  return (await tx.listEntries(eventId, classId)).length > 0
}

/** The on-course set in its pushed order; an `attemptId` not yet pushed is served as its stub. */
function inCourseOrder(attemptIds: readonly string[], stored: readonly Attempt[]): Attempt[] {
  const byId = new Map(stored.map((a) => [a.attemptId, a]))
  return attemptIds.map((id) => {
    const attempt = byId.get(id)
    if (attempt) return attempt
    const cut = id.lastIndexOf(':')
    return emptyAttempt(id.slice(0, cut), id.slice(cut + 1)).attempt
  })
}

/**
 * Every read below takes its `asOfSeq` inside its own transaction (`tx.currentSeq()`), and the bus
 * publishes after the commit. The client relies on it: a stream message it received before it sent a
 * read has a `seq` at or below that read's `asOfSeq`, so it drops such messages for what it has not
 * read. A separate read connection must keep `currentSeq()` inside the read's own transaction.
 */
export function registerPublicReads(app: FastifyInstance, ctx: LiveContext): void {
  async function read<T extends object>(reply: FastifyReply, fn: (tx: LiveStoreReader) => Promise<T | NotFound>): Promise<T | FastifyReply> {
    const result = await ctx.reads.run(() => ctx.store.transaction(fn))
    return typeof result === 'string' ? sendError(reply, result, MESSAGE[result]) : result
  }

  app.get<Params>('/public/events/:eventId', (request, reply) =>
    read<PublicEventResponse>(reply, async (tx) => {
      const { eventId } = request.params
      const record = await tx.getEvent(eventId)
      const state = await tx.getEventState(eventId)
      if (!record || !state) return 'event-not-found'
      return {
        asOfSeq: await tx.currentSeq(),
        event: record.event,
        status: state.status,
        receiving: isReceiving(state.lastPushAt, ctx.clock.now()),
        imageUrl: imageUrl(eventId, await tx.getEventImageVersion(eventId)),
        classes: await tx.listClasses(eventId),
        phases: await tx.listPhases(eventId),
        courses: await tx.listCourses(eventId),
      }
    }),
  )

  app.get<Params>('/public/events/:eventId/classes/:classId/entries', (request, reply) =>
    read<PublicEntriesResponse>(reply, async (tx) => {
      const { eventId, classId } = request.params
      const record = await tx.getEvent(eventId)
      if (!record) return 'event-not-found'
      if (!(await classKnown(tx, eventId, classId))) return 'class-not-found'
      const entries = await tx.listEntries(eventId, classId)
      return {
        asOfSeq: await tx.currentSeq(),
        entries: entries.map((e) => publicEntry(e, record.birthDatePublication)),
      }
    }),
  )

  app.get<Params>('/public/events/:eventId/classes/:classId/standings', (request, reply) =>
    read<PublicStandingsResponse>(reply, async (tx) => {
      const { eventId, classId } = request.params
      if (!(await tx.getEvent(eventId))) return 'event-not-found'
      if (!(await classKnown(tx, eventId, classId))) return 'class-not-found'
      const standings = await tx.listStandings(eventId, classId)
      return { asOfSeq: await tx.currentSeq(), standings: standings.map(publicStanding) }
    }),
  )

  app.get<Params>('/public/events/:eventId/phases/:phaseId/attempts', (request, reply) =>
    read<PublicAttemptsResponse>(reply, async (tx) => {
      const { eventId, phaseId } = request.params
      if (!(await tx.getEvent(eventId))) return 'event-not-found'
      if (!(await tx.getPhase(eventId, phaseId))) return 'phase-not-found'
      return { asOfSeq: await tx.currentSeq(), attempts: await tx.listAttempts(eventId, phaseId) }
    }),
  )

  app.get<Params>('/public/events/:eventId/oncourse', (request, reply) =>
    read<PublicOnCourseResponse>(reply, async (tx) => {
      const { eventId } = request.params
      if (!(await tx.getEvent(eventId))) return 'event-not-found'
      const set = await tx.getOnCourse(eventId)
      const asOfSeq = await tx.currentSeq()
      if (!set) return { asOfSeq, attempts: [], featuredByUpstream: null, asOf: null }
      return {
        asOfSeq,
        attempts: inCourseOrder(set.attemptIds, await tx.listAttempts(eventId)),
        featuredByUpstream: set.featuredByUpstream,
        asOf: set.asOf,
      }
    }),
  )
}
