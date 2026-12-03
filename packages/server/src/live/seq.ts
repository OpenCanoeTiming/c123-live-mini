import type { Kysely } from 'kysely'
import type { Database } from '../db/schema.js'

/**
 * The server's `seq` counter (CONTRACTS §1.6): one per server, strictly
 * increasing, persisted. Call `nextSeq` inside the transaction that writes
 * the change it stamps, so the counter and the change commit together and
 * a restart never hands out a lower value.
 */
export async function nextSeq(db: Kysely<Database>): Promise<number> {
  const row = await db
    .updateTable('live_seq')
    .set((eb) => ({ value: eb('value', '+', 1) }))
    .where('id', '=', 1)
    .returning('value')
    .executeTakeFirstOrThrow()
  return row.value
}

/** The last `seq` handed out, `0` before the first. */
export async function currentSeq(db: Kysely<Database>): Promise<number> {
  const row = await db.selectFrom('live_seq').select('value').where('id', '=', 1).executeTakeFirstOrThrow()
  return row.value
}
