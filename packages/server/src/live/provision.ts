import { createHash, randomBytes } from 'node:crypto'
import type { Kysely } from 'kysely'
import type { EventDetails, Observed, Timestamp } from '@opencanoetiming/c123-contract'
import type { Database } from '../db/schema.js'

export type BirthDatePublication = 'none' | 'year' | 'full'

export interface ProvisionInput {
  organiserName: string
  name: string
  /** CONTRACTS §8.4; `'year'` when omitted. */
  birthDatePublication?: BirthDatePublication
  /** Set whole, stored `known` from an operator write (CONTRACTS §2.2, §8.3). */
  details?: EventDetails
  /** An existing organiser the event joins (CONTRACTS §2.1); a new one is minted without it. */
  organiserId?: string
  /** The time of the request; `details` are observed at it. */
  at?: Timestamp
}

export interface IssuedKey {
  keyId: string
  /** The API key in clear; returned once, stored only as a hash. */
  key: string
}

export interface ProvisionedEvent extends IssuedKey {
  organiserId: string
  eventId: string
}

/** `provisionEvent` was given an `organiserId` no event has. */
export class UnknownOrganiserError extends Error {
  constructor(organiserId: string) {
    super(`no organiser ${organiserId}`)
  }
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

/** `details` as live stores them once set: known, from an operator write at `at` (CONTRACTS §8.3). */
export function operatorDetails(details: EventDetails, at: Timestamp): Observed<EventDetails> {
  return { state: 'known', value: details, observedAt: at, source: 'operator-write', confidence: 'authoritative', provisional: false }
}

async function insertKey(db: Kysely<Database>, eventId: string): Promise<IssuedKey> {
  const keyId = opaqueId('key', 9)
  const key = opaqueId('lmk', 32)
  await db.insertInto('live_keys').values({ key_hash: hashKey(key), key_id: keyId, event_id: eventId }).execute()
  return { keyId, key }
}

/**
 * Provision an event (CONTRACTS §2.1, §8.1, §8.4): mints the opaque `eventId` and one API key,
 * which resolves to exactly this `(organiserId, eventId)`. With `organiserId` the event joins that
 * organiser, and `organiserName` renames it for all its events; without it a new one is minted.
 */
export async function provisionEvent(db: Kysely<Database>, input: ProvisionInput): Promise<ProvisionedEvent> {
  const eventId = opaqueId('evt', 9)
  const at = input.at ?? new Date().toISOString()
  return db.transaction().execute(async (trx) => {
    const organiserId = input.organiserId ?? opaqueId('org', 9)
    if (input.organiserId !== undefined) {
      const renamed = await renameOrganiser(trx, input.organiserId, input.organiserName)
      if (!renamed) throw new UnknownOrganiserError(input.organiserId)
    }
    await trx
      .insertInto('live_events')
      .values({
        event_id: eventId,
        organiser_id: organiserId,
        organiser_name: input.organiserName,
        name: input.name,
        birth_date_publication: input.birthDatePublication ?? 'year',
        ...(input.details ? { details: JSON.stringify(operatorDetails(input.details, at)) } : {}),
      })
      .execute()
    const issued = await insertKey(trx, eventId)
    return { organiserId, eventId, ...issued }
  })
}

/** Renames an organiser for all its events (CONTRACTS §8.1). Returns false when it has none. */
async function renameOrganiser(db: Kysely<Database>, organiserId: string, organiserName: string): Promise<boolean> {
  const result = await db.updateTable('live_events').set({ organiser_name: organiserName }).where('organiser_id', '=', organiserId).executeTakeFirst()
  return Number(result.numUpdatedRows) > 0
}

/** Issues another key for an event (CONTRACTS §8.1); undefined when the event is unknown. */
export async function issueKey(db: Kysely<Database>, eventId: string): Promise<IssuedKey | undefined> {
  return db.transaction().execute(async (trx) => {
    const event = await trx.selectFrom('live_events').select('event_id').where('event_id', '=', eventId).executeTakeFirst()
    return event && insertKey(trx, eventId)
  })
}

/**
 * Revokes one of an event's keys by its `keyId` (CONTRACTS §8.1); a key revoked before keeps its
 * time. Returns false when the event has no such key.
 */
export async function revokeKeyById(db: Kysely<Database>, eventId: string, keyId: string, at: Timestamp): Promise<boolean> {
  const row = await db
    .selectFrom('live_keys')
    .select('revoked_at')
    .where('event_id', '=', eventId)
    .where('key_id', '=', keyId)
    .executeTakeFirst()
  if (!row) return false
  if (row.revoked_at === null) {
    await db.updateTable('live_keys').set({ revoked_at: at }).where('event_id', '=', eventId).where('key_id', '=', keyId).execute()
  }
  return true
}

/**
 * Deletes an event with everything stored under it and its keys (CONTRACTS §8.1): every live
 * table references the event with `ON DELETE CASCADE`. Returns false when the event is unknown.
 */
export async function deleteEvent(db: Kysely<Database>, eventId: string): Promise<boolean> {
  const result = await db.deleteFrom('live_events').where('event_id', '=', eventId).executeTakeFirst()
  return Number(result.numDeletedRows) > 0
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
