import type { Kysely } from 'kysely';
import { sql } from 'kysely';

/**
 * The live tier's own store (CONTRACTS §8). Every table is prefixed `live_`
 * and none references a legacy table. Every entity below the event is keyed
 * by `(event_id, <local id>)`, an Attempt by `(event_id, phase_id, bib)`
 * (§8.1). Resource bodies are stored as JSON, without their identity keys,
 * which are rebuilt from the key columns on read.
 */
const NOT_YET = `'{"state":"not-yet"}'`;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE live_events (
      event_id TEXT PRIMARY KEY,
      organiser_id TEXT NOT NULL,
      organiser_name TEXT NOT NULL,
      name TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT ${sql.raw(NOT_YET)},
      birth_date_publication TEXT NOT NULL DEFAULT 'year'
        CHECK (birth_date_publication IN ('none', 'year', 'full')),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `.execute(db);

  await sql`
    CREATE TABLE live_keys (
      key_hash TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES live_events(event_id) ON DELETE CASCADE,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `.execute(db);

  await sql`
    CREATE TABLE live_classes (
      event_id TEXT NOT NULL REFERENCES live_events(event_id) ON DELETE CASCADE,
      class_id TEXT NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (event_id, class_id)
    )
  `.execute(db);

  await sql`
    CREATE TABLE live_courses (
      event_id TEXT NOT NULL REFERENCES live_events(event_id) ON DELETE CASCADE,
      course_id TEXT NOT NULL,
      data TEXT NOT NULL,
      layout TEXT NOT NULL DEFAULT ${sql.raw(NOT_YET)},
      slots TEXT NOT NULL DEFAULT ${sql.raw(NOT_YET)},
      captions TEXT NOT NULL DEFAULT ${sql.raw(NOT_YET)},
      PRIMARY KEY (event_id, course_id)
    )
  `.execute(db);

  await sql`
    CREATE TABLE live_phases (
      event_id TEXT NOT NULL REFERENCES live_events(event_id) ON DELETE CASCADE,
      phase_id TEXT NOT NULL,
      class_id TEXT NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (event_id, phase_id)
    )
  `.execute(db);

  await sql`
    CREATE TABLE live_entries (
      event_id TEXT NOT NULL REFERENCES live_events(event_id) ON DELETE CASCADE,
      entry_id TEXT NOT NULL,
      class_id TEXT NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (event_id, entry_id)
    )
  `.execute(db);

  await sql`
    CREATE TABLE live_attempts (
      event_id TEXT NOT NULL REFERENCES live_events(event_id) ON DELETE CASCADE,
      phase_id TEXT NOT NULL,
      bib TEXT NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (event_id, phase_id, bib)
    )
  `.execute(db);

  await sql`
    CREATE TABLE live_oncourse (
      event_id TEXT PRIMARY KEY REFERENCES live_events(event_id) ON DELETE CASCADE,
      attempt_ids TEXT NOT NULL,
      featured_by_upstream TEXT,
      as_of TEXT NOT NULL
    )
  `.execute(db);

  await sql`
    CREATE TABLE live_classification_rows (
      event_id TEXT NOT NULL REFERENCES live_events(event_id) ON DELETE CASCADE,
      phase_id TEXT NOT NULL,
      rows TEXT NOT NULL,
      as_of TEXT NOT NULL,
      PRIMARY KEY (event_id, phase_id)
    )
  `.execute(db);

  await sql`
    CREATE TABLE live_standings (
      event_id TEXT NOT NULL REFERENCES live_events(event_id) ON DELETE CASCADE,
      standing_key TEXT NOT NULL,
      class_id TEXT NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (event_id, standing_key)
    )
  `.execute(db);

  await sql`
    CREATE TABLE live_seq (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      value INTEGER NOT NULL
    )
  `.execute(db);
  await sql`INSERT INTO live_seq (id, value) VALUES (1, 0)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [
    'live_seq',
    'live_standings',
    'live_classification_rows',
    'live_oncourse',
    'live_attempts',
    'live_entries',
    'live_phases',
    'live_courses',
    'live_classes',
    'live_keys',
    'live_events',
  ]) {
    await sql`DROP TABLE IF EXISTS ${sql.table(table)}`.execute(db);
  }
}
