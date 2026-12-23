// The logic of scripts/crowd-check.mjs without the load: the client's wait rules, what a page reads, one simulated page, and the numbers
// the check reports. Everything that touches time, the network or randomness is injected, so the unit tests run it in milliseconds.

export class UsageError extends Error {}

/** The client's reconnect steps (packages/client/src/view/livePolicy.ts) and the longest Retry-After it obeys (transport/handshake.ts); a test keeps them equal. */
export const RECONNECT_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000]
export const RETRY_AFTER_CAP_MS = 60_000

/**
 * How long a page waits before it repeats the handshake. `plain` is the client before a random spread: the backoff step, or the
 * Retry-After of a 429 when there is one. `spread` is the client with it: the step grows by a random share of itself, and a
 * Retry-After is never shortened, only extended by a random share of the step.
 */
export function waitAfterFailure(rule, { failures, retryAfter, random = Math.random }) {
  const step = RECONNECT_BACKOFF_MS[Math.min(failures, RECONNECT_BACKOFF_MS.length - 1)]
  const asked = retryAfter === undefined ? undefined : Math.min(RETRY_AFTER_CAP_MS, retryAfter * 1000)
  if (rule === 'plain') return asked ?? step
  return asked === undefined ? step + random() * step : asked + random() * step
}

/** What a page reads once the stream is open: the event and the on-course set, together. */
export function firstReads(eventId) {
  const base = `/public/events/${encodeURIComponent(eventId)}`
  return [base, `${base}/oncourse`]
}

const orderOf = (p) => (typeof p.programmeOrder?.value === 'number' && p.programmeOrder.state === 'known' ? p.programmeOrder.value : Infinity)

/** The Phases the page lists as rounds, in programme order (packages/client/src/view/navigation.ts): not a classification, not Kayak Cross, not a first run a second names. */
function listedPhases(event) {
  const phases = event.phases ?? []
  const cross = new Set((event.classes ?? []).filter((c) => c.discipline === 'cross').map((c) => c.classId))
  const named = new Set(phases.filter((p) => p.pair?.role === 'second' && p.pair.siblingPhaseId != null).map((p) => p.pair.siblingPhaseId))
  return phases
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.kind !== 'classification' && !cross.has(p.classId) && !(p.pair?.role === 'first' && named.has(p.phaseId)))
    .sort((a, b) => orderOf(a.p) - orderOf(b.p) || a.i - b.i)
    .map(({ p }) => p)
}

/** The round a Phase belongs to: itself when it is listed, else the second run that names it. */
function roundOf(event, phaseId) {
  const listed = listedPhases(event)
  if (listed.some((p) => p.phaseId === phaseId)) return phaseId
  return listed.find((p) => p.pair?.role === 'second' && p.pair.siblingPhaseId === phaseId)?.phaseId ?? null
}

/**
 * What the page reads after the event and the on-course set, as the client does for an address with no race in it
 * (packages/client/src/view/needs.ts): the entries of the class of everyone on course; the round of the first of them opens, or
 * else the round whose Standing changed last, which takes the standings of every class (`standings`: the bodies read so far, by
 * class), or else the first round. The open round needs its class's entries and standings and the Attempts of its runs.
 * `address`: the race a deep link names, which opens when it is a round of the event. `deciding`: the round cannot be told yet, and `classes` are the standings still to read for it.
 */
