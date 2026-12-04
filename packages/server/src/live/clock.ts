/**
 * The server's Clock (TEST-ARCHITECTURE §3.1, §5). The calendar and the
 * stream read time and schedule timers only through an injected Clock.
 */
export type TimerHandle = ReturnType<typeof globalThis.setTimeout>

export interface Clock {
  /** Milliseconds since the Unix epoch. */
  now(): number
  setTimeout(callback: () => void, ms: number): TimerHandle
  clearTimeout(handle: TimerHandle): void
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle),
}
