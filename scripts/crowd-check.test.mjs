import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  RECONNECT_BACKOFF_MS, RETRY_AFTER_CAP_MS, createRecorder, firstReads, parseArgs, runClient, summarise, viewReads, waitAfterFailure, UsageError,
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
  const phase = (phaseId, classId, order, over = {}) => ({ phaseId, classId, kind: 'race', programmeOrder: { state: 'known', value: order }, pair: null, ...over })
  const event = {
    classes: [{ classId: 'K1M' }, { classId: 'C1W' }, { classId: 'X1', discipline: 'cross' }],
    phases: [phase('k1', 'K1M', 1), phase('c1', 'C1W', 2), phase('x1', 'X1', 3)],
  }
  const standing = (phaseId, asOf) => ({ scope: { kind: 'phase', phaseId }, asOf })

  it('is the event and the on-course set, together', () => {
    expect(firstReads('e1')).toEqual(['/public/events/e1', '/public/events/e1/oncourse'])
  })

  it('then, with nobody on course, the standings of every class that has a round, to tell which round opens', () => {
    const view = viewReads('e1', event, { attempts: [] })
    expect(view).toMatchObject({ deciding: true, classes: ['K1M', 'C1W'] })
    expect(view.paths).toEqual(['/public/events/e1/classes/K1M/standings', '/public/events/e1/classes/C1W/standings'])
  })

  it('opens the round whose standing changed last, and reads its class and its run', () => {
    const standings = { K1M: [standing('k1', '2026-09-19T10:00:00Z')], C1W: [standing('c1', '2026-09-19T11:00:00Z')] }
    const view = viewReads('e1', event, { attempts: [] }, standings)
    expect(view.deciding).toBe(false)
    expect(view.paths.sort()).toEqual(
      ['/public/events/e1/classes/C1W/entries', '/public/events/e1/classes/C1W/standings', '/public/events/e1/classes/K1M/standings', '/public/events/e1/phases/c1/attempts'].sort(),
    )
  })

  it('opens the first round when no class has a standing', () => {
    const view = viewReads('e1', event, { attempts: [] }, { K1M: [], C1W: [] })
    expect(view.paths).toContain('/public/events/e1/phases/k1/attempts')
  })

  it('with someone on course opens his round and reads the entries of his class, and no standings of other classes', () => {
    const view = viewReads('e1', event, { attempts: [{ phaseId: 'c1' }] })
    expect(view.deciding).toBe(false)
    expect(view.paths.sort()).toEqual(
      ['/public/events/e1/classes/C1W/entries', '/public/events/e1/classes/C1W/standings', '/public/events/e1/phases/c1/attempts'].sort(),
    )
  })

  it('for a deep link reads the class and the run it names, and no standing of another class, whoever is on course', () => {
    const view = viewReads('e1', event, { attempts: [] }, {}, 'c1')
    expect(view.deciding).toBe(false)
    expect(view.paths.sort()).toEqual(
      ['/public/events/e1/classes/C1W/entries', '/public/events/e1/classes/C1W/standings', '/public/events/e1/phases/c1/attempts'].sort(),
    )
    const course = viewReads('e1', event, { attempts: [{ phaseId: 'k1' }] }, {}, 'c1')
    expect(course.paths).toContain('/public/events/e1/classes/K1M/entries')
    expect(course.paths).toContain('/public/events/e1/phases/c1/attempts')
  })

  it('reads the first run of a pair with its second', () => {
    const pair = {
      classes: [{ classId: 'K1M' }],
      phases: [
        phase('r1', 'K1M', 1, { pair: { role: 'first', siblingPhaseId: 'r2' } }),
        phase('r2', 'K1M', 2, { pair: { role: 'second', siblingPhaseId: 'r1' } }),
      ],
    }
    const view = viewReads('e1', pair, { attempts: [{ phaseId: 'r1' }] })
    expect(view.paths.filter((p) => p.endsWith('/attempts')).sort()).toEqual(['/public/events/e1/phases/r1/attempts', '/public/events/e1/phases/r2/attempts'])
  })

  it('is a few reads for an event of 12 classes and 29 Phases when someone is on course, and 12 more when nobody is', () => {
    const big = {
      classes: Array.from({ length: 12 }, (_, i) => ({ classId: `C${i}` })),
      phases: Array.from({ length: 29 }, (_, i) => phase(`P${i}`, `C${i % 12}`, i)),
    }
    const onCourse = new Set([...firstReads('e1'), ...viewReads('e1', big, { attempts: [{ phaseId: 'P5' }] }).paths])
    expect(onCourse.size).toBe(2 + 3)
    const quiet = viewReads('e1', big, { attempts: [] })
    expect(quiet.deciding).toBe(true)
    const standings = Object.fromEntries(big.classes.map((c) => [c.classId, []]))
    const nobody = new Set([...firstReads('e1'), ...quiet.paths, ...viewReads('e1', big, { attempts: [] }, standings).paths])
    // the event, the on-course set, a standing for each class, then the entries and the Attempts of the first round
    expect(nobody.size).toBe(2 + 12 + 1 + 1)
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
    expect(p.calls.slice(1, 3).sort()).toEqual(['/public/events/e1', '/public/events/e1/oncourse'])
    // The event of the test has one class and one Phase, nobody on course: its standings, then its entries and Attempts.
    expect(p.calls).toHaveLength(1 + 2 + 1 + 2)
    expect(p.recorder.data().live).toEqual([['a', 0]])
    p.stop.abort()
    await p.done
  })

  it('on a deep link reads the event, the on-course set and the race it names, with no standing of other classes', async () => {
    const calls = []
    const stop = new AbortController()
    const fetch = async (url, init) => {
      calls.push(url)
      return url.endsWith('/stream') ? hold(init.signal) : { ...answer(200), json: async () => ({ classes: [{ classId: 'K1M' }], phases: [{ phaseId: 'p1', classId: 'K1M', kind: 'race' }] }) }
    }
    const done = runClient({ id: 'a', eventId: 'e1', race: 'p1', fetch, record: createRecorder(), rule: 'plain', random: () => 0, now: () => 0, signal: stop.signal, wait: async () => {} })
    await tick()
    expect(calls.slice(1).sort()).toEqual(
      ['/public/events/e1', '/public/events/e1/oncourse', '/public/events/e1/classes/K1M/entries', '/public/events/e1/classes/K1M/standings', '/public/events/e1/phases/p1/attempts'].sort(),
    )
    stop.abort()
    await done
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

describe('the arguments of a deep link', () => {
  it('takes the Phase the pages open on', () => {
    expect(parseArgs([]).race).toBeNull()
    expect(parseArgs(['--race', 'P0']).race).toBe('P0')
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
