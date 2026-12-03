import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * Per Attempt field an organiser correction presents, the bridge's envelope it is held against
 * (CONTRACTS §8.5, §4 INV-2 rule 4), so a store restart keeps it. JSON, `{}` where none is held.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE live_attempts ADD COLUMN bridge_held TEXT NOT NULL DEFAULT '{}'`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE live_attempts DROP COLUMN bridge_held`.execute(db);
}
