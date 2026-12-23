import { useEffect, useRef } from 'react';
import { useClock } from '@czechcanoe/rvp-design-system';
import type { ReadResult } from '../transport/api';
import { CALENDAR_REFRESH_MS, CALENDAR_REFUSED_SPREAD, CALENDAR_RETRY_AFTER_CAP_MS } from '../view/livePolicy';

/**
 * Calls `read` every `CALENDAR_REFRESH_MS` on the Clock while mounted. The next wait starts when
 * the read has answered; when the read was refused with `429` it is the longer of the period and
 * `Retry-After`, plus a random share of the period (`random`, in [0, 1)), so that phones refused
 * together do not come back together (CONTRACTS §8.4).
 */
export function useCalendarRefresh(read: () => void | Promise<ReadResult<unknown> | void>, random: () => number = Math.random): void {
  const clock = useClock();
  const readRef = useRef(read);
  const randomRef = useRef(random);
  useEffect(() => {
    readRef.current = read;
    randomRef.current = random;
  }, [read, random]);
  useEffect(() => {
    let handle: ReturnType<typeof clock.setTimeout> | null = null;
    let stopped = false;
    const wait = (ms: number) => {
      if (stopped) return;
      handle = clock.setTimeout(again, ms);
    };
    function again() {
      handle = null;
      let answer: void | Promise<ReadResult<unknown> | void>;
      try {
        answer = readRef.current();
      } catch {
        return wait(CALENDAR_REFRESH_MS);
      }
      Promise.resolve(answer).then(
        (result) => {
          if (result && result.kind === 'failed' && result.status === 429) {
            const asked = Math.min(CALENDAR_RETRY_AFTER_CAP_MS, (result.retryAfter ?? 0) * 1000);
            wait(Math.max(CALENDAR_REFRESH_MS, asked) + randomRef.current() * CALENDAR_REFRESH_MS * CALENDAR_REFUSED_SPREAD);
          } else wait(CALENDAR_REFRESH_MS);
        },
        () => wait(CALENDAR_REFRESH_MS),
      );
    }
    wait(CALENDAR_REFRESH_MS);
    return () => {
      stopped = true;
      if (handle !== null) clock.clearTimeout(handle);
    };
  }, [clock]);
}
