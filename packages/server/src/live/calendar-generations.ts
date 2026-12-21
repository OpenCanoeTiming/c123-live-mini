// The calendar's snapshots of the order (CONTRACTS §8.4: the cursor is opaque). A generation is the
// ordered list of event ids of one moment for one `status` filter; a cursor names a generation and a
// position in it, so paging does not see the order move between two pages.

/** A first page reuses the newest generation younger than this; an older one builds a new generation. */
export const CALENDAR_BUILD_EVERY_MS = 5_000
/** A generation is kept this long after it was built. */
export const CALENDAR_KEEP_MS = 2 * 60_000
/** The most generations kept per filter: one per build interval over the kept time, plus the newest. */
export const CALENDAR_MAX_GENERATIONS = Math.floor(CALENDAR_KEEP_MS / CALENDAR_BUILD_EVERY_MS) + 1

export interface CalendarGeneration {
  id: number
  builtAt: number
  eventIds: readonly string[]
}

export interface CalendarGenerations {
  /** The newest generation of the filter still young enough for a first page, if any. */
  fresh(filter: string, now: number): CalendarGeneration | undefined
  get(filter: string, id: number, now: number): CalendarGeneration | undefined
  add(filter: string, eventIds: readonly string[], now: number): CalendarGeneration
  /** Every generation held, over all filters. */
  size(): number
}

export function createCalendarGenerations(): CalendarGenerations {
  const byFilter = new Map<string, CalendarGeneration[]>() // oldest first
  let lastId = 0

  function live(filter: string, now: number): CalendarGeneration[] {
    const kept = (byFilter.get(filter) ?? []).filter((g) => now - g.builtAt <= CALENDAR_KEEP_MS)
    byFilter.set(filter, kept)
    return kept
  }

  return {
    fresh(filter, now) {
      const newest = live(filter, now).at(-1)
      return newest !== undefined && now - newest.builtAt < CALENDAR_BUILD_EVERY_MS ? newest : undefined
    },
    get: (filter, id, now) => live(filter, now).find((g) => g.id === id),
    add(filter, eventIds, now) {
      const generation = { id: ++lastId, builtAt: now, eventIds }
      const kept = live(filter, now)
      kept.push(generation)
      if (kept.length > CALENDAR_MAX_GENERATIONS) kept.splice(0, kept.length - CALENDAR_MAX_GENERATIONS)
      return generation
    },
    size: () => [...byFilter.values()].reduce((n, list) => n + list.length, 0),
  }
}
