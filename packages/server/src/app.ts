import Fastify, { type FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from './db/schema.js';
import { registerProductionSpa } from './registerProductionSpa.js';
import helmet from '@fastify/helmet';
import { securityHeaderOptions } from './securityHeaders.js';
import { fallbackErrorHandler } from './live/errors.js';
import { registerLive } from './live/plugin.js';

/**
 * App configuration options
 */
export interface AppOptions {
  db: Kysely<Database>;
  logger?: boolean;
  masterPasswords?: string[];
}

/**
 * Create and configure Fastify app
 */
export function createApp(options: AppOptions): FastifyInstance {
  const { db, logger = true, masterPasswords = [] } = options;

  const app = Fastify({ logger });

  // Security headers first: the hook must run for every route registered after it.
  app.register(helmet, securityHeaderOptions());

  // Health check endpoint
  app.get('/health', async () => ({ status: 'ok' }));

  registerLive(app, { db, masterPasswords });

  // In production, serve the client SPA (index.html + hashed assets) from
  // the Fastify process. No-op in development (Vite dev server serves the
  // SPA). Must run AFTER all other routes so the SPA fallback does not
  // shadow real endpoints.
  registerProductionSpa(app);

  // Fallback for errors the live routes do not answer themselves.
  app.setErrorHandler(fallbackErrorHandler);

  return app;
}
