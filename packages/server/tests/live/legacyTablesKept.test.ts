import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Migrator, sql, type Kysely, type Migration, type MigrationProvider } from 'kysely'
import { createDatabase, runMigrations } from '../../src/db/database.js'
import type { Database } from '../../src/db/schema.js'
import * as m001 from '../../src/db/migrations/001_create_events.js'
import * as m002 from '../../src/db/migrations/002_create_classes.js'
import * as m003 from '../../src/db/migrations/003_create_participants.js'
import * as m004 from '../../src/db/migrations/004_create_races.js'
import * as m005 from '../../src/db/migrations/005_create_results.js'
import * as m006 from '../../src/db/migrations/006_create_courses.js'
import * as m007 from '../../src/db/migrations/007_create_indexes.js'
import * as m008 from '../../src/db/migrations/008_add_event_config.js'
import * as m009 from '../../src/db/migrations/009_create_ingest_records.js'
import * as m010 from '../../src/db/migrations/010_data_abstraction.js'
import * as m011 from '../../src/db/migrations/011_remove_legacy_columns.js'
import * as m012 from '../../src/db/migrations/012_add_status_changed_at.js'
import * as m013 from '../../src/db/migrations/013_add_event_image.js'

// The legacy tables stay in the database, untouched and unread (the new site lists only events fed by the new line, and nothing
// of the old line is lost): a
// database that ran migrations 001–013 on the legacy line keeps every legacy row when the current
// migrations run, and gains the live tables.

const LEGACY: Record<string, Migration> = {
  '001_create_events': m001,
  '002_create_classes': m002,
  '003_create_participants': m003,
  '004_create_races': m004,
  '005_create_results': m005,
  '006_create_courses': m006,
  '007_create_indexes': m007,
  '008_add_event_config': m008,
  '009_create_ingest_records': m009,
  '010_data_abstraction': m010,
  '011_remove_legacy_columns': m011,
  '012_add_status_changed_at': m012,
  '013_add_event_image': m013,
}

const LEGACY_TABLES = ['events', 'classes', 'categories', 'participants', 'races', 'results', 'courses', 'ingest_records'] as const

const LIVE_TABLES = [
  'live_events',
  'live_keys',
  'live_classes',
  'live_courses',
  'live_phases',
  'live_entries',
  'live_attempts',
  'live_oncourse',
  'live_classification_rows',
  'live_standings',
  'live_seq',
]

class LegacyProvider implements MigrationProvider {
  async getMigrations(): Promise<Record<string, Migration>> {
    return LEGACY
  }
}

async function seedLegacy(db: Kysely<Database>): Promise<void> {
  const event = await db
    .insertInto('events')
    .values({
      event_id: 'CZE2.2026041800',
      main_title: 'Jarní slalom',
      status: 'finished',
      api_key: 'legacy-key',
      config: '{"nrGates":24}',
      has_xml_data: 1,
      image: Buffer.from([1, 2, 3]),
      image_content_type: 'image/png',
    })
    .returning('id')
    .executeTakeFirstOrThrow()
  const cls = await db
    .insertInto('classes')
    .values({ event_id: event.id, class_id: 'K1M', name: 'Muži K1', long_title: null })
    .returning('id')
    .executeTakeFirstOrThrow()
  await db.insertInto('categories').values({ class_id: cls.id, cat_id: 'DM', name: 'Dorost', first_year: 2008, last_year: 2009 }).execute()
  const participant = await db
    .insertInto('participants')
    .values({ event_id: event.id, participant_id: '12', class_id: cls.id, family_name: 'Novák', given_name: 'Jan', is_team: 0 })
    .returning('id')
    .executeTakeFirstOrThrow()
  const race = await db
    .insertInto('races')
    .values({ event_id: event.id, race_id: 'K1M_ST_BR1_6', class_id: cls.id, race_type: 'BR1', race_status: 5 })
    .returning('id')
    .executeTakeFirstOrThrow()
  await db
    .insertInto('results')
    .values({ event_id: event.id, race_id: race.id, participant_id: participant.id, bib: 12, time: 9050, pen: 200, total: 9250, rnk: 1 })
    .execute()
  await db.insertInto('courses').values({ event_id: event.id, course_nr: 1, nr_gates: 24, gate_config: 'NNRN' }).execute()
  await db
    .insertInto('ingest_records')
    .values({ event_id: event.id, source_type: 'xml', status: 'success', payload_size: 1000, items_processed: 3 })
    .execute()
}

async function snapshot(db: Kysely<Database>): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {}
  for (const table of LEGACY_TABLES) {
    out[table] = (await sql<Record<string, unknown>>`SELECT * FROM ${sql.table(table)} ORDER BY id`.execute(db)).rows
  }
  return out
}

describe('legacy tables after the current migrations', () => {
  let db: Kysely<Database>

  beforeEach(async () => {
    db = createDatabase(':memory:')
    const { error } = await new Migrator({ db, provider: new LegacyProvider() }).migrateToLatest()
    if (error) throw error
    await seedLegacy(db)
  })

  afterEach(async () => {
    await db.destroy()
  })

  it('keeps every legacy row and adds the live tables', async () => {
    const before = await snapshot(db)
    for (const table of LEGACY_TABLES) expect(before[table], table).toHaveLength(1)

    await runMigrations(db)

    expect(await snapshot(db)).toEqual(before)
    const tables = (await sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table'`.execute(db)).rows.map(
      (r) => r.name,
    )
    for (const table of LIVE_TABLES) expect(tables, table).toContain(table)
  })
})
