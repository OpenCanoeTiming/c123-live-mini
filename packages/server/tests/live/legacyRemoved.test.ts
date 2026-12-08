import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import type { Kysely } from 'kysely'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ErrorEnvelope } from '@opencanoetiming/c123-contract'
import { createDatabase, runMigrations } from '../../src/db/database.js'
import type { Database } from '../../src/db/schema.js'
import { createApp } from '../../src/app.js'

// The server holds one line (#301; CLIENT-OBLIGATIONS "Recompute nothing else"): the legacy
// ingest, API, socket, lifecycle judgement, ranking and XML parser are gone, the app answers
// 404 where they were, and the master routes of the new line still refuse a missing credential.

const SRC = fileURLToPath(new URL('../../src', import.meta.url))
const ROOT = fileURLToPath(new URL('../../../..', import.meta.url))

const FORBIDDEN: readonly { label: string; re: RegExp }[] = [
  { label: '/api/v1', re: /\/api\/v1/ },
  { label: 'fast-xml-parser', re: /fast-xml-parser/ },
  { label: 'recalculateRankingFields', re: /\brecalculateRankingFields\b/ },
  { label: 'EventLifecycle', re: /\bEventLifecycle/ },
  { label: 'WebSocket route', re: /\bwebsocket\s*:\s*true\b|from\s+['"]@fastify\/websocket['"]/ },
]

const isTest = (file: string) => /\.test\.ts$/.test(file)

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.ts$/.test(name) && !isTest(name) ? [path] : []
  })
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
}

describe('legacy server line removed', () => {
  it('no server source holds a legacy marker', () => {
    const found = sources(SRC).flatMap((path) => {
      const text = readFileSync(path, 'utf8')
      return FORBIDDEN.filter(({ re }) => re.test(text)).map(({ label }) => `${relative(SRC, path)}: ${label}`)
    })
    expect(found).toEqual([])
  })

  it('the server depends on neither the legacy socket, the XML parser nor the legacy wire package', () => {
    const pkg = readJson(join(SRC, '..', 'package.json'))
    const deps = Object.keys({ ...(pkg.dependencies as object), ...(pkg.devDependencies as object) })
    expect(deps).not.toContain('@fastify/websocket')
    expect(deps).not.toContain('fast-xml-parser')
    expect(deps).not.toContain('@c123-live-mini/shared')
  })

  it('the workspace no longer holds the legacy wire package', () => {
    expect(existsSync(join(ROOT, 'packages', 'shared'))).toBe(false)
    const root = readJson(join(ROOT, 'package.json'))
    expect(JSON.stringify(root.scripts)).not.toMatch(/@c123-live-mini\/shared/)
    expect(readFileSync(join(ROOT, 'release-please-config.json'), 'utf8')).not.toMatch(/packages\/shared/)
  })

  describe('the app', () => {
    const MASTER = 'legacy-removed-master'
    let db: Kysely<Database>
    let app: FastifyInstance

    beforeEach(async () => {
      db = createDatabase(':memory:')
      await runMigrations(db)
      app = createApp({ db, logger: false, masterPasswords: [MASTER] })
      await app.ready()
    })

    afterEach(async () => {
      await app.close()
      await db.destroy()
    })

    it('answers 404 on the legacy XML ingest and the legacy event creation, whatever the credential', async () => {
      const credentials: Record<string, string>[] = [{}, { 'x-master-key': MASTER }, { 'x-api-key': 'any' }]
      for (const url of ['/api/v1/ingest/xml', '/api/v1/admin/events']) {
        for (const headers of credentials) {
          const r = await app.inject({ method: 'POST', url, headers, payload: { mainTitle: 'X' } })
          expect(r.statusCode, `POST ${url} ${JSON.stringify(headers)}: ${r.body}`).toBe(404)
        }
      }
    })

    it('answers 401 on every master route of the new line without the header', async () => {
      const routes: [string, string, unknown?][] = [
        ['POST', '/admin/v1/events', { organiserName: 'TJ Slalom Praha', name: 'Jarní pohár' }],
        ['GET', '/admin/v1/events'],
        ['GET', '/admin/v1/events/evt_x'],
        ['PATCH', '/admin/v1/events/evt_x', { name: 'Z' }],
        ['DELETE', '/admin/v1/events/evt_x'],
        ['POST', '/admin/v1/events/evt_x/keys'],
        ['DELETE', '/admin/v1/events/evt_x/keys/key_x'],
      ]
      for (const [method, url, payload] of routes) {
        const r: LightMyRequestResponse = await app.inject({
          method: method as 'GET',
          url,
          ...(payload === undefined ? {} : { payload: payload as object }),
        })
        expect(r.statusCode, `${method} ${url}: ${r.body}`).toBe(401)
        expect((r.json() as ErrorEnvelope).error.code).toBe('unauthorized')
      }
    })
  })
})
