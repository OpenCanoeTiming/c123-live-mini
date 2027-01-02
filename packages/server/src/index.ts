import { createDatabase, runMigrations } from './db/database.js';
import { createApp } from './app.js';
import { PUBLIC_READ_LIMIT } from './live/public-limit.js';
import { DEFAULT_STREAM_LIMITS } from './live/stream.js';
import { BAD_KEY_LIMIT } from './live/auth.js';

/** A positive number from the environment, or the default when unset or unusable. */
function numberFrom(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const start = async () => {
  try {
    // Parse master passwords from environment
    const masterPasswords = (process.env.MASTER_PASSWORDS ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);

    // Admin API safety: in production, MASTER_PASSWORDS is mandatory, checked before the database is
    // opened so that a forgotten variable cannot migrate it while the service stays down.
    // Refuse to start with an empty password list to prevent accidentally
    // deploying a public URL with an open admin API.
    if (process.env.NODE_ENV === 'production' && masterPasswords.length === 0) {
      console.error(
        '[FATAL] NODE_ENV=production requires MASTER_PASSWORDS to be set.'
      );
      console.error(
        '[FATAL] Refusing to start with open admin API in production.'
      );
      process.exit(1);
    }

    // Initialize database
    const dbPath = process.env.DATABASE_PATH ?? './data/live-mini.db';
    const db = createDatabase(dbPath);

    // Run migrations on startup (FR-007)
    await runMigrations(db);

    // Create and configure app
    // Per-address limits (RULINGS R-39) and the host's proxy hops, so `request.ip` is the visitor's.
    const app = createApp({
      db,
      logger: true,
      masterPasswords,
      trustProxyHops: Math.floor(Number(process.env.TRUST_PROXY_HOPS ?? '1')) || 0,
      limits: {
        publicRead: {
          burst: numberFrom('PUBLIC_RATE_BURST', PUBLIC_READ_LIMIT.burst),
          perSecond: numberFrom('PUBLIC_RATE_PER_SECOND', PUBLIC_READ_LIMIT.perSecond),
        },
        stream: {
          total: numberFrom('STREAM_CAP_TOTAL', DEFAULT_STREAM_LIMITS.total),
          perAddress: numberFrom('STREAM_CAP_PER_ADDRESS', DEFAULT_STREAM_LIMITS.perAddress),
          maxPendingBytes: numberFrom('STREAM_MAX_PENDING_BYTES', DEFAULT_STREAM_LIMITS.maxPendingBytes),
          maxBlockedMs: numberFrom('STREAM_MAX_BLOCKED_MS', DEFAULT_STREAM_LIMITS.maxBlockedMs),
        },
        badKey: {
          burst: numberFrom('BAD_KEY_BURST', BAD_KEY_LIMIT.burst),
          perSecond: numberFrom('BAD_KEY_PER_SECOND', BAD_KEY_LIMIT.perSecond),
        },
      },
    });

    // Start server
    const port = parseInt(process.env.PORT ?? '3000', 10);
    await app.listen({ port, host: '0.0.0.0' });

    console.log(`Server running on http://localhost:${port}`);
    console.log(`Database path: ${dbPath}`);
    console.log(`Master passwords configured: ${masterPasswords.length > 0 ? masterPasswords.length : 'none (the master routes are closed)'}`);
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
};

start();
