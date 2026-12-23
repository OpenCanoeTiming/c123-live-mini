import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  RECONNECT_BACKOFF_MS, RETRY_AFTER_CAP_MS, createRecorder, latencies, handshakeReads, parseArgs, runClient, summarise, waitAfterFailure, UsageError,
} from './crowd-check-core.mjs'

// The crowd check runs N simulated pages behind one address against a local service. Its logic is held here without the load:
// the wait rules (the client's own, before and after the random spread), what a page reads, and the three numbers it reports.

describe('the wait rules', () => {
  it('the plain rule waits the backoff step, and after a 429 the Retry-After given, up to the cap the client applies', () => {
    expect(waitAfterFailure('plain', { failures: 0 })).toBe(1_000)
    expect(waitAfterFailure('plain', { failures: 2 })).toBe(4_000)
    expect(waitAfterFailure('plain', { failures: 99 })).toBe(30_000)
    expect(waitAfterFailure('plain', { failures: 0, retryAfter: 7 })).toBe(7_000)
    expect(waitAfterFailure('plain', { failures: 0, retryAfter: 3600 })).toBe(RETRY_AFTER_CAP_MS)
  })

  it('the spread rule adds a random share of the step, and never goes under Retry-After', () => {
    expect(waitAfterFailure('spread', { failures: 1, random: () => 0 })).toBe(2_000)
    expect(waitAfterFailure('spread', { failures: 1, random: () => 0.5 })).toBe(3_000)
    expect(waitAfterFailure('spread', { failures: 0, retryAfter: 7, random: () => 0.5 })).toBe(7_500)
    expect(waitAfterFailure('spread', { failures: 0, retryAfter: 7, random: () => 0 })).toBe(7_000)
  })

  it('takes the backoff steps and the cap from the client policy, so the two cannot drift apart', () => {
    const policy = readFileSync(new URL('../packages/client/src/view/livePolicy.ts', import.meta.url), 'utf8')
    const steps = /RECONNECT_BACKOFF_MS = \[([^\]]+)\]/.exec(policy)[1].split(',').map((s) => Number(s.replace(/_/g, '').trim()))
    expect(RECONNECT_BACKOFF_MS).toEqual(steps)
    const handshake = readFileSync(new URL('../packages/client/src/transport/handshake.ts', import.meta.url), 'utf8')
    expect(RETRY_AFTER_CAP_MS).toBe(Number(/RETRY_AFTER_CAP_MS = ([\d_]+)/.exec(handshake)[1].replace(/_/g, '')))
  })
})

describe('what a page reads', () => {
  it('is the event, then the entries and standings of every class, the Attempts of every Phase and the on-course set', () => {
    const reads = handshakeReads('e1', { classes: [{ classId: 'K1M' }, { classId: 'C1W' }], phases: [{ phaseId: 'p1' }] })
    expect(reads.first).toBe('/public/events/e1')
    expect(reads.rest).toEqual([
      '/public/events/e1/classes/K1M/entries',
      '/public/events/e1/classes/C1W/entries',
      '/public/events/e1/classes/K1M/standings',
      '/public/events/e1/classes/C1W/standings',
      '/public/events/e1/phases/p1/attempts',
      '/public/events/e1/oncourse',
    ])
  })
})

describe('the numbers', () => {
  const book = () => {
    const r = createRecorder()
    // second 0: ten reads, three refused; second 1: two reads
    for (let i = 0; i < 10; i += 1) r.read(i * 50, i < 3 ? 429 : 200)
    r.read(1_200, 200)
    r.read(1_900, 200)
    r.stream(100, 429)
    r.stream(200, 200)
    r.live('a', 4_000)
    r.live('b', 9_000)
    return r
  }

  it('counts the refused reads and streams, the reads per second at their peak, and when the last client was live', () => {
    const s = summarise(book().data(), { clients: 2, from: 0 })
    expect(s).toMatchObject({ reads: 12, refusedReads: 3, streamsOpened: 1, refusedStreams: 1, peakReadsPerSecond: 10, live: 2, allLiveAfterMs: 9_000, firstLiveAfterMs: 4_000 })
  })

  it('says how many clients never became live, and gives no time for "all live" then', () => {
    const s = summarise(book().data(), { clients: 3, from: 0 })
    expect(s.live).toBe(2)
    expect(s.allLiveAfterMs).toBeNull()
  })

  it('counts from the start of the situation, not from the start of the script', () => {
    const r = createRecorder()
    r.read(500, 200)
    r.read(10_100, 200)
    r.live('a', 12_000)
    const s = summarise(r.data(), { clients: 1, from: 10_000 })
    expect(s).toMatchObject({ reads: 1, allLiveAfterMs: 2_000 })
  })
})

