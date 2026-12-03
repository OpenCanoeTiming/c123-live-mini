import { createBrowserClock } from '@czechcanoe/rvp-design-system';

/**
 * The one production Clock of the app (c123 TEST-ARCHITECTURE §5).
 *
 * `main.tsx` provides it to the whole tree through `ClockProvider`, so DS
 * time-aware components (DataAge, RunningTime) and the app's own hooks read
 * the same time. Hooks and components never import this instance: they call
 * `useClock()`, which resolves the nearest provider, so tests can pass
 * `createTestClock()` instead. The same clock stamps `receivedAt` on data.
 */
export const appClock = createBrowserClock();
