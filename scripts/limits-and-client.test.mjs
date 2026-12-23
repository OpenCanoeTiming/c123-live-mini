import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createAddressLimiter } from '../packages/server/src/live/address-limiter.ts'
import { PUBLIC_READ_LIMIT } from '../packages/server/src/live/public-limit.ts'
import { STREAM_RETRY_AFTER_S } from '../packages/server/src/live/stream.ts'

// What the service asks a client to wait must stay under what the client is willing to wait (the client applies a cap to every Retry-After),
// or the client would ask sooner than it was told. The two caps are read from the client's own files, so a change of either side fails here.

const client = (path) => readFileSync(new URL(`../packages/client/src/${path}`, import.meta.url), 'utf8')
const number = (text, name) => Number(new RegExp(`${name} = ([\\d_]+)`).exec(text)[1].replace(/_/g, ''))

const handshakeCapMs = number(client('transport/handshake.ts'), 'RETRY_AFTER_CAP_MS')
const calendarCapMs = number(client('view/livePolicy.ts'), 'CALENDAR_RETRY_AFTER_CAP_MS')

describe('the longest Retry-After the service sends against the caps of the client', () => {
  it('a refused public read, from an address with nothing left, waits less than the client would wait on the handshake and on the calendar', () => {
    const clock = { now: () => 0, setTimeout: () => undefined, clearTimeout: () => undefined }
    const limiter = createAddressLimiter({ clock, ...PUBLIC_READ_LIMIT, maxAddresses: 10 })
    for (let i = 0; i < PUBLIC_READ_LIMIT.burst; i += 1) limiter.take('venue')
    const waitMs = limiter.take('venue') * 1000
    expect(waitMs).toBeGreaterThan(0)
    expect(waitMs).toBeLessThan(handshakeCapMs)
    expect(waitMs).toBeLessThan(calendarCapMs)
  })

  it('a stream over a cap waits less than both caps', () => {
    expect(STREAM_RETRY_AFTER_S * 1000).toBeLessThan(handshakeCapMs)
    expect(STREAM_RETRY_AFTER_S * 1000).toBeLessThan(calendarCapMs)
  })
})
