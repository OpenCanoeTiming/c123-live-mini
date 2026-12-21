import type { FastifyReply, FastifyRequest, onRequestAsyncHookHandler } from 'fastify'
import { createHash } from 'node:crypto'
import type { Clock } from './clock.js'
import { createAddressLimiter, MAX_ADDRESSES, type AddressLimiter, type RateLimit } from './address-limiter.js'
import { sendError } from './errors.js'
import type { LiveContext } from './plugin.js'
import { resolveKey } from './provision.js'

// `X-API-Key` is the scope (CONTRACTS §8.1): every ingest request resolves its key to one event,
// and no path or body names the event. Writes only; public reads never use this hook.

export type { RateLimit }

/**
 * The per-key limit (CONTRACTS §8.1 `429`): generous enough for the cold-start burst of a whole
 * event (every Class, Course, Phase, Entry and Attempt pushed back to back), then a steady rate
 * well above what one event's live pushes need.
 */
export const INGEST_RATE_LIMIT: RateLimit = { burst: 10_000, perSecond: 100 }

/**
 * Unknown and revoked keys, per client address, ahead of the key lookup (RULINGS R-39): a small
 * burst, then one a second. Only a failed lookup spends a token.
 */
export const BAD_KEY_LIMIT: RateLimit = { burst: 20, perSecond: 1 }

interface Bucket {
  tokens: number
  at: number
}

/** A token bucket per key; returns the seconds to wait, or 0 when the request may pass. */
function createLimiter(clock: Clock, limit: RateLimit): (key: string) => number {
  const buckets = new Map<string, Bucket>()
  return (key) => {
    const now = clock.now()
    const bucket = buckets.get(key) ?? { tokens: limit.burst, at: now }
    bucket.tokens = Math.min(limit.burst, bucket.tokens + ((now - bucket.at) / 1000) * limit.perSecond)
    bucket.at = now
    buckets.set(key, bucket)
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1
      return 0
    }
    return Math.max(1, Math.ceil((1 - bucket.tokens) / limit.perSecond))
  }
}

/** One limiter per live tier, shared by every registrar that uses the default limit. */
const sharedLimiters = new WeakMap<LiveContext, (key: string) => number>()
const sharedBadKeys = new WeakMap<LiveContext, AddressLimiter>()
const eventIds = new WeakMap<FastifyRequest, string>()

/**
 * The `onRequest` hook of an ingest scope: `401 unauthorized` for a missing or unknown key,
 * `403 forbidden` for a revoked one, `429 rate-limited` with `Retry-After` past the limit.
 * Runs before the body is read.
 */
export function ingestAuth(ctx: LiveContext, limit: RateLimit = INGEST_RATE_LIMIT): onRequestAsyncHookHandler {
  let badKeys = sharedBadKeys.get(ctx)
  if (!badKeys) {
    badKeys = createAddressLimiter({ clock: ctx.clock, ...(ctx.limits?.badKey ?? BAD_KEY_LIMIT), maxAddresses: ctx.limits?.maxAddresses ?? MAX_ADDRESSES })
    sharedBadKeys.set(ctx, badKeys)
  }
  const bad = badKeys
  let limiter = limit === INGEST_RATE_LIMIT ? sharedLimiters.get(ctx) : undefined
  if (!limiter) {
    limiter = createLimiter(ctx.clock, limit)
    if (limit === INGEST_RATE_LIMIT) sharedLimiters.set(ctx, limiter)
  }
  const take = limiter
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const header = request.headers['x-api-key']
    const key = typeof header === 'string' ? header : undefined
    if (!key) return sendError(reply, 'unauthorized', 'missing X-API-Key')
    // A key this address has not used successfully is not looked up while the address has spent
    // its allowance of bad keys; a key it has, is (the lookup stays the authority on revocation).
    const fingerprint = createHash('sha256').update(key).digest('hex')
    const badWait = bad.wait(request.ip)
    if (badWait > 0 && !bad.knows(request.ip, fingerprint)) {
      reply.header('Retry-After', String(badWait))
      return sendError(reply, 'rate-limited', 'too many unrecognised keys from this address')
    }
    const resolution = await resolveKey(ctx.db, key)
    if (resolution.status !== 'ok') bad.spend(request.ip)
    if (resolution.status === 'unknown') return sendError(reply, 'unauthorized', 'unrecognised X-API-Key')
    if (resolution.status === 'revoked') return sendError(reply, 'forbidden', 'X-API-Key revoked')
    bad.remember(request.ip, fingerprint)
    const wait = take(key)
    if (wait > 0) {
      reply.header('Retry-After', String(wait))
      return sendError(reply, 'rate-limited', 'too many requests for this key')
    }
    eventIds.set(request, resolution.eventId)
  }
}

/** The event the request's key resolved to; only inside a scope guarded by `ingestAuth`. */
export function ingestEventId(request: FastifyRequest): string {
  const eventId = eventIds.get(request)
  if (eventId === undefined) throw new Error('ingestEventId outside an authenticated ingest scope')
  return eventId
}