describe('one simulated page', () => {
  const event = { classes: [{ classId: 'K1M' }], phases: [{ phaseId: 'p1' }] }
  const answer = (status, body = '', headers = {}) => ({
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (n) => headers[n.toLowerCase()] ?? null },
    json: async () => event,
    text: async () => body,
  })
  const hold = (signal) => ({
    status: 200,
    ok: true,
    headers: { get: () => null },
    body: {
      getReader: () => ({
        read: () => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))),
        cancel: async () => {},
      }),
    },
  })

  function page(script) {
    const calls = []
    const waits = []
    const recorder = createRecorder()
    const stop = new AbortController()
    const fetch = async (url, init) => {
      calls.push(url)
      const response = script(url, calls)
      return response ?? (url.endsWith('/stream') ? hold(init.signal) : answer(200))
    }
    const done = runClient({
      id: 'a', eventId: 'e1', fetch, record: recorder, rule: 'plain', random: () => 0, now: () => 0, signal: stop.signal,
      wait: async (ms) => { waits.push(ms) },
    })
    return { calls, waits, recorder, stop, done }
  }
  const tick = () => new Promise((r) => setTimeout(r, 20))

  it('opens the stream first, then reads, and is live when every read has answered', async () => {
    const p = page(() => undefined)
    await tick()
    expect(p.calls[0]).toBe('/public/events/e1/stream')
    expect(p.calls[1]).toBe('/public/events/e1')
    expect(p.calls).toHaveLength(2 + 4)
    expect(p.recorder.data().live).toEqual([['a', 0]])
    p.stop.abort()
    await p.done
  })

  it('a read refused in the middle repeats the whole handshake, after the Retry-After it was given', async () => {
    let refused = false
    const p = page((url) => {
      if (url.endsWith('/standings') && !refused) {
        refused = true
        return answer(429, '', { 'retry-after': '4' })
      }
    })
    await tick()
    expect(p.waits).toEqual([4_000])
    expect(p.calls.filter((c) => c.endsWith('/stream'))).toHaveLength(2)
    expect(p.calls.filter((c) => c === '/public/events/e1')).toHaveLength(2)
    expect(p.recorder.data().live).toHaveLength(1)
    p.stop.abort()
    await p.done
  })

  it('a refused stream is followed by one read of the event, which sets the wait', async () => {
    let first = true
    const p = page((url, calls) => {
      if (url.endsWith('/stream') && first) {
        first = false
        return answer(429, '', { 'retry-after': '1' })
      }
      if (url === '/public/events/e1' && calls.length === 2) return answer(429, '', { 'retry-after': '5' })
    })
    await tick()
    expect(p.waits[0]).toBe(5_000)
    expect(p.recorder.data().streams.map((s) => s[1])).toEqual([429, 200])
    p.stop.abort()
    await p.done
  })

  it('the wait grows with each failure in a row and starts again after the page was live', async () => {
    let down = 2
    const p = page((url) => {
      if (url.endsWith('/stream') && down > 0) {
        down -= 1
        throw new Error('connection refused')
      }
    })
    await tick()
    expect(p.waits.slice(0, 2)).toEqual([1_000, 2_000])
    p.stop.abort()
    await p.done
  })
})

describe('the arguments', () => {
  it('has the sizes and situations of the measurement as its defaults', () => {
    expect(parseArgs([])).toMatchObject({ clients: [100, 300], scenarios: ['cold', 'restart'], waits: 'plain', classes: 12, phases: 29 })
  })
  it('takes lists and the wait rule', () => {
    expect(parseArgs(['--clients', '50', '--scenarios', 'restart', '--waits', 'spread'])).toMatchObject({ clients: [50], scenarios: ['restart'], waits: 'spread' })
  })
  it('refuses what it does not know', () => {
    expect(() => parseArgs(['--waits', 'quick'])).toThrow(UsageError)
    expect(() => parseArgs(['--scenarios', 'weekend'])).toThrow(UsageError)
    expect(() => parseArgs(['--nope'])).toThrow(UsageError)
  })
})

describe('the ingest probe: timing data must keep coming in while the crowd is served', () => {
  it('gives the count, the median, the 99th percentile and the slowest of the delays', () => {
    const delays = Array.from({ length: 100 }, (_, i) => i + 1)
    expect(latencies(delays)).toEqual({ count: 100, p50: 50, p99: 99, max: 100 })
  })

  it('has nothing to give when no probe was sent', () => {
    expect(latencies([])).toEqual({ count: 0, p50: null, p99: null, max: null })
  })

  it('reports the probes sent from the start of the situation, and those the service refused', () => {
    const r = createRecorder()
    r.probe(500, 3, 200) // before the situation: the idle baseline, not part of it
    r.probe(10_100, 40, 200)
    r.probe(10_300, 900, 200)
    r.probe(10_500, 5, 429)
    r.live('a', 12_000)
    const s = summarise(r.data(), { clients: 1, from: 10_000 })
    expect(s.ingest).toEqual({ count: 3, p50: 40, p99: 900, max: 900, refused: 1 })
    const idle = summarise(r.data(), { clients: 1, from: 0, until: 10_000 })
    expect(idle.ingest).toMatchObject({ count: 1, max: 3 })
  })

  it('is asked for with --probe', () => {
    expect(parseArgs([]).probe).toBe(false)
    expect(parseArgs(['--probe']).probe).toBe(true)
  })
})