export function viewReads(eventId, event, onCourse, standings = {}, address = null) {
  const base = `/public/events/${encodeURIComponent(eventId)}`
  const id = encodeURIComponent
  const classOfPhase = (phaseId) => (event.phases ?? []).find((p) => p.phaseId === phaseId)?.classId
  const entries = new Set()
  let open = address === null ? null : roundOf(event, address)
  for (const a of onCourse.attempts ?? []) {
    const classId = classOfPhase(a.phaseId)
    if (classId !== undefined) entries.add(classId)
    open ??= roundOf(event, a.phaseId)
  }
  const wanted = new Set()
  let deciding = false
  if (open === null) {
    const classes = [...new Set(listedPhases(event).map((p) => p.classId))]
    for (const c of classes) wanted.add(c)
    deciding = classes.some((c) => standings[c] === undefined)
    if (!deciding) {
      const latest = classes
        .flatMap((c) => standings[c] ?? [])
        .sort((a, b) => Date.parse(b.asOf) - Date.parse(a.asOf))
      for (const s of latest) {
        open = roundOf(event, s.scope?.secondPhaseId ?? s.scope?.phaseId)
        if (open !== null) break
      }
      open ??= listedPhases(event)[0]?.phaseId ?? null
    }
  }
  const phase = open === null ? undefined : (event.phases ?? []).find((p) => p.phaseId === open)
  const attempts = new Set()
  if (phase) {
    entries.add(phase.classId)
    wanted.add(phase.classId)
    attempts.add(phase.phaseId)
    if (phase.pair?.role === 'second' && phase.pair.siblingPhaseId != null) attempts.add(phase.pair.siblingPhaseId)
  }
  return {
    deciding,
    classes: [...wanted],
    paths: [
      ...[...entries].map((c) => `${base}/classes/${id(c)}/entries`),
      ...[...wanted].map((c) => `${base}/classes/${id(c)}/standings`),
      ...[...attempts].map((p) => `${base}/phases/${id(p)}/attempts`),
    ],
  }
}

/** The count, median, 99th percentile and slowest of a list of delays. */
export function latencies(delays) {
  const sorted = [...delays].sort((a, b) => a - b)
  const at = (p) => (sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)])
  return { count: sorted.length, p50: at(0.5), p99: at(0.99), max: at(1) }
}

export function createRecorder() {
  const probes = []
  const reads = []
  const streams = []
  const live = []
  return {
    read: (at, status) => reads.push([at, status]),
    stream: (at, status) => streams.push([at, status]),
    live: (id, at) => live.push([id, at]),
    /** An ingest request sent while the crowd is served: when it was sent, how long it took, its status. */
    probe: (at, ms, status) => probes.push([at, ms, status]),
    data: () => ({ reads, streams, live, probes }),
  }
}

/** The three numbers of a situation, counted from `from`: refused, time until every client is live, peak reads in one second. */
export function summarise(data, { clients, from, until = Infinity }) {
  const sent = data.reads.filter(([at]) => at >= from)
  const streamsSent = data.streams.filter(([at]) => at >= from)
  // What got no answer (the network, or the page's own time limit) is counted apart: it is not a read the service served or refused.
  const reads = sent.filter(([, s]) => s !== 'network')
  const streams = streamsSent.filter(([, s]) => s !== 'network')
  const probes = (data.probes ?? []).filter(([at]) => at >= from && at < until)
  const perSecond = new Map()
  for (const [at] of reads) perSecond.set(Math.floor((at - from) / 1000), (perSecond.get(Math.floor((at - from) / 1000)) ?? 0) + 1)
  const firstLive = new Map()
  for (const [id, at] of data.live) if (at >= from && !firstLive.has(id)) firstLive.set(id, at)
  const times = [...firstLive.values()].map((at) => at - from).sort((a, b) => a - b)
  const percentile = (p) => (times.length === 0 ? null : times[Math.min(times.length - 1, Math.ceil(p * times.length) - 1)])
  return {
    reads: reads.length,
    refusedReads: reads.filter(([, s]) => s === 429).length,
    networkFailures: sent.length - reads.length + streamsSent.length - streams.length,
    streamsOpened: streams.filter(([, s]) => s === 200).length,
    refusedStreams: streams.filter(([, s]) => s === 429).length,
    peakReadsPerSecond: Math.max(0, ...perSecond.values()),
    live: firstLive.size,
    firstLiveAfterMs: times[0] ?? null,
    medianLiveAfterMs: percentile(0.5),
    p90LiveAfterMs: percentile(0.9),
    allLiveAfterMs: firstLive.size >= clients ? times[times.length - 1] : null,
    ingest: { ...latencies(probes.map(([, ms]) => ms)), refused: probes.filter(([, , status]) => status === 429).length },
  }
}

