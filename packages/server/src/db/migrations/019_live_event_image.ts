import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * The event's image (CONTRACTS §8.3, §8.4). The bytes live in a table of their own so that
 * reading the event or the calendar never loads them; `live_events` keeps the type (null = no
 * image) and a counter that only grows, so that `imageUrl`'s version changes on every upload.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE live_events ADD COLUMN image_type TEXT`.execute(db);
  await sql`ALTER TABLE live_events ADD COLUMN image_version INTEGER NOT NULL DEFAULT 0`.execute(db);
  await sql`
    CREATE TABLE live_event_images (
      event_id TEXT PRIMARY KEY REFERENCES live_events(event_id) ON DELETE CASCADE,
      data BLOB NOT NULL
    )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS live_event_images`.execute(db);
  await sql`ALTER TABLE live_events DROP COLUMN image_version`.execute(db);
  await sql`ALTER TABLE live_events DROP COLUMN image_type`.execute(db);
}
