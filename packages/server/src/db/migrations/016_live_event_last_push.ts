import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * Each event's last accepted push, the ingest time the unit read from the Clock; null before the
 * first. The calendar derives `status` from it alone (CONTRACTS §8.4).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE live_events ADD COLUMN last_push_at TEXT`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE live_events DROP COLUMN last_push_at`.execute(db);
}
