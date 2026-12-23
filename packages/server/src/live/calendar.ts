import type { FastifyInstance } from 'fastify'
import type { EventDetails, LivePhase, Observed, PublicEventsQuery, PublicEventsResponse, PublicEventSummary } from '@opencanoetiming/c123-contract'
import { isReceiving } from './calendar-status.js'
import { sendError, type FieldIssue } from './errors.js'
import { imageUrl } from './image.js'
import type { LiveContext } from './plugin.js'
import type { LiveEventListing, LiveStoreReader } from './store.js'

// The calendar (CONTRACTS §8.4): every organiser's events, `status` the stored state (§8.3),
// `receiving` from ingest recency read through the injected Clock, `dateRange` from the Phases'
// dates else the details', in the stated order, paged by an opaque cursor. No match is an empty list.

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200
const STATUSES: readonly string[] = ['upcoming', 'live', 'finished', 'official', 'all']
const GROUP: Record<PublicEventSummary['status'], number> = { live: 0, upcoming: 1, finished: 2, official: 2 }

type Query = { Querystring: Record<string, string | undefined> }
type Row = PublicEventSummary & { lastPushAt: string | null }

function encodeCursor(generation: number, offset: number): string {
  return Buffer.from(JSON.stringify({ g: generation, offset }), 'utf8').toString('base64url')
}

/** `generation` is absent in a cursor from before generations existed: it is answered from the newest. */
function decodeCursor(cursor: string): { generation?: number; offset: number } | undefined {
  try {
    const { g, offset } = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { g?: unknown; offset?: unknown }
    if (!Number.isInteger(offset) || (offset as number) < 0) return undefined
    if (g === undefined) return { offset: offset as number }
    return Number.isInteger(g) ? { generation: g as number, offset: offset as number } : undefined
  } catch {
    return undefined
  }
}

/** Live first; upcoming by soonest start, those without a dateRange after; finished and official together by most recent end. */
function compare(a: Row, b: Row): number {
  if (GROUP[a.status] !== GROUP[b.status]) return GROUP[a.status] - GROUP[b.status]
  const byDate =
    a.status === 'live'
      ? (b.lastPushAt ?? '').localeCompare(a.lastPushAt ?? '')
      : a.status === 'upcoming'
        ? nullsLast(a.dateRange?.start, b.dateRange?.start, (x, y) => x.localeCompare(y))
        : nullsLast(a.dateRange?.end, b.dateRange?.end, (x, y) => y.localeCompare(x))
  return byDate !== 0 ? byDate : a.eventId.localeCompare(b.eventId)
}

function nullsLast(a: string | undefined, b: string | undefined, cmp: (x: string, y: string) => number): number {
  if (a === undefined || b === undefined) return a === b ? 0 : a === undefined ? 1 : -1
  return cmp(a, b)
}

/** The Phases' span once there are any, else the details' dates, else null (§8.4). */
function dateRange(phases: LivePhase[], details: EventDetails | undefined): PublicEventSummary['dateRange'] {
  const dates = phases.map((p) => p.date).sort()
  if (dates.length > 0) return { start: dates[0], end: dates[dates.length - 1] }
  return details ? { start: details.startDate, end: details.endDate } : null
}

function knownValue<T>(observed: Observed<T>): T | undefined {
  return observed.state === 'known' ? observed.value : undefined
}

function parseQuery(q: Query['Querystring']): { query: Required<Omit<PublicEventsQuery, 'cursor'>>; cursor: ReturnType<typeof decodeCursor> } | FieldIssue[] {
  const issues: FieldIssue[] = []
  const status = q.status ?? 'all'
  if (!STATUSES.includes(status)) issues.push({ field: 'status', issue: 'not-in-vocabulary' })
  let limit = DEFAULT_LIMIT
  if (q.limit !== undefined) {
    limit = /^\d+$/.test(q.limit) ? Number(q.limit) : 0
    if (limit < 1) issues.push({ field: 'limit', issue: 'not-a-positive-integer' })
  }
  const cursor = q.cursor === undefined ? { offset: 0 } : decodeCursor(q.cursor)
  if (cursor === undefined) issues.push({ field: 'cursor', issue: 'unreadable' })
  if (issues.length > 0) return issues
  return { query: { status: status as NonNullable<PublicEventsQuery['status']>, limit: Math.min(limit, MAX_LIMIT) }, cursor }
}

export function registerCalendar(app: FastifyInstance, ctx: LiveContext): void {
  /** Today's whole read, sort included: the ordered ids of one moment. */
  async function buildOrder(tx: LiveStoreReader, status: string, now: number): Promise<string[]> {
    const rows: Row[] = []
    for (const record of await tx.listEvents()) {
      if (status !== 'all' && status !== record.status) continue
      rows.push(await summarise(tx, record, now))
    }
    return rows.sort(compare).map((row) => row.eventId)
  }

  async function summarise(tx: LiveStoreReader, record: LiveEventListing, now: number): Promise<Row> {
    const details = knownValue(record.event.details)
    return {
      eventId: record.event.eventId,
      organiserName: record.organiserName,
      name: record.event.name,
      subtitle: details?.subtitle ?? null,
      venue: details?.venue ?? null,
      dateRange: dateRange(await tx.listPhases(record.event.eventId), details),
      status: record.status,
      receiving: isReceiving(record.lastPushAt, now),
      imageUrl: imageUrl(record.event.eventId, record.imageVersion),
      lastPushAt: record.lastPushAt,
    }
  }

  /** An event of a page as it is now; undefined once it was deleted. */
  async function readFresh(tx: LiveStoreReader, eventId: string, now: number): Promise<PublicEventSummary | undefined> {
    const [record, state, imageVersion] = [await tx.getEvent(eventId), await tx.getEventState(eventId), await tx.getEventImageVersion(eventId)]
    if (!record || !state) return undefined
    const { lastPushAt: _lastPushAt, ...summary } = await summarise(tx, { ...record, ...state, imageVersion }, now)
    return summary
  }

  app.get<Query>('/public/events', async (request, reply) => {
    const parsed = parseQuery(request.query)
    if (Array.isArray(parsed)) return sendError(reply, 'validation-failed', 'the calendar query is not valid', parsed)
    const { query, cursor } = parsed
    return ctx.reads.run(() => ctx.store.transaction(async (tx): Promise<PublicEventsResponse> => {
      // The time of the read is that of its turn, not of its arrival in the queue.
      const now = ctx.clock.now()
      const generations = ctx.calendarGenerations
      // The cursor's generation; a first page, or a generation that is gone, uses the newest.
      let generation = cursor?.generation === undefined ? undefined : generations.get(query.status, cursor.generation, now)
      generation ??= generations.fresh(query.status, now) ?? generations.add(query.status, await buildOrder(tx, query.status, now), now)
      const offset = cursor?.offset ?? 0
      const events: PublicEventSummary[] = []
      for (const eventId of generation.eventIds.slice(offset, offset + query.limit)) {
        const event = await readFresh(tx, eventId, now)
        if (event) events.push(event)
      }
      const next = offset + query.limit
      return {
        asOfSeq: await tx.currentSeq(),
        events,
        nextCursor: next < generation.eventIds.length ? encodeCursor(generation.id, next) : null,
      }
    }))
  })
}