const retryAfterOf = (response) => {
  const v = response.headers?.get('retry-after')
  return v != null && /^\d+$/.test(v.trim()) ? Number(v.trim()) : undefined
}

/** The time limits of the client (packages/client/src/view/livePolicy.ts) and the calendar's re-read; a test keeps them equal. */
export const READ_LIMIT_MS = 20_000
export const PROBE_LIMIT_MS = 10_000
export const SILENCE_LIMIT_MS = 30_000
export const CALENDAR_PERIOD_MS = 60_000
export const CALENDAR_RETRY_AFTER_CAP_MS = 300_000
export const CALENDAR_REFUSED_SPREAD = 0.5

/**
 * One page, as the client does it (packages/client/src/transport/handshake.ts, live/useEventView.ts and live/useCalendarRefresh.ts): open
 * the stream; once it is open read the event and the on-course set together, then what the open view shows (`viewReads`), the standings
 * of every class first when the round cannot be told without them; a refused or failed read ends the attempt and the whole handshake is
 * repeated after the wait of the rule; a stream that ends or is refused is followed by one read of the event, whose 429 sets the wait; a stream that says
 * nothing for 30 s is lost. Every read has its time limit (20 s, the event read after a stream error 10 s). Alongside, the calendar is
 * read on open and every 60 s (after a refusal, with the rule's spread). Live when the first view is read.
 * Runs until `signal` aborts. `fetch(path, { signal })` answers like fetch; `wait(ms, signal)` resolves after ms; `timer(ms, signal)`
 * resolves true after ms and false when `signal` aborts first.
 */
