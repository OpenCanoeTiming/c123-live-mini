/**
 * Liveness of the public stream (CONTRACTS §8.4; CO L66): a heartbeat comes at
 * least every 15 s; after two intervals with no frame at all the connection is
 * stale. Every timer is on the injected Clock.
 */
import type { Clock, ClockHandle } from '@czechcanoe/rvp-design-system';
import { RECONNECT_BACKOFF_MS, STALE_AFTER_MS } from '../view/livePolicy';

/** The constants are the client's policy (view/livePolicy.ts). */
export { HEARTBEAT_INTERVAL_MS, MISSED_HEARTBEATS, RECONNECT_BACKOFF_MS, STALE_AFTER_MS } from '../view/livePolicy';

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
