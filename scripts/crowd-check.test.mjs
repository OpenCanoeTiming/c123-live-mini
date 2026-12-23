import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  CALENDAR_PERIOD_MS, CALENDAR_REFUSED_SPREAD, CALENDAR_RETRY_AFTER_CAP_MS, PROBE_LIMIT_MS, READ_LIMIT_MS, RECONNECT_BACKOFF_MS, RETRY_AFTER_CAP_MS, SILENCE_LIMIT_MS, aggregate, createRecorder, idlePercent, untilIdle, latencies, restartTimes, firstReads, parseArgs, runClient, summarise, viewReads, waitAfterFailure, UsageError,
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

  it('takes the time limits and the calendar re-read from the client policy, so the simulated page waits as long as a real one', () => {
    const policy = readFileSync(new URL('../packages/client/src/view/livePolicy.ts', import.meta.url), 'utf8')
    const value = (name) => Number(new RegExp(`${name} = ([\\d_]+)`).exec(policy)[1].replace(/_/g, ''))
    expect(READ_LIMIT_MS).toBe(value('READ_TIMEOUT_MS'))
    expect(PROBE_LIMIT_MS).toBe(value('PROBE_TIMEOUT_MS'))
    expect(CALENDAR_PERIOD_MS).toBe(value('CALENDAR_REFRESH_MS'))
    expect(CALENDAR_RETRY_AFTER_CAP_MS).toBe(value('CALENDAR_RETRY_AFTER_CAP_MS'))
    expect(CALENDAR_REFUSED_SPREAD).toBe(0.5)
    expect(SILENCE_LIMIT_MS).toBe(2 * value('HEARTBEAT_INTERVAL_MS'))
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
  /** A stream that stays open and says nothing; `end()` closes it from the service's side. */
  const hold = (signal, ended) => ({
    status: 200,
    ok: true,
    headers: { get: () => null },
    body: {
      getReader: () => ({
        read: () =>
          new Promise((resolve, reject) => {
            ended.push(() => resolve({ done: true }))
            signal.addEventListener('abort', () => reject(new Error('aborted')))
          }),
        cancel: async () => {},
      }),
    },
  })
  const never = new Promise(() => {})
  const handshakeOf = (calls) => calls.filter((c) => c !== '/public/events')

  function page(script, { rule = 'plain', random = () => 0 } = {}) {
    const calls = []
    const waits = []
    const timers = []
    const ended = []
    const recorder = createRecorder()
    const stop = new AbortController()
    const fetch = async (url, init) => {
      calls.push(url)
      const response = script(url, calls)
      return response ?? (url.endsWith('/stream') ? hold(init.signal, ended) : answer(200))
    }
    // The page's own timers (the calendar's period, the time limits of reads, the silence of the stream) are fired by the test.
    const timer = (ms, signal) =>
      new Promise((resolve) => {
        timers.push({ ms, fire: () => resolve(true) })
        signal?.addEventListener('abort', () => resolve(false))
      })
    const done = runClient({
      id: 'a', eventId: 'e1', fetch, record: recorder, rule, random, now: () => 0, signal: stop.signal, timer,
      wait: async (ms) => { waits.push(ms) },
    })
    const timerOf = (ms) => timers.filter((t) => t.ms === ms).at(-1)
    const fireAll = (ms) => timers.filter((t) => t.ms === ms).forEach((t) => t.fire())
    const end = () => ended.splice(0).forEach((f) => f())
    return { calls, waits, timers, timerOf, fireAll, end, recorder, stop, done }
  }
  const tick = () => new Promise((r) => setTimeout(r, 20))
  const finish = async (p) => {
    p.stop.abort()
    await p.done
  }

  it('on a deep link reads the event, the on-course set and the race it names, with no standing of other classes', async () => {
    const calls = []
    const stop = new AbortController()
    const fetch = async (url, init) => {
      calls.push(url)
      return url.endsWith('/stream') ? hold(init.signal, []) : { ...answer(200), json: async () => ({ classes: [{ classId: 'K1M' }], phases: [{ phaseId: 'p1', classId: 'K1M', kind: 'race' }] }) }
    }
    const timer = (ms, signal) => new Promise((resolve) => signal?.addEventListener('abort', () => resolve(false)))
    const done = runClient({ id: 'a', eventId: 'e1', race: 'p1', fetch, record: createRecorder(), rule: 'plain', random: () => 0, now: () => 0, signal: stop.signal, timer, wait: async () => {} })
    await tick()
    expect(calls.filter((c) => c !== '/public/events' && !c.endsWith('/stream')).sort()).toEqual(
      ['/public/events/e1', '/public/events/e1/oncourse', '/public/events/e1/classes/K1M/entries', '/public/events/e1/classes/K1M/standings', '/public/events/e1/phases/p1/attempts'].sort(),
    )
    stop.abort()
    await done
  })

  it('opens the stream first, then reads, and is live when every read has answered', async () => {
    const p = page(() => undefined)
    await tick()
    const calls = handshakeOf(p.calls)
    expect(calls[0]).toBe('/public/events/e1/stream')
    expect(calls.slice(1, 3).sort()).toEqual(['/public/events/e1', '/public/events/e1/oncourse'])
    // The event of the test has one class and one Phase, nobody on course: its standings, then its entries and Attempts.
    expect(calls).toHaveLength(1 + 2 + 1 + 2)
    expect(p.recorder.data().live).toEqual([['a', 0]])
    await finish(p)
  })

  it('reads the calendar when the page opens and again every 60 s', async () => {
    const p = page(() => undefined)
    await tick()
    expect(p.calls.filter((c) => c === '/public/events')).toHaveLength(1)
    p.timerOf(60_000).fire()
    await tick()
    expect(p.calls.filter((c) => c === '/public/events')).toHaveLength(2)
    await finish(p)
  })

  it('waits the longer of its period and Retry-After after a refused calendar read, plus a random share of half a period, once the client spreads', async () => {
    const p = page((url) => (url === '/public/events' ? answer(429, '', { 'retry-after': '90' }) : undefined), { rule: 'spread', random: () => 0.5 })
    await tick()
    expect(p.timerOf(90_000 + 15_000)).toBeDefined()
    await finish(p)
  })

  it('keeps its period after a refused calendar read when the client does not spread', async () => {
    const p = page((url) => (url === '/public/events' ? answer(429, '', { 'retry-after': '90' }) : undefined))
    await tick()
    expect(p.timerOf(60_000)).toBeDefined()
    await finish(p)
  })

  it('a repeated handshake reads the event, the on-course set and the last view together, in one round, as the client does', async () => {
    let streams = 0
    const p = page((url) => {
      if (url.endsWith('/stream')) streams += 1
      if (streams === 2 && url === '/public/events/e1') return never
      if (!url.endsWith('/stream')) return { ...answer(200), json: async () => ({ classes: [{ classId: 'K1M' }], phases: [{ phaseId: 'p1', classId: 'K1M', kind: 'race' }] }) }
    })
    await tick()
    p.end()
    await tick()
    expect(streams).toBe(2)
    const second = p.calls.slice(p.calls.lastIndexOf('/public/events/e1/stream') + 1).filter((c) => c !== '/public/events')
    // The first read of the round does not answer, and every other read of it is already out.
    expect(second.sort()).toEqual(
      ['/public/events/e1', '/public/events/e1/oncourse', '/public/events/e1/classes/K1M/entries', '/public/events/e1/classes/K1M/standings', '/public/events/e1/phases/p1/attempts'].sort(),
    )
    p.stop.abort() // the read that does not answer ends nothing, so the page is not waited for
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
    await finish(p)
  })

  it('a refused stream is followed by one read of the event, which sets the wait', async () => {
    let first = true
    const p = page((url, calls) => {
      if (url.endsWith('/stream') && first) {
        first = false
        return answer(429, '', { 'retry-after': '1' })
      }
      if (url === '/public/events/e1' && handshakeOf(calls).length === 2) return answer(429, '', { 'retry-after': '5' })
    })
    await tick()
    expect(p.waits[0]).toBe(5_000)
    expect(p.recorder.data().streams.map((s) => s[1])).toEqual([429, 200])
    await finish(p)
  })

  it('the wait grows with each failure in a row, and starts again from the first step once the page was live', async () => {
    let down = 2
    const p = page((url) => {
      if (url.endsWith('/stream') && down > 0) {
        down -= 1
        throw new Error('connection refused')
      }
    })
    await tick()
    expect(p.waits).toEqual([1_000, 2_000])
    expect(p.recorder.data().live).toHaveLength(1)
    p.end() // the service closes the stream: a first failure again, not the third
    await tick()
    expect(p.waits).toEqual([1_000, 2_000, 1_000])
    await finish(p)
  })

  it('gives up a read that does not answer in 20 s and counts it as a failure of the network, then repeats the handshake', async () => {
    let silent = true
    const p = page((url) => {
      if (url.endsWith('/standings') && silent) {
        silent = false
        return never
      }
    })
    await tick()
    p.fireAll(20_000)
    await tick()
    expect(p.recorder.data().reads.filter(([, s]) => s === 'network')).toHaveLength(1)
    expect(p.waits).toEqual([1_000])
    expect(p.recorder.data().live).toHaveLength(1)
    await finish(p)
  })

  it('gives up the event read after a stream error in 10 s, and waits the ordinary step', async () => {
    let first = true
    const p = page((url) => {
      if (url.endsWith('/stream') && first) {
        first = false
        throw new Error('connection refused')
      }
      if (url === '/public/events/e1' && first === false && p.waits.length === 0 && handshakeOf(p.calls).length === 2) return never
    })
    await tick()
    p.timerOf(10_000).fire()
    await tick()
    expect(p.waits).toEqual([1_000])
    await finish(p)
  })

  it('counts a stream that says nothing for 30 s as lost, and repeats the handshake without a read of the event', async () => {
    const p = page(() => undefined)
    await tick()
    expect(p.recorder.data().live).toHaveLength(1)
    p.timerOf(30_000).fire()
    await tick()
    expect(p.waits).toEqual([1_000])
    expect(p.calls.filter((c) => c.endsWith('/stream'))).toHaveLength(2)
    await finish(p)
  })
})