export async function runClient({ id, eventId, race = null, fetch, wait, timer, rule, random, now, record, signal }) {
  let failures = 0
  // What the open view last asked for: a repeated handshake reads it with the event, as the client's does.
  let lastView = []
  const base = `/public/events/${encodeURIComponent(eventId)}`
  const read = async (path, attempt, limitMs = READ_LIMIT_MS) => {
    const own = new AbortController()
    const cancel = () => own.abort()
    attempt.signal.addEventListener('abort', cancel, { once: true })
    const over = new AbortController()
    const limit = timer(limitMs, over.signal).then((fired) => {
      if (fired) own.abort()
      return null
    })
    let response = null
    try {
      response = await Promise.race([fetch(path, { signal: own.signal }), limit])
    } catch {
      response = null
    } finally {
      over.abort()
      attempt.signal.removeEventListener('abort', cancel)
    }
    if (response) record.read(now(), response.status)
    else if (!attempt.signal.aborted) record.read(now(), 'network')
    return response
  }
  const settle = async (retryAfter) => {
    const ms = waitAfterFailure(rule, { failures, retryAfter, random })
    failures += 1
    if (!signal.aborted) await wait(ms, signal)
  }
  const drain = (response) => response?.text?.().catch(() => {})

  async function calendar() {
    while (!signal.aborted) {
      const response = await read('/public/events', { signal })
      await drain(response)
      let ms = CALENDAR_PERIOD_MS
      if (rule === 'spread' && response?.status === 429) {
        const asked = Math.min(CALENDAR_RETRY_AFTER_CAP_MS, (retryAfterOf(response) ?? 0) * 1000)
        ms = Math.max(CALENDAR_PERIOD_MS, asked) + random() * CALENDAR_PERIOD_MS * CALENDAR_REFUSED_SPREAD
      }
      if (!(await timer(ms, signal))) return
    }
  }

  async function handshakes() {
    while (!signal.aborted) {
      const attempt = new AbortController()
      const stop = () => attempt.abort()
      signal.addEventListener('abort', stop, { once: true })
      let silent = false
      let quiet = new AbortController()
      // The silence of the stream: every frame (the open, a heartbeat) starts the 30 s again.
      const arm = () => {
        quiet.abort()
        quiet = new AbortController()
        timer(SILENCE_LIMIT_MS, quiet.signal).then((fired) => {
          if (!fired) return
          silent = true
          attempt.abort()
        })
      }
      try {
        arm()
        let stream = null
        try {
          stream = await fetch(`${base}/stream`, { signal: attempt.signal })
          record.stream(now(), stream.status)
          arm()
        } catch {
          stream = null
          if (!attempt.signal.aborted) record.stream(now(), 'network')
        }
        if (signal.aborted) break
        if (stream === null || stream.status !== 200) {
          // The stream's error says nothing of its cause: the event read tells a refusal from a lost connection.
          const probe = await read(base, attempt, PROBE_LIMIT_MS)
          await drain(probe)
          await settle(probe?.status === 429 ? retryAfterOf(probe) : undefined)
          continue
        }
        const reader = stream.body.getReader()
        const ended = (async () => {
          try {
            for (;;) {
              if ((await reader.read()).done) return
              arm()
            }
          } catch {
            // an aborted or reset stream ends the same way
          }
        })()
        const hydrated = await (async () => {
          const asked = new Set()
          // The answers of a set of reads: `failed` when one did not answer 200, the longest Retry-After of the refused ones, the bodies.
          const together = async (paths) => {
            const fresh = paths.filter((path) => !asked.has(path))
            for (const path of fresh) asked.add(path)
            const answers = await Promise.all(fresh.map((path) => read(path, attempt)))
            let retryAfter
            let failed = false
            const bodies = {}
            for (const [i, r] of answers.entries()) {
              if (r === null || r.status !== 200) failed = true
              if (r?.status === 429) {
                const wait = retryAfterOf(r)
                if (wait !== undefined) retryAfter = Math.max(retryAfter ?? 0, wait)
              }
              if (r?.status === 200) bodies[fresh[i]] = await r.json().catch(() => ({}))
              else await drain(r)
            }
            return { failed, retryAfter, bodies }
          }
          const [eventPath, onCoursePath] = firstReads(eventId)
          const first = await together([eventPath, onCoursePath, ...lastView])
          if (first.failed) return { retryAfter: first.retryAfter }
          const event = first.bodies[eventPath] ?? {}
          const onCourse = first.bodies[onCoursePath] ?? {}
          const standings = {}
          for (;;) {
            const view = viewReads(eventId, event, onCourse, standings, race)
            const next = await together(view.paths)
            lastView = [...new Set([...lastView, ...view.paths])]
            if (next.failed) return { retryAfter: next.retryAfter }
            if (!view.deciding) return null
            // The standings read for the decision; the round can be told now.
            for (const path of view.paths) {
              const m = /\/classes\/([^/]+)\/standings$/.exec(path)
              if (m) standings[decodeURIComponent(m[1])] = next.bodies[path]?.standings ?? []
            }
          }
        })()
        if (signal.aborted) break
        if (hydrated !== null || silent) {
          attempt.abort()
          await settle(hydrated?.retryAfter)
          continue
        }
        record.live(id, now())
        failures = 0
        await ended
        if (signal.aborted) break
        if (silent) {
          await settle(undefined)
          continue
        }
        const probe = await read(base, attempt, PROBE_LIMIT_MS)
        await drain(probe)
        await settle(probe?.status === 429 ? retryAfterOf(probe) : undefined)
      } finally {
        signal.removeEventListener('abort', stop)
        quiet.abort()
        attempt.abort()
      }
    }
  }

  await Promise.all([handshakes(), calendar()])
}

/** The share of the time between two readings of /proc/stat (Linux) that no process used, in percent; null when no time passed. */
export function idlePercent(before, after) {
  const read = (text) => {
    const fields = text.split('\n')[0].trim().split(/\s+/).slice(1).map(Number)
    return { idle: fields[3] + (fields[4] ?? 0), total: fields.reduce((a, b) => a + b, 0) }
  }
  const a = read(before)
  const b = read(after)
  return b.total === a.total ? null : Math.round(((b.idle - a.idle) / (b.total - a.total)) * 100)
}

/**
 * Takes `sample()` (the idle percent of the machine just now) until it is at least `minIdle`, at most `tries` times; resolves with the
 * last idle, how many samples it took and whether the machine got quiet enough. A run that starts anyway shows its idle in the range.
 */
