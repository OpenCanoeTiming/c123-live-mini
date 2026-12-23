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

/**
 * Calls `onSilence` once `STALE_AFTER_MS` pass with no `frame()`; the watch starts at once.
 * A frame only moves the deadline: one timer runs to the deadline it had when it was armed and,
 * finding it moved, runs on to the new one, so a stream of frames costs a timer per interval and
 * not one for each frame.
 */
export function watchLiveness(clock: Clock, onSilence: () => void): Liveness {
  let timer: ClockHandle | null = null;
  let deadline = 0;
  let reported = false;
  const arm = (ms: number) => {
    timer = clock.setTimeout(() => {
      timer = null;
      const left = deadline - clock.now();
      if (left > 0) arm(left);
      else {
        reported = true;
        onSilence();
      }
    }, ms);
  };
  const frame = () => {
    deadline = clock.now() + STALE_AFTER_MS;
    reported = false;
    if (timer === null) arm(STALE_AFTER_MS);
  };
  const stop = () => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
  };
  /**
   * A tab hidden for minutes runs its timers late or not at all, so a silence could be noticed
   * long after its deadline. On return the deadline is looked at at once: the stream is stale
   * if it has passed.
   */
  function onVisible() {
    if (reported || document.visibilityState !== 'visible' || deadline - clock.now() > 0) return;
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
    reported = true;
    onSilence();
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
  frame();
  return { frame, stop };
}
