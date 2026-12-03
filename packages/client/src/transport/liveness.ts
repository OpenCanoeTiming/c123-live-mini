/**
 * Liveness of the public stream (CONTRACTS §8.4; CO L66): a heartbeat comes at
 * least every 15 s; after two intervals with no frame at all the connection is
 * stale. Every timer is on the injected Clock.
 */
import type { Clock, ClockHandle } from '@czechcanoe/rvp-design-system';

export const HEARTBEAT_INTERVAL_MS = 15_000;
export const MISSED_HEARTBEATS = 2;
export const STALE_AFTER_MS = HEARTBEAT_INTERVAL_MS * MISSED_HEARTBEATS;

/** The wait before each repeated handshake; the last value repeats. */
export const RECONNECT_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000] as const;

export function backoffDelay(failures: number): number {
  return RECONNECT_BACKOFF_MS[Math.min(failures, RECONNECT_BACKOFF_MS.length - 1)]!;
}

export interface Liveness {
  /** A frame arrived: the silence starts again. */
  frame(): void;
  stop(): void;
}

/** Calls `onSilence` once `STALE_AFTER_MS` pass with no `frame()`; the watch starts at once. */
export function watchLiveness(clock: Clock, onSilence: () => void): Liveness {
  let timer: ClockHandle | null = null;
  const stop = () => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
  };
  const frame = () => {
    stop();
    timer = clock.setTimeout(() => {
      timer = null;
      onSilence();
    }, STALE_AFTER_MS);
  };
  frame();
  return { frame, stop };
}
