import { createHash, randomBytes } from 'node:crypto'
import type { Kysely } from 'kysely'
import type { Database } from '../db/schema.js'

export type BirthDatePublication = 'none' | 'year' | 'full'

export interface ProvisionInput {
  organiserName: string
  name: string
  /** CONTRACTS §8.4; `'year'` when omitted. */
  birthDatePublication?: BirthDatePublication
}

export interface ProvisionedEvent {
  organiserId: string
  eventId: string
  /** The API key in clear; returned once, stored only as a hash. */
  key: string
}

export type KeyResolution =
  | { status: 'ok'; organiserId: string; eventId: string }
  | { status: 'unknown' }
  | { status: 'revoked' }

function opaqueId(prefix: string, bytes: number): string {
  return `${prefix}_${randomBytes(bytes).toString('base64url')}`
}

function hashKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex')
}

/**
 * Provision an event out of band (CONTRACTS §8.1, §8.4): mints the opaque
 * `eventId` and one API key, which resolves to exactly this
 * `(organiserId, eventId)`.
 */
export async function provisionEvent(db: Kysely<Database>, input: ProvisionInput): Promise<ProvisionedEvent> {
  const organiserId = opaqueId('org', 9)
  const eventId = opaqueId('evt', 9)
  const key = opaqueId('lmk', 32)
  await db.transaction().execute(async (trx) => {
    await trx
      .insertInto('live_events')
      .values({
        event_id: eventId,
        organiser_id: organiserId,
        organiser_name: input.organiserName,
        name: input.name,
        birth_date_publication: input.birthDatePublication ?? 'year',
      })
      .execute()
    await trx.insertInto('live_keys').values({ key_hash: hashKey(key), event_id: eventId }).execute()
  })
  return { organiserId, eventId, key }
}

/** Mark a key revoked. Returns false when the key is unknown. */
export async function revokeKey(db: Kysely<Database>, key: string): Promise<boolean> {
  const result = await db
    .updateTable('live_keys')
    .set({ revoked_at: new Date().toISOString() })
    .where('key_hash', '=', hashKey(key))
    .where('revoked_at', 'is', null)
    .executeTakeFirst()
  if (Number(result.numUpdatedRows) > 0) return true
  const existing = await db.selectFrom('live_keys').select('key_hash').where('key_hash', '=', hashKey(key)).executeTakeFirst()
  return existing !== undefined
}

/** Map a key to its one `(organiserId, eventId)`, or to unknown or revoked (CONTRACTS §8.1). */
export async function resolveKey(db: Kysely<Database>, key: string): Promise<KeyResolution> {
  const row = await db
    .selectFrom('live_keys')
    .innerJoin('live_events', 'live_events.event_id', 'live_keys.event_id')
    .select(['live_keys.revoked_at', 'live_events.organiser_id', 'live_events.event_id'])
    .where('live_keys.key_hash', '=', hashKey(key))
    .executeTakeFirst()
  if (!row) return { status: 'unknown' }
  if (row.revoked_at !== null) return { status: 'revoked' }
  return { status: 'ok', organiserId: row.organiser_id, eventId: row.event_id }
}