export async function untilIdle(sample, minIdle, tries) {
  let idle = null
  for (let samples = 1; samples <= tries; samples += 1) {
    idle = await sample()
    if (idle !== null && idle >= minIdle) return { idle, samples, reached: true }
  }
  return { idle, samples: tries, reached: false }
}

/** The time a restart took: the service down until it listened again, and of that its own start-up. */
export function restartTimes({ killedAt, spawnedAt, listeningAt }) {
  return { downMs: listeningAt - killedAt, startupMs: listeningAt - spawnedAt }
}

const rangeOf = (values) => {
  const numbers = values.filter((v) => typeof v === 'number')
  return numbers.length === 0 ? { min: null, max: null } : { min: Math.min(...numbers), max: Math.max(...numbers) }
}

/** The range of each number over the runs of one case, and how many runs had a client that never got live. */
export function aggregate(runs) {
  return {
    runs: runs.length,
    notConverged: runs.filter((r) => r.allLiveAfterMs === null).length,
    allLiveAfterMs: rangeOf(runs.map((r) => r.allLiveAfterMs)),
    medianLiveAfterMs: rangeOf(runs.map((r) => r.medianLiveAfterMs)),
    refusedReads: rangeOf(runs.map((r) => r.refusedReads)),
    networkFailures: rangeOf(runs.map((r) => r.networkFailures)),
    peakReadsPerSecond: rangeOf(runs.map((r) => r.peakReadsPerSecond)),
    serverCpuSeconds: rangeOf(runs.map((r) => r.serverCpuSeconds)),
    startIdlePercent: rangeOf(runs.map((r) => r.startIdlePercent)),
    ingestP50: rangeOf(runs.map((r) => r.ingest?.p50)),
    ingestP99: rangeOf(runs.map((r) => r.ingest?.p99)),
    ingestMax: rangeOf(runs.map((r) => r.ingest?.max)),
  }
}

const SCENARIOS = ['cold', 'restart']

export function parseArgs(argv) {
  const o = { clients: [100, 300], scenarios: [...SCENARIOS], waits: 'plain', classes: 12, phases: 29, down: 3, timeout: 240, json: false, probe: false, runs: 1, minIdle: 0, race: null }
  const list = (v) => v.split(',').map((x) => x.trim()).filter(Boolean)
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    const next = () => (i + 1 < argv.length ? argv[(i += 1)] : (() => { throw new UsageError(`${a} needs a value`) })())
    if (a === '--clients') o.clients = list(next()).map(Number)
    else if (a === '--scenarios') o.scenarios = list(next())
    else if (a === '--waits') o.waits = next()
    else if (a === '--classes') o.classes = Number(next())
    else if (a === '--phases') o.phases = Number(next())
    else if (a === '--down') o.down = Number(next())
    else if (a === '--timeout') o.timeout = Number(next())
    else if (a === '--json') o.json = true
    else if (a === '--probe') o.probe = true
    else if (a === '--runs') o.runs = Number(next())
    else if (a === '--race') o.race = next()
    else if (a === '--min-idle') o.minIdle = Number(next())
    else throw new UsageError(`unknown argument ${a}`)
  }
  if (o.clients.length === 0 || o.clients.some((n) => !(n >= 1))) throw new UsageError('--clients is a list of positive numbers')
  if (o.scenarios.length === 0 || o.scenarios.some((s) => !SCENARIOS.includes(s))) throw new UsageError(`--scenarios is a list of ${SCENARIOS.join(', ')}`)
  if (o.waits !== 'plain' && o.waits !== 'spread') throw new UsageError('--waits is plain or spread')
  for (const k of ['classes', 'phases', 'timeout']) if (!(o[k] >= 1)) throw new UsageError(`--${k} must be a positive number`)
  if (!(o.minIdle >= 0 && o.minIdle <= 100)) throw new UsageError('--min-idle is a percent from 0 to 100')
  if (!(o.runs >= 1)) throw new UsageError('--runs must be a positive number')
  if (!(o.down >= 0)) throw new UsageError('--down must be zero or more seconds')
  return o
}
