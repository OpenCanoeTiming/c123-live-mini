import type { FastifyInstance } from 'fastify'
import type { Kysely } from 'kysely'
import type { Database } from '../db/schema.js'
import { createLiveBus, type LiveBus } from './bus.js'
import { systemClock, type Clock } from './clock.js'
import { createCalendarGenerations, type CalendarGenerations } from './calendar-generations.js'
import { createLiveStore, type LiveStore } from './store.js'
import { registerIngestEntities } from './ingest-entities.js'
import { registerIngestAttempts } from './ingest-attempts.js'
import { registerIngestEvent } from './ingest-event.js'
import { registerPublicReads } from './public-reads.js'
import { registerCalendar } from './calendar.js'
import { registerStream, type StreamLimits } from './stream.js'
import { registerAdmin } from './admin.js'
import { registerImage } from './image.js'
import { createReadScheduler, type ReadScheduler } from './read-scheduler.js'
import type { RateLimit } from './address-limiter.js'
import { registerPublicLimit } from './public-limit.js'

/** What every live registrar receives. */
export interface LiveContext {
  db: Kysely<Database>
  store: LiveStore
  bus: LiveBus
  clock: Clock
  /** Runs the public reads in slices, so that the ingest is served between them. */
  reads: ReadScheduler
  /** The calendar's snapshots of the order (CONTRACTS §8.4). */
  calendarGenerations: CalendarGenerations
  /** Overrides of the per-address limits; unset means the defaults. */
  limits?: LiveLimits
}

/** The per-address limits of the service (RULINGS R-39): settings, not contract. */
export interface LiveLimits {
  /** Public reads and the opening of the stream. */
  publicRead?: RateLimit
  /** Requests with an unknown or revoked ingest key. */
  badKey?: RateLimit
  /** Open streams, and when a slow reader is dropped. */
  stream?: StreamLimits
  /** Addresses each table holds. */
  maxAddresses?: number
}

export interface LiveOptions {
  db: Kysely<Database>
  clock?: Clock
  bus?: LiveBus
  /** The scheduler of the public reads; tests give their own. */
  readScheduler?: ReadScheduler
  /** The service's master secrets (CONTRACTS §8.1); none leaves every master route `401`. */
  masterPasswords?: readonly string[]
  limits?: LiveLimits
}

/**
 * The live tier (CONTRACTS §8): one store, one bus and one clock shared by
 * the eight registrars, each of which owns its own routes.
 */
export function registerLive(app: FastifyInstance, options: LiveOptions): LiveContext {
  const ctx: LiveContext = {
    db: options.db,
    store: createLiveStore(options.db),
    bus: options.bus ?? createLiveBus(),
    clock: options.clock ?? systemClock,
    reads: options.readScheduler ?? createReadScheduler(),
    calendarGenerations: createCalendarGenerations(),
    limits: options.limits,
  }
  // A public read waits its turn before the rest of its HTTP work (the security headers, the logging, the
  // limit, the handler, the reply): a turn of the loop holds thousands of requests, and what is done at
  // their arrival is most of what an ingest request waits behind. Added here, before the helmet plugin
  // of the app loads, so that it runs first.
  app.addHook('onRequest', async (request) => {
    if (request.method === 'GET' && request.url.startsWith('/public/')) await ctx.reads.run(async () => undefined)
  })
  registerPublicLimit(app, ctx)
  registerIngestEntities(app, ctx)
  registerIngestAttempts(app, ctx)
  registerIngestEvent(app, ctx)
  registerPublicReads(app, ctx)
  registerCalendar(app, ctx)
  registerStream(app, ctx)
  registerAdmin(app, ctx, options.masterPasswords ?? [])
  registerImage(app, ctx, options.masterPasswords ?? [])
  return ctx
}