describe('what is counted besides refusals', () => {
  it('counts reads and streams that got no answer apart from the refused ones, and leaves them out of the reads per second', () => {
    const r = createRecorder()
    r.read(100, 200)
    r.read(200, 'network')
    r.read(300, 429)
    r.stream(400, 'network')
    r.stream(500, 200)
    const s = summarise(r.data(), { clients: 1, from: 0 })
    expect(s).toMatchObject({ reads: 2, refusedReads: 1, networkFailures: 2, peakReadsPerSecond: 2 })
  })

  it('tells the time the service was down and its start-up apart', () => {
    expect(restartTimes({ killedAt: 1_000, spawnedAt: 4_000, listeningAt: 13_500 })).toEqual({ downMs: 12_500, startupMs: 9_500 })
  })

  it('gives the range of each number over the runs of one case, and how many runs did not converge', () => {
    const run = (all, refused, max) => ({ allLiveAfterMs: all, medianLiveAfterMs: 5_000, refusedReads: refused, networkFailures: 0, peakReadsPerSecond: 900, serverCpuSeconds: 10, live: 100,
      ingest: { p50: 5, p99: 50, max } })
    const a = aggregate([run(8_000, 0, 200), run(12_000, 3, 900), run(null, 70, 7_000)])
    expect(a).toMatchObject({ runs: 3, notConverged: 1, allLiveAfterMs: { min: 8_000, max: 12_000 }, refusedReads: { min: 0, max: 70 }, ingestMax: { min: 200, max: 7_000 } })
  })
})

