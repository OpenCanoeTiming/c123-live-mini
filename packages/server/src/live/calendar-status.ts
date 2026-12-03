import type { PublicEventSummary } from '@opencanoetiming/c123-contract'

/** CONTRACTS §8.4: an event is `live` while its last push is younger than this. */
export const LIVE_WINDOW_MS = 5 * 60 * 1000

/** The calendar `status`, from ingest recency alone: never pushed, pushed within the window, or before it. */
export function calendarStatus(lastPushAt: string | null, now: number): PublicEventSummary['status'] {
  if (lastPushAt === null) return 'upcoming'
  return now - Date.parse(lastPushAt) < LIVE_WINDOW_MS ? 'live' : 'past'
}
