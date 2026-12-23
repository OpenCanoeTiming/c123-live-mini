import { describe, expect, it } from 'vitest'
import type { Clock } from './clock.js'
import { createAddressLimiter } from './address-limiter.js'
import { PUBLIC_READ_LIMIT } from './public-limit.js'
import { STREAM_RETRY_AFTER_S } from './stream.js'

// The default limit on public reads per client address (CONTRACTS §8.4, RULINGS R-39). A venue's phones share one
// address, and after a restart of the service every one of them repeats a handshake of 55 reads.

const HANDSHAKE_READS = 55
const VENUE_PHONES = 300

function testClock(): Clock & { advance(ms: number): void } {
  let now = Date.parse('2026-09-15T10:00:00.000Z')
  return {
    now: () => now,
    advance: (ms) => {
      now += ms
    },
    setTimeout: () => {
      throw new Error('no timers')
    },
    clearTimeout: () => undefined,
  }
}

const limiter = (clock: Clock) => createAddressLimiter({ clock, ...PUBLIC_READ_LIMIT, maxAddresses: 100 })

describe('the default public read limit', () => {
  it('lets every phone of a 300-phone venue repeat its handshake at once, with room for the retries and the calendar re-reads', () => {
    const l = limiter(testClock())
    for (let i = 0; i < VENUE_PHONES * HANDSHAKE_READS; i += 1) expect(l.take('venue')).toBe(0)
    for (let i = 0; i < 3_000; i += 1) expect(l.take('venue')).toBe(0)
  })

  it('refuses past the burst with a Retry-After of one second, and refills 300 reads each second', () => {
    const clock = testClock()
    const l = limiter(clock)
    for (let i = 0; i < PUBLIC_READ_LIMIT.burst; i += 1) l.take('venue')
    expect(l.take('venue')).toBe(1)
    clock.advance(1000)
    for (let i = 0; i < 300; i += 1) expect(l.take('venue')).toBe(0)
    expect(l.take('venue')).toBe(1)
  })

  it('never asks a client to wait longer than the caps the client applies to a Retry-After (60 s on the handshake, 5 min on the calendar)', () => {
    const l = limiter(testClock())
    for (let i = 0; i < PUBLIC_READ_LIMIT.burst; i += 1) l.take('venue')
    expect(l.take('venue') * 1000).toBeLessThan(60_000)
    expect(STREAM_RETRY_AFTER_S * 1000).toBeLessThan(60_000)
  })
})
