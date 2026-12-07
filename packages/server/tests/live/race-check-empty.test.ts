import { describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs tooling module without types
import { eventIsEmpty } from '../../../../scripts/event-empty.mjs'

// asOfSeq of /public/events/{eventId} is the service's global sequence: nonzero on a shared database
// even for an event provisioned a second ago (c123-live-mini#332). Emptiness is the event's own content.
describe('race-check: is the event empty', () => {
  it('accepts a fresh event although the global asOfSeq is nonzero', () => {
    expect(eventIsEmpty({ asOfSeq: 23891, classes: [], phases: [] })).toBe(true)
  })
  it('refuses an event with a pushed phase', () => {
    expect(eventIsEmpty({ asOfSeq: 23891, classes: [], phases: [{ phaseId: 'p1' }] })).toBe(false)
  })
  it('refuses an event with a class', () => {
    expect(eventIsEmpty({ asOfSeq: 0, classes: [{ classId: 'c1' }], phases: [] })).toBe(false)
  })
})
