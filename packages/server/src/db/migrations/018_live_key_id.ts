import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * A key's `keyId` (CONTRACTS §8.1): the opaque name by which the master routes list and
 * revoke a key, never the key itself. Keys that exist get one minted here.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE live_keys ADD COLUMN key_id TEXT`.execute(db);
  await sql`UPDATE live_keys SET key_id = 'key_' || lower(hex(randomblob(9))) WHERE key_id IS NULL`.execute(db);
  await sql`CREATE UNIQUE INDEX live_keys_key_id ON live_keys (key_id)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS live_keys_key_id`.execute(db);
  await sql`ALTER TABLE live_keys DROP COLUMN key_id`.execute(db);
}
