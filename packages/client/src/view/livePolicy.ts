/**
 * The display-lifetime policy of the new path (CO L126, L307): every
 * timing value of the client's own lives here, so tests assert against it and
 * a later choice is a change of one number.
 *
 * - Liveness of the public stream (CONTRACTS §8.4; CO L66): a heartbeat at
 *   least every 15 s; after two missed intervals the connection is stale, the
 *   display stays and is marked stale, and the handshake is repeated with the
 *   backoff below.
 * - The tick: every display-lifetime rule is re-evaluated at least once per
 *   `TICK_MS` on the injected Clock, so it takes effect no later than one
 *   period after its deadline (CO L121). The calendar and navigation
 *   hold no rule that lapses on time alone; the header's data age is the DS
 *   `DataAge`, which ticks on the same Clock.
 */

export const HEARTBEAT_INTERVAL_MS = 15_000;
export const MISSED_HEARTBEATS = 2;
export const STALE_AFTER_MS = HEARTBEAT_INTERVAL_MS * MISSED_HEARTBEATS;

/** The wait before each repeated handshake; the last value repeats. */
export const RECONNECT_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000] as const;

/**
 * The calendar `status` (CO L311) is re-read on the Clock with this
 * period, every page of `GET /public/events`, while the calendar or an event
 * page is mounted: the list's groups and the header's badge follow the server,
 * whose status windows are 5 min (so a change shows within a minute).
 */
export const CALENDAR_REFRESH_MS = 60_000;

/**
 * After a `429` the calendar's re-read waits the longer of its period and `Retry-After`,
 * the latter taken up to this long, plus a random share (up to this fraction of the period)
 * so that a crowd refused together does not come back together.
 */
export const CALENDAR_RETRY_AFTER_CAP_MS = 300_000;
export const CALENDAR_REFUSED_SPREAD = 0.5;

/**
 * The event read after a stream error (the probe) is given up after this long, and the
 * handshake is repeated with the backoff above as if it had failed.
 */
export const PROBE_TIMEOUT_MS = 10_000;

/**
 * Every read of the public API (the handshake's and the calendar's) is given up after this
 * long and counts as a failed read. Chosen for a spectator on a slow mobile connection
 * loading a big event, not for a LAN: longer than a heartbeat interval, shorter than the
 * wait a user accepts before reloading.
 */
export const READ_TIMEOUT_MS = 20_000;

/**
 * The data age is told of a newer frame at most this often (a burst's last frame at the end of the
 * step): frames come several times a second and the age shows whole seconds. What it reads is
 * always the last frame's time.
 */
export const FRAME_AGE_STEP_MS = 500;

/**
 * The page is told of what the stream delivered once per step: the frames that arrive within one
 * step are applied together, so a stream of several chunks a second costs the page one draw a step
 * and not one for each chunk. A tab that is not visible is told every `HIDDEN_STEP_MS`.
 */
export const FRAME_STEP_MS = 100;
export const HIDDEN_STEP_MS = 500;

/** The tick period of the display-lifetime rules. */
export const TICK_MS = 1_000;

/**
 * The running time (CO L64, L65): it ticks on the Clock from
 * the client's own receipt of the last `running` value and stops this long
 * after it, frozen at that value and shown as stale with its age from receipt.
 */
export const RUNNING_STALE_AFTER_MS = 3_000;

/**
 * A finisher on the on-course list (CO L317): shown for exactly as long as
 * the pushed set lists it. The client adds no linger of its own.
 */

/** The highlight of a favourite on course or newly finished: once per tag in this time (as today). */
export const FAVOURITE_COOLDOWN_MS = 30_000;
