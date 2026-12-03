/**
 * The display-lifetime policy of the new path (CO L126, L307; #277): every
 * timing value of the client's own lives here, so tests assert against it and
 * a later choice is a change of one number.
 *
 * - Liveness of the public stream (CONTRACTS §8.4; CO L66): a heartbeat at
 *   least every 15 s; after two missed intervals the connection is stale, the
 *   display stays and is marked stale, and the handshake is repeated with the
 *   backoff below.
 * - The tick: every display-lifetime rule is re-evaluated at least once per
 *   `TICK_MS` on the injected Clock, so it takes effect no later than one
 *   period after its deadline (CO L121). The calendar and navigation of #293
 *   hold no rule that lapses on time alone; the header's data age is the DS
 *   `DataAge`, which ticks on the same Clock.
 */

export const HEARTBEAT_INTERVAL_MS = 15_000;
export const MISSED_HEARTBEATS = 2;
export const STALE_AFTER_MS = HEARTBEAT_INTERVAL_MS * MISSED_HEARTBEATS;

/** The wait before each repeated handshake; the last value repeats. */
export const RECONNECT_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000] as const;

/** The tick period of the display-lifetime rules. */
export const TICK_MS = 1_000;
