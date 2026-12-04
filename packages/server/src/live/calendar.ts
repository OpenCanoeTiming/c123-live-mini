import type { FastifyInstance } from 'fastify'
import type { PublicEventsQuery, PublicEventsResponse, PublicEventSummary } from '@opencanoetiming/c123-contract'
import { calendarStatus } from './calendar-status.js'
import { sendError, type FieldIssue } from './errors.js'
import type { LiveContext } from './plugin.js'

// The calendar (CONTRACTS §8.4): every organiser's events, `status` from ingest recency read
// through the injected Clock, `dateRange` from the Phases' dates, in the stated order, paged by an
// opaque cursor. No match is an empty list.

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200
const STATUSES: readonly string[] = ['live', 'upcoming', 'past', 'all']
const GROUP: Record<PublicEventSummary['status'], number> = { live: 0, upcoming: 1, past: 2 }

type Query = { Querystring: Record<string, string | undefined> }
type Row = PublicEventSummary & { lastPushAt: string | null }

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset }), 'utf8').toString('base64url')
}

function decodeCursor(cursor: string): number | undefined {
  try {
    const { offset } = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { offset?: unknown }
    return Number.isInteger(offset) && (offset as number) >= 0 ? (offset as number) : undefined
  } catch {
    return undefined
  }
}

/** Live first; upcoming by soonest start, those without a dateRange after; past by most recent end. */
function compare(a: Row, b: Row): number {
  if (a.status !== b.status) return GROUP[a.status] - GROUP[b.status]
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

function parseQuery(q: Query['Querystring']): { query: Required<Omit<PublicEventsQuery, 'cursor'>>; offset: number } | FieldIssue[] {
  const issues: FieldIssue[] = []
  const status = q.status ?? 'all'
  if (!STATUSES.includes(status)) issues.push({ field: 'status', issue: 'not-in-vocabulary' })
  let limit = DEFAULT_LIMIT
  if (q.limit !== undefined) {
    limit = /^\d+$/.test(q.limit) ? Number(q.limit) : 0
    if (limit < 1) issues.push({ field: 'limit', issue: 'not-a-positive-integer' })
  }
  const offset = q.cursor === undefined ? 0 : decodeCursor(q.cursor)
  if (offset === undefined) issues.push({ field: 'cursor', issue: 'unreadable' })
  if (issues.length > 0) return issues
  return { query: { status: status as NonNullable<PublicEventsQuery['status']>, limit: Math.min(limit, MAX_LIMIT) }, offset: offset as number }
}

export function registerCalendar(app: FastifyInstance, ctx: LiveContext): void {
  app.get<Query>('/public/events', async (request, reply) => {
    const parsed = parseQuery(request.query)
    if (Array.isArray(parsed)) return sendError(reply, 'validation-failed', 'the calendar query is not valid', parsed)
    const { query, offset } = parsed
    const now = ctx.clock.now()
    return ctx.store.transaction(async (tx): Promise<PublicEventsResponse> => {
      const rows: Row[] = []
      for (const record of await tx.listEvents()) {
        const status = calendarStatus(record.lastPushAt, now)
        if (query.status !== 'all' && query.status !== status) continue
        const dates = (await tx.listPhases(record.event.eventId)).map((p) => p.date).sort()
        rows.push({
          eventId: record.event.eventId,
          organiserName: record.organiserName,
          name: record.event.name,
          dateRange: dates.length === 0 ? null : { start: dates[0], end: dates[dates.length - 1] },
          status,
          lastPushAt: record.lastPushAt,
        })
      }
      rows.sort(compare)
      const page = rows.slice(offset, offset + query.limit)
      const next = offset + query.limit
      return {
        asOfSeq: await tx.currentSeq(),
        events: page.map(({ lastPushAt: _lastPushAt, ...summary }) => summary),
        nextCursor: next < rows.length ? encodeCursor(next) : null,
      }
    })
  })
}
