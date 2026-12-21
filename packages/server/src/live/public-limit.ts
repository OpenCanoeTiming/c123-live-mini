import type { FastifyInstance } from 'fastify'
import { createAddressLimiter, MAX_ADDRESSES, type RateLimit } from './address-limiter.js'
import { sendError } from './errors.js'
import type { LiveContext } from './plugin.js'

// The limit on public reads and on the opening of the stream, per client address (CONTRACTS §8.4,
// RULINGS R-39). `request.ip` is the visitor's address when `trustProxy` is set for the host's proxy.

/**
 * One handshake of the client is 50 to 60 reads, and a venue's visitors share one address, so the
 * burst is large; the refill is the steady rate one address may keep.
 */
export const PUBLIC_READ_LIMIT: RateLimit = { burst: 3000, perSecond: 100 }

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
