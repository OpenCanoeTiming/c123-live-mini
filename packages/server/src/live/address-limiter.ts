import type { Clock } from './clock.js'

// A token bucket per client address (CONTRACTS §8.4, RULINGS R-39), on the injected clock. The
// table is bounded: past `maxAddresses` the least recently used address is dropped, and buckets
// idle for as long as a refill from empty takes are swept, so a flood of addresses cannot grow it.

export interface RateLimit {
  /** Requests an address may send at once. */
  burst: number
  /** Requests an address regains per second. */
  perSecond: number
}

/** Addresses a table holds; the least recently used are dropped beyond it. */
export const MAX_ADDRESSES = 50_000

/** Keys remembered per address as "valid from here" (see `remember`). */
const KEYS_PER_ADDRESS = 8

interface Bucket {
  tokens: number
  at: number
  keys?: Set<string>
}

export interface AddressLimiter {
  /** Takes a token: 0 when the request may pass, else the seconds to wait (at least 1). */
  take(address: string): number
  /** The seconds to wait, as `take` would answer, without taking a token. */
  wait(address: string): number
  /** Takes a token unconditionally (never below empty). */
  spend(address: string): void
  /** Notes that `key` was valid from this address. */
  remember(address: string, key: string): void
  knows(address: string, key: string): boolean
  size(): number
}

export function createAddressLimiter(options: { clock: Clock; maxAddresses: number } & RateLimit): AddressLimiter {
  const { clock, burst, perSecond, maxAddresses } = options
  // Insertion order is recency order: a touched address is deleted and set again.
  const buckets = new Map<string, Bucket>()
  const fullAfterMs = Math.max(1000, (burst / perSecond) * 1000)
  let sweptAt = clock.now()

  function sweep(now: number) {
    if (now - sweptAt < fullAfterMs) return
    sweptAt = now
    for (const [address, bucket] of buckets) {
      if (now - bucket.at < fullAfterMs) break
      buckets.delete(address)
    }
  }

  function refill(bucket: Bucket, now: number) {
    bucket.tokens = Math.min(burst, bucket.tokens + ((now - bucket.at) / 1000) * perSecond)
    bucket.at = now
  }

  function touch(address: string, now: number): Bucket {
    sweep(now)
    const bucket = buckets.get(address) ?? { tokens: burst, at: now }
    refill(bucket, now)
    buckets.delete(address)
    buckets.set(address, bucket)
    while (buckets.size > maxAddresses) buckets.delete(buckets.keys().next().value as string)
    return bucket
  }

  const waitOf = (bucket: Bucket) => (bucket.tokens >= 1 ? 0 : Math.max(1, Math.ceil((1 - bucket.tokens) / perSecond)))

  return {
    take(address) {
      const bucket = touch(address, clock.now())
      const wait = waitOf(bucket)
      if (wait === 0) bucket.tokens -= 1
      return wait
    },
    wait(address) {
      if (!buckets.has(address)) return 0
      return waitOf(touch(address, clock.now()))
    },
    spend(address) {
      const bucket = touch(address, clock.now())
      bucket.tokens = Math.max(0, bucket.tokens - 1)
    },
    remember(address, key) {
      const bucket = touch(address, clock.now())
      const keys = (bucket.keys ??= new Set())
      if (keys.size >= KEYS_PER_ADDRESS && !keys.has(key)) keys.delete(keys.values().next().value as string)
      keys.add(key)
    },
    knows: (address, key) => buckets.get(address)?.keys?.has(key) ?? false,
    size: () => buckets.size,
  }
}
