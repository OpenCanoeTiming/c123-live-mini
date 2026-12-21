import { describe, expect, it } from 'vitest'
import type { Clock } from './clock.js'
import { createAddressLimiter } from './address-limiter.js'

// The per-address token bucket table (#376): refill on the injected clock, bounded, idle buckets swept.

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

describe('address limiter', () => {
  it('lets a burst pass, then answers the seconds to wait, and refills with the clock', () => {
    const clock = testClock()
    const limiter = createAddressLimiter({ clock, burst: 5, perSecond: 2, maxAddresses: 100 })
    for (let i = 0; i < 5; i += 1) expect(limiter.take('a')).toBe(0)
    expect(limiter.take('a')).toBe(1)
    expect(limiter.take('b')).toBe(0)
    clock.advance(499)
    expect(limiter.take('a')).toBe(1)
    clock.advance(1)
    expect(limiter.take('a')).toBe(0)
  })

  it('never holds more addresses than its size; the least recently used are dropped first', () => {
    const clock = testClock()
    const limiter = createAddressLimiter({ clock, burst: 1, perSecond: 1, maxAddresses: 3 })
    for (const a of ['a', 'b', 'c']) limiter.take(a)
    limiter.take('a') // a is the most recent now (and empty)
    limiter.take('d') // evicts b
    expect(limiter.size()).toBe(3)
    for (let i = 0; i < 50; i += 1) limiter.take(`x${i}`)
    expect(limiter.size()).toBe(3)
    // an evicted address starts with a full bucket again
    expect(limiter.take('a')).toBe(0)
  })

  it('sweeps buckets that have been idle long enough to be full again', () => {
    const clock = testClock()
    const limiter = createAddressLimiter({ clock, burst: 10, perSecond: 1, maxAddresses: 100 })
    for (let i = 0; i < 20; i += 1) limiter.take(`a${i}`)
    expect(limiter.size()).toBe(20)
    clock.advance(10_000)
    limiter.take('fresh')
    expect(limiter.size()).toBe(1)
  })

  it('wait() looks without spending; spend() takes a token', () => {
    const clock = testClock()
    const limiter = createAddressLimiter({ clock, burst: 2, perSecond: 1, maxAddresses: 10 })
    expect(limiter.wait('a')).toBe(0)
    expect(limiter.wait('a')).toBe(0)
    limiter.spend('a')
    limiter.spend('a')
    expect(limiter.wait('a')).toBe(1)
    expect(limiter.wait('a')).toBe(1)
    limiter.spend('a') // never below empty
    clock.advance(1000)
    expect(limiter.wait('a')).toBe(0)
  })

  it('remembers a few keys per address', () => {
    const clock = testClock()
    const limiter = createAddressLimiter({ clock, burst: 1, perSecond: 1, maxAddresses: 10 })
    limiter.remember('a', 'k1')
    expect(limiter.knows('a', 'k1')).toBe(true)
    expect(limiter.knows('a', 'k2')).toBe(false)
    expect(limiter.knows('b', 'k1')).toBe(false)
  })
})
