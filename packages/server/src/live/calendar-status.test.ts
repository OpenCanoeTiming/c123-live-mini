import { describe, expect, it } from 'vitest'
import { isReceiving, RECEIVING_WINDOW_MS } from './calendar-status.js'

// Tier 1, time-windowed reads (TEST-ARCHITECTURE §3.1): the calendar's `receiving` of CONTRACTS
// §8.4 from a fixed last-push instant and an injected "now", just under, exactly at and just over
// the 5-minute boundary.

const PUSH = Date.parse('2026-09-15T10:00:00.000Z')

describe('calendar receiving time window', () => {
  it('names the window five minutes', () => {
    expect(RECEIVING_WINDOW_MS).toBe(5 * 60 * 1000)
  })

  const vectors: { name: string; now: number; expect: boolean }[] = [
    { name: 'just under 5 min (4 min 59.999 s)', now: PUSH + 299_999, expect: true },
    { name: 'exactly 5 min', now: PUSH + 300_000, expect: false },
    { name: 'just over 5 min (5 min 0.001 s)', now: PUSH + 300_001, expect: false },
  ]
  for (const v of vectors) {
    it(`a push ${v.name} ago is receiving: ${v.expect}`, () => {
      expect(isReceiving(new Date(PUSH).toISOString(), v.now)).toBe(v.expect)
    })
  }

  it('an event never pushed is not receiving', () => {
    expect(isReceiving(null, PUSH)).toBe(false)
  })
})
