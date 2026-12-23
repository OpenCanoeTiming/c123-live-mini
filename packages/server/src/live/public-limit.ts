import type { FastifyInstance } from 'fastify'
import { createAddressLimiter, MAX_ADDRESSES, type RateLimit } from './address-limiter.js'
import { sendError } from './errors.js'
import type { LiveContext } from './plugin.js'

// The limit on public reads and on the opening of the stream, per client address (CONTRACTS §8.4,
// RULINGS R-39). `request.ip` is the visitor's address when `trustProxy` is set for the host's proxy.

/**
 * One handshake of the client is 55 reads, and a venue's visitors share one address. After a restart of
 * the service 300 phones need about 16,500 reads at once; the burst carries that with 3,500 to spare for
 * retries and the calendar's re-reads. A burst that is too small does harm, not good: a refused handshake
 * wastes the reads it had made and the phones retry, which measured 55 to 186 s for 100 phones and no
 * convergence for 300 (scripts/crowd-check.mjs). The refill is what one address may keep up: a third of the
 * 1,000 reads a second the service serves on a Raspberry Pi core, so one address that hammers cannot take
 * the whole service after its burst, and a spent burst is back in about a minute.
 */
export const PUBLIC_READ_LIMIT: RateLimit = { burst: 20_000, perSecond: 300 }

export function registerPublicLimit(app: FastifyInstance, ctx: LiveContext): void {
  const limit = ctx.limits?.publicRead ?? PUBLIC_READ_LIMIT
  const limiter = createAddressLimiter({ clock: ctx.clock, ...limit, maxAddresses: ctx.limits?.maxAddresses ?? MAX_ADDRESSES })
  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/public/')) return
    const wait = limiter.take(request.ip)
    if (wait > 0) {
      reply.header('Retry-After', String(wait))
      return sendError(reply, 'rate-limited', 'too many requests from this address')
    }
  })
}