describe('the idle time of the machine', () => {
  const stat = (user, system, idle, iowait) => `cpu  ${user} 0 ${system} ${idle} ${iowait} 0 0 0 0 0\ncpu0 1 0 1 1 0 0 0 0 0 0\nintr 5\n`

  it('is the share of the time between two samples of /proc/stat that no process used, waiting for input included', () => {
    expect(idlePercent(stat(100, 100, 800, 0), stat(150, 150, 900, 50))).toBe(60)
  })

  it('has nothing to say when no time passed between the samples', () => {
    expect(idlePercent(stat(1, 1, 1, 1), stat(1, 1, 1, 1))).toBeNull()
  })

  it('is given as a range over the runs of a case, so a run on a busy machine shows', () => {
    const run = (idle) => ({ allLiveAfterMs: 1_000, startIdlePercent: idle, ingest: {} })
    expect(aggregate([run(98), run(39), run(71)]).startIdlePercent).toEqual({ min: 39, max: 98 })
  })
})

describe('starting a run on a quiet machine', () => {
  const samples = (values) => {
    const list = [...values]
    return async () => list.shift()
  }

  it('takes samples until the machine is idle enough, and says how many it took', async () => {
    expect(await untilIdle(samples([10, 30, 70, 90]), 60, 10)).toEqual({ idle: 70, samples: 3, reached: true })
  })

  it('starts at once on a machine that is idle enough', async () => {
    expect(await untilIdle(samples([95]), 60, 10)).toEqual({ idle: 95, samples: 1, reached: true })
  })

  it('gives up after the samples it was allowed, and reports the last one, so the run shows its idle and counts as taken on a busy machine', async () => {
    expect(await untilIdle(samples([10, 20, 15]), 60, 3)).toEqual({ idle: 15, samples: 3, reached: false })
  })

  it('asks for no wait by default', () => {
    expect(parseArgs([]).minIdle).toBe(0)
    expect(parseArgs(['--min-idle', '60']).minIdle).toBe(60)
    expect(() => parseArgs(['--min-idle', '120'])).toThrow(UsageError)
  })
})

describe('the arguments', () => {
  it('takes the Phase the pages open on', () => {
    expect(parseArgs([]).race).toBeNull()
    expect(parseArgs(['--race', 'P0']).race).toBe('P0')
  })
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

  it('takes a number of runs of each case, one by default', () => {
    expect(parseArgs([]).runs).toBe(1)
    expect(parseArgs(['--runs', '3']).runs).toBe(3)
    expect(() => parseArgs(['--runs', '0'])).toThrow(UsageError)
  })

  it('is asked for with --probe', () => {
    expect(parseArgs([]).probe).toBe(false)
    expect(parseArgs(['--probe']).probe).toBe(true)
  })
})
