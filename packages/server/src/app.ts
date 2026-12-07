import Fastify, { type FastifyInstance, type FastifyError } from 'fastify';
import websocket from '@fastify/websocket';
import type { Kysely } from 'kysely';
import type { Database } from './db/schema.js';
import { registerEventsRoutes } from './routes/events.js';
import { registerResultsRoutes } from './routes/results.js';
import { registerStartlistRoutes } from './routes/startlist.js';
import { registerIngestRoutes } from './routes/ingest.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerOnCourseRoutes } from './routes/oncourse.js';
import { registerCategoriesRoutes } from './routes/categories.js';
import { registerConfigRoutes } from './routes/config.js';
import { registerWebSocketRoutes } from './routes/websocket.js';
import { registerProductionSpa } from './registerProductionSpa.js';
import helmet from '@fastify/helmet';
import { securityHeaderOptions } from './securityHeaders.js';
import { registerLive } from './live/plugin.js';
import { AppError } from './utils/errors.js';
import { WebSocketManager } from './services/WebSocketManager.js';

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

  // Create WebSocket manager
  const wsManager = new WebSocketManager();

  // Store wsManager on app instance for access in routes
  app.decorate('wsManager', wsManager);

  // Register WebSocket plugin, then WS routes inside the plugin context
  // (WS routes MUST be registered after @fastify/websocket loads,
  // otherwise the onRoute hook that intercepts upgrades won't be active)
  app.register(async (instance) => {
    await instance.register(websocket);
    registerWebSocketRoutes(instance, db, wsManager);
  });

  // Health check endpoint
  app.get('/health', async () => ({ status: 'ok' }));

  // Register API routes
  registerEventsRoutes(app, db);
  registerResultsRoutes(app, db);
  registerStartlistRoutes(app, db);
  registerIngestRoutes(app, db, wsManager);
  registerAdminRoutes(app, db, wsManager, masterPasswords);
  registerOnCourseRoutes(app, db);
  registerCategoriesRoutes(app, db);
  registerConfigRoutes(app, db);
  registerLive(app, { db, masterPasswords });

  // In production, serve the client SPA (index.html + hashed assets) from
  // the Fastify process. No-op in development (Vite dev server serves the
  // SPA). Must run AFTER all API + WS routes so the SPA fallback does not
  // shadow real endpoints.
  registerProductionSpa(app);

  // Global error handler following contracts/api.md error format
  app.setErrorHandler(
    (error: FastifyError | AppError | Error, request, reply) => {
      request.log.error(error);

      // Handle custom application errors
      if (error instanceof AppError) {
        return reply.code(error.statusCode).send(error.toJSON());
      }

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
    }
  );

  // Shutdown hook for WebSocket cleanup
  app.addHook('onClose', async () => {
    wsManager.shutdown();
  });

  return app;
}
