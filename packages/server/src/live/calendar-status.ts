/** CONTRACTS §8.4: an event is `receiving` while its last accepted results push is younger than this. */
export const RECEIVING_WINDOW_MS = 5 * 60 * 1000

/** The calendar's `receiving`, from ingest recency alone; never the event's state (§8.3). */
export function isReceiving(lastPushAt: string | null, now: number): boolean {
  return lastPushAt !== null && now - Date.parse(lastPushAt) < RECEIVING_WINDOW_MS
}
