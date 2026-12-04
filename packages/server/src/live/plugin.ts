import type { FastifyInstance } from 'fastify'
import type { Kysely } from 'kysely'
import type { Database } from '../db/schema.js'
import { createLiveBus, type LiveBus } from './bus.js'
import { systemClock, type Clock } from './clock.js'
import { createLiveStore, type LiveStore } from './store.js'
import { registerIngestEntities } from './ingest-entities.js'
import { registerIngestAttempts } from './ingest-attempts.js'
import { registerPublicReads } from './public-reads.js'
import { registerCalendar } from './calendar.js'
import { registerStream } from './stream.js'

/** What every live registrar receives. */
export interface LiveContext {
  db: Kysely<Database>
  store: LiveStore
  bus: LiveBus
  clock: Clock
}

export interface LiveOptions {
  db: Kysely<Database>
  clock?: Clock
  bus?: LiveBus
}

/**
 * The live tier (CONTRACTS §8): one store, one bus and one clock shared by
 * the five registrars, each of which owns its own routes.
 */
export function registerLive(app: FastifyInstance, options: LiveOptions): LiveContext {
  const ctx: LiveContext = {
    db: options.db,
    store: createLiveStore(options.db),
    bus: options.bus ?? createLiveBus(),
    clock: options.clock ?? systemClock,
  }
  registerIngestEntities(app, ctx)
  registerIngestAttempts(app, ctx)
  registerPublicReads(app, ctx)
  registerCalendar(app, ctx)
  registerStream(app, ctx)
  return ctx
}
