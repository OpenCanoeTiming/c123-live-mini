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

/** The reads of one handshake after the stream is open: the event first, then the rest, as the client does them. */
export function handshakeReads(eventId, event) {
  const base = `/public/events/${encodeURIComponent(eventId)}`
  const classIds = event.classes.map((c) => encodeURIComponent(c.classId))
  const phaseIds = event.phases.map((p) => encodeURIComponent(p.phaseId))
  return {
    first: base,
    rest: [
      ...classIds.map((id) => `${base}/classes/${id}/entries`),
      ...classIds.map((id) => `${base}/classes/${id}/standings`),
      ...phaseIds.map((id) => `${base}/phases/${id}/attempts`),
      `${base}/oncourse`,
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
  const reads = data.reads.filter(([at]) => at >= from)
  const streams = data.streams.filter(([at]) => at >= from)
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

/**
 * One page, as the client's transport does it (packages/client/src/transport/handshake.ts): open the stream; once it is open read the
 * event, then the rest together; a refused or failed read ends the attempt and the whole handshake is repeated after the wait of the
 * rule; a stream that ends or is refused is followed by one read of the event, whose 429 sets the wait. Live when every read answered.
 * Runs until `signal` aborts. `fetch(path, { signal })` answers like fetch; `wait(ms, signal)` resolves after ms.
 */
export async function runClient({ id, eventId, fetch, wait, rule, random, now, record, signal }) {
  let failures = 0
  const base = `/public/events/${encodeURIComponent(eventId)}`
  const read = async (path, attempt) => {
    try {
      const response = await fetch(path, { signal: attempt.signal })
      record.read(now(), response.status)
      return response
    } catch {
      return null
    }
  }
  const settle = async (retryAfter) => {
    const ms = waitAfterFailure(rule, { failures, retryAfter, random })
    failures += 1
    if (!signal.aborted) await wait(ms, signal)
  }
  while (!signal.aborted) {
    const attempt = new AbortController()
    const stop = () => attempt.abort()
    signal.addEventListener('abort', stop, { once: true })
    try {
      let stream = null
      try {
        stream = await fetch(`${base}/stream`, { signal: attempt.signal })
        record.stream(now(), stream.status)
      } catch {
        stream = null
      }
      if (signal.aborted) break
      if (stream === null || stream.status !== 200) {
        // The stream's error says nothing of its cause: the event read tells a refusal from a lost connection.
        const probe = await read(base, attempt)
        if (probe) await probe.text?.().catch(() => {})
        await settle(probe?.status === 429 ? retryAfterOf(probe) : undefined)
        continue
      }
      const reader = stream.body.getReader()
      const ended = (async () => {
        try {
          for (;;) if ((await reader.read()).done) return
        } catch {
          // an aborted or reset stream ends the same way
        }
      })()
      const hydrated = await (async () => {
        const first = await read(base, attempt)
        if (!first || first.status !== 200) return { retryAfter: first?.status === 429 ? retryAfterOf(first) : undefined }
        const event = await first.json()
        const answers = await Promise.all(handshakeReads(eventId, event).rest.map((path) => read(path, attempt)))
        let retryAfter
        let failed = false
        for (const r of answers) {
          if (r === null || r.status !== 200) failed = true
          if (r?.status === 429) {
            const asked = retryAfterOf(r)
            if (asked !== undefined) retryAfter = Math.max(retryAfter ?? 0, asked)
          }
          await r?.text?.().catch(() => {})
        }
        return failed ? { retryAfter } : null
      })()
      if (signal.aborted) break
      if (hydrated !== null) {
        attempt.abort()
        await settle(hydrated.retryAfter)
        continue
      }
      record.live(id, now())
      failures = 0
      await ended
      if (signal.aborted) break
      const probe = await read(base, attempt)
      if (probe) await probe.text?.().catch(() => {})
      await settle(probe?.status === 429 ? retryAfterOf(probe) : undefined)
    } finally {
      signal.removeEventListener('abort', stop)
      attempt.abort()
    }
  }
}

const SCENARIOS = ['cold', 'restart']

export function parseArgs(argv) {
  const o = { clients: [100, 300], scenarios: [...SCENARIOS], waits: 'plain', classes: 12, phases: 29, down: 3, timeout: 240, json: false, probe: false }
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
    else throw new UsageError(`unknown argument ${a}`)
  }
  if (o.clients.length === 0 || o.clients.some((n) => !(n >= 1))) throw new UsageError('--clients is a list of positive numbers')
  if (o.scenarios.length === 0 || o.scenarios.some((s) => !SCENARIOS.includes(s))) throw new UsageError(`--scenarios is a list of ${SCENARIOS.join(', ')}`)
  if (o.waits !== 'plain' && o.waits !== 'spread') throw new UsageError('--waits is plain or spread')
  for (const k of ['classes', 'phases', 'timeout']) if (!(o[k] >= 1)) throw new UsageError(`--${k} must be a positive number`)
  if (!(o.down >= 0)) throw new UsageError('--down must be zero or more seconds')
  return o
}
