import { useEffect, useRef } from 'react';
import { useClock } from '@czechcanoe/rvp-design-system';
import { CALENDAR_REFRESH_MS } from '../view/livePolicy';

/** Calls `read` every `CALENDAR_REFRESH_MS` on the Clock while mounted. */
export function useCalendarRefresh(read: () => void): void {
  const clock = useClock();
  const readRef = useRef(read);
  useEffect(() => {
    readRef.current = read;
  }, [read]);
  useEffect(() => {
    let handle = clock.setTimeout(function again() {
      readRef.current();
      handle = clock.setTimeout(again, CALENDAR_REFRESH_MS);
    }, CALENDAR_REFRESH_MS);
    return () => clock.clearTimeout(handle);
  }, [clock]);
}
