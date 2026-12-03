import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { ErrorEnvelope } from '@opencanoetiming/c123-contract'

const NAME = '@opencanoetiming/c123-contract'
const require = createRequire(import.meta.url)

// Compile-time check that the package types resolve.
export type ContractErrorEnvelope = ErrorEnvelope

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
}

describe('contract package (server)', () => {
  const own = readJson(join(dirname(fileURLToPath(import.meta.url)), '../../package.json')) as {
    devDependencies: Record<string, string>
  }
  const pinned = own.devDependencies[NAME]

  it('is pinned to an exact version', () => {
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it('installs the pinned version', () => {
    const installed = readJson(require.resolve(`${NAME}/package.json`)) as { version: string }
    expect(installed.version).toBe(pinned)
  })

  it.each(['error', 'observed'])('ships the %s schema', (name) => {
    const schema = readJson(require.resolve(`${NAME}/schemas/${name}.schema.json`))
    expect(typeof schema).toBe('object')
    expect(schema).not.toBeNull()
  })
})
