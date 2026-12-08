import { parseArgs } from 'node:util'
import { createDatabase, runMigrations } from '../db/database.js'
import { provisionEvent, type BirthDatePublication } from './provision.js'

/**
 * Provision a live event on the local database and print its id and key:
 *   npm run live:provision -w @c123-live-mini/server -- --organiser "…" --name "…" [--birth-date-publication year]
 */
const PUBLICATIONS: BirthDatePublication[] = ['none', 'year', 'full']

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      organiser: { type: 'string' },
      name: { type: 'string' },
      'birth-date-publication': { type: 'string' },
    },
  })
  const publication = values['birth-date-publication']
  if (!values.organiser || !values.name || (publication && !PUBLICATIONS.includes(publication as BirthDatePublication))) {
    console.error('usage: live:provision --organiser <name> --name <event name> [--birth-date-publication none|year|full]')
    process.exit(2)
  }

  const db = createDatabase()
  try {
    await runMigrations(db)
    const provisioned = await provisionEvent(db, {
      organiserName: values.organiser,
      name: values.name,
      birthDatePublication: publication as BirthDatePublication | undefined,
    })
    console.log(`eventId: ${provisioned.eventId}`)
    console.log(`organiserId: ${provisioned.organiserId}`)
    console.log(`key: ${provisioned.key}`)
    console.log(`keyId: ${provisioned.keyId}`)
  } finally {
    await db.destroy()
  }
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
