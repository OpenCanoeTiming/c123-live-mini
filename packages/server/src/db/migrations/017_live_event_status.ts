import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * The event's state and the time it last changed (CONTRACTS §8.3). A new event starts
 * `upcoming`; its change time is null until the state first changes, read as `created_at`.
 * Events that exist get `upcoming` where nothing was ever pushed and `finished` otherwise,
 * changed at their last push.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE live_events ADD COLUMN status TEXT NOT NULL DEFAULT 'upcoming'
      CHECK (status IN ('upcoming', 'live', 'finished', 'official'))
  `.execute(db);
  await sql`ALTER TABLE live_events ADD COLUMN status_changed_at TEXT`.execute(db);
  await sql`
    UPDATE live_events SET status = 'finished', status_changed_at = last_push_at
    WHERE last_push_at IS NOT NULL
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE live_events DROP COLUMN status_changed_at`.execute(db);
  await sql`ALTER TABLE live_events DROP COLUMN status`.execute(db);
}
