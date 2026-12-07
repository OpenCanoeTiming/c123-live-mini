import Fastify, { type FastifyInstance, type FastifyError } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from './db/schema.js';
import { registerProductionSpa } from './registerProductionSpa.js';
import helmet from '@fastify/helmet';
import { securityHeaderOptions } from './securityHeaders.js';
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
  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    request.log.error(error);

    // Handle Fastify validation errors
    if ('validation' in error && error.validation) {
      return reply.code(400).send({
        error: 'Invalid request',
        message: error.message,
      });
    }

    // Handle other Fastify errors with status codes
    if ('statusCode' in error && typeof error.statusCode === 'number') {
      const statusCode = error.statusCode;
      let errorType = 'Internal error';

      if (statusCode === 400) errorType = 'Invalid request';
      else if (statusCode === 401) errorType = 'Unauthorized';
      else if (statusCode === 404) errorType = 'Not found';
      else if (statusCode === 409) errorType = 'Conflict';

      return reply.code(statusCode).send({
        error: errorType,
        message: error.message,
      });
    }

    // Default 500 error
    reply.code(500).send({
      error: 'Internal error',
      message:
        process.env.NODE_ENV === 'development'
          ? error.message
          : 'An unexpected error occurred',
    });
  });

  return app;
}
