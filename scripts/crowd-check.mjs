#!/usr/bin/env node
// Measures what a crowd behind ONE address does to the public site: N simulated pages (each does what a page does: opens the stream,
// reads the event and the on-course set, then what the open view shows, then holds the stream)
// against a local service started by this script, in two situations: a cold start, and a service restart with every client connected.
//   node scripts/crowd-check.mjs [--clients 100,300] [--scenarios cold,restart] [--waits plain|spread] [--classes 12] [--phases 29]
//     [--race P0] [--down 3] [--timeout 240] [--runs 1] [--min-idle 0] [--probe] [--json]
// --waits plain is the client's wait rule without a random spread, spread is the client with it (the logic is in crowd-check-core.mjs).
// The service takes its limits from the environment as in production (PUBLIC_RATE_BURST, PUBLIC_RATE_PER_SECOND, STREAM_CAP_PER_ADDRESS,
// STREAM_CAP_TOTAL), so a different setting is tried by exporting it; one page load of the seeded event (12 classes, 29 Phases, nobody on course, no race named) is 16 reads.
// All clients come from 127.0.0.1, which is one address (TRUST_PROXY_HOPS is 0 here). Reported per situation: reads and streams refused
// with 429, the time until every client is live (also the first, the median and the 90th percentile), the peak reads in one second.
// --runs repeats each case and reports the range of every number: one run of the same case has taken 56 s and 186 s. A page opened on
// no race reads 2 + one standings read per class + 1 entries + 1 or 2 Attempts when nobody is on course (--race: 5), as the client does,
// and each page also reads the calendar on open and every 60 s, with the client's time limits (reads 20 s, 30 s of silence).
// --probe sends one idempotent ingest request every 200 ms (the event's first class, unchanged) and reports its delay during the
// situation and in the idle second before it, since reads and ingest share one synchronous SQLite connection.
// Before a restart the service runs without a read limit so every client is connected first; it then restarts on the same database
// with the limits above after --down seconds. Run it only under the machine's lock; it stops what it started, also on failure.
// Exit 0: every client converged in every situation. 1: some did not within --timeout seconds. 2: usage.
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { setMaxListeners } from 'node:events'
import { Worker } from 'node:worker_threads'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { UsageError, aggregate, createRecorder, idlePercent, parseArgs, restartTimes, runClient, summarise, untilIdle } from './crowd-check-core.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MASTER = 'crowd-check-master'
const UNLIMITED = { PUBLIC_RATE_BURST: '100000000', PUBLIC_RATE_PER_SECOND: '100000000', STREAM_CAP_PER_ADDRESS: '100000', STREAM_CAP_TOTAL: '100000' }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const children = new Set()
const stopAll = () => {
  for (const c of children) {
    try { process.kill(-c.pid, 'SIGKILL') } catch { /* already gone */ }
  }
  children.clear()
}
process.on('exit', stopAll)
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopAll(); process.exit(130) })

function freePort() {
  return new Promise((resolvePort, reject) => {
    const s = createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => resolvePort(port))
    })
  })
}

/** Starts the service on `port` and database `dbPath`; resolves when it says it is listening. */
function startService({ port, dbPath, env }) {
  return new Promise((resolveStart, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: join(ROOT, 'packages/server'),
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PORT: String(port), DATABASE_PATH: dbPath, MASTER_PASSWORDS: MASTER, TRUST_PROXY_HOPS: '0', NODE_ENV: 'test', ...env },
    })
    children.add(child)
    let ready = false
    child.stdout.on('data', (chunk) => {
      if (!ready && String(chunk).includes('Server running')) {
        ready = true
        resolveStart(child)
      }
    })
    let errors = ''
    child.stderr.on('data', (chunk) => { if (!ready) errors += chunk }) // drained: the request log would fill the pipe
    child.once('exit', (code) => {
      children.delete(child)
      if (!ready) reject(new Error(`the service exited before it listened (code ${code}): ${errors.trim().split('\n').slice(-3).join(' | ')}`))
    })
  })
}

const stopService = (child) =>
  new Promise((resolveStop) => {
    if (child.exitCode !== null) return resolveStop()
    child.once('exit', () => resolveStop())
    try { process.kill(-child.pid, 'SIGKILL') } catch { resolveStop() }
  })

async function call(base, method, path, headers, body) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${await res.text()}`)
  return res.json()
}

/** An event with `classes` classes and `phases` Phases, so a page of it reads the event, the on-course set, a standing for each class and the entries and Attempts of the round that opens. */
async function seed(base, { classes, phases }) {
  const created = await call(base, 'POST', '/admin/v1/events', { 'x-master-key': MASTER }, { organiserName: 'Crowd Check', name: 'Crowd check' })
  const key = { 'x-api-key': created.key.apiKey }
  for (let i = 0; i < classes; i += 1) {
    await call(base, 'PUT', `/ingest/v2/classes/C${i}`, key, { code: `C${i}`, name: `Class ${i}`, discipline: 'slalom', ageCategories: [] })
  }
  for (let i = 0; i < phases; i += 1) {
    await call(base, 'PUT', `/ingest/v2/phases/P${i}`, key, {
      classId: `C${i % classes}`, kind: 'race', stage: 'run', scoringKind: 'duration', pair: null, heats: false, date: '2026-09-19',
      courseId: null, scheduledStart: null, programmeOrder: i, title: null, status: 'scheduled',
    })
  }
  return { eventId: created.event.eventId, key: created.key.apiKey }
}

/** Starts the ingest probe on its own thread; its answers go to `recorder`. Returns what stops it. */
function probeIngest(base, key, recorder) {
  const worker = new Worker(new URL('./crowd-probe-worker.mjs', import.meta.url), { workerData: { base, key } })
  worker.on('message', ([at, ms, status]) => recorder.probe(at, ms, status))
  return () => worker.terminate()
}

/** Resolves true after `ms`, and false when `signal` aborts first. */
function abortableTimer(ms, signal) {
  return new Promise((r) => {
    if (signal.aborted) return r(false)
    const done = (elapsed) => { clearTimeout(t); signal.removeEventListener('abort', onAbort); r(elapsed) }
    const onAbort = () => done(false)
    const t = setTimeout(() => done(true), ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}
const abortableWait = async (ms, signal) => { await abortableTimer(ms, signal) }

async function untilLive(recorder, clients, from, deadline) {
  for (;;) {
    const ids = new Set(recorder.data().live.filter(([, at]) => at >= from).map(([id]) => id))
    if (ids.size >= clients || Date.now() >= deadline) return
    await sleep(250)
  }
}

async function scenario(name, clients, o, dir, run) {
  // How idle the machine was just before this run (2 s of /proc/stat); with --min-idle the run waits, by sampling again, for a quiet machine.
  const sampleIdle = async () => {
    const before = await readFile('/proc/stat', 'utf8')
    await sleep(2_000)
    return idlePercent(before, await readFile('/proc/stat', 'utf8'))
  }
  const { idle: startIdlePercent } = await untilIdle(sampleIdle, o.minIdle, o.minIdle > 0 ? 90 : 1)
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const dbPath = join(dir, `${name}-${clients}-${run}.db`)
  const recorder = createRecorder()
  const stop = new AbortController()
  setMaxListeners(0, stop.signal) // every simulated page hangs its own listeners on it
  const fetchOf = (path, init) => fetch(base + path, { ...init, headers: { accept: 'application/json' } })
  let service
  let restart = null
  let stopProbe = () => {}
  try {
    service = await startService({ port, dbPath, env: name === 'restart' ? UNLIMITED : {} })
    const { eventId, key } = await seed(base, o)
    if (o.probe) {
      stopProbe = probeIngest(base, key, recorder)
      await sleep(1_500) // the idle baseline
    }
    const started = Date.now()
    const pages = Array.from({ length: clients }, (_, i) =>
      runClient({ id: `c${i}`, eventId, race: o.race, fetch: fetchOf, wait: abortableWait, timer: abortableTimer, rule: o.waits, random: Math.random, now: Date.now, record: recorder, signal: stop.signal }),
    )
    let from = started
    if (name === 'restart') {
      // Connecting before the restart runs without a read limit and is not what is measured: it gets time enough on a busy machine.
      await untilLive(recorder, clients, from, Date.now() + Math.max(o.timeout, 240) * 1000)
      if (new Set(recorder.data().live.map(([id]) => id)).size < clients) throw new Error('the clients did not all connect before the restart')
      const killedAt = Date.now()
      await stopService(service)
      await sleep(o.down * 1000)
      const spawnedAt = Date.now()
      service = await startService({ port, dbPath, env: {} })
      from = Date.now()
      restart = restartTimes({ killedAt, spawnedAt, listeningAt: from })
    }
    const cpuBefore = await cpuSeconds(service.pid)
    await untilLive(recorder, clients, from, from + o.timeout * 1000)
    const cpuAfter = await cpuSeconds(service.pid)
    const serverCpuSeconds = cpuBefore === null || cpuAfter === null ? null : Number((cpuAfter - cpuBefore).toFixed(1))
    const summary = summarise(recorder.data(), { clients, from })
    const idle = summarise(recorder.data(), { clients, from: 0, until: started }).ingest
    stop.abort()
    await Promise.allSettled(pages)
    return { scenario: name, clients, waits: o.waits, ...summary, idleIngest: idle, serverCpuSeconds, restart, startIdlePercent }
  } finally {
    stop.abort()
    await stopProbe()
    if (service) await stopService(service)
  }
}

/** CPU seconds the process has used so far (Linux), to say how much of the situation the service itself took. */
async function cpuSeconds(pid) {
  try {
    const fields = (await readFile(`/proc/${pid}/stat`, 'utf8')).split(') ')[1].split(' ')
    return (Number(fields[11]) + Number(fields[12])) / 100
  } catch {
    return null
  }
}

const seconds = (ms) => (ms === null ? 'never' : `${(ms / 1000).toFixed(1)} s`)
const span = (r, fmt) => (r.min === null ? '-' : r.min === r.max ? fmt(r.min) : `${fmt(r.min)} to ${fmt(r.max)}`)
const plain = (v) => String(v)
const msOf = (v) => `${v} ms`

/** One row per case; with several runs each number is the range over them. */
function table(cases, o) {
  const probed = cases.some((c) => c.runs.some((r) => r.ingest?.count > 0))
  const lines = [
    `| situation | clients | runs | not converged | all live after | median | refused reads | no answer | peak reads/s | server CPU | idle at start |${probed ? ' ingest delay p50 / p99 / max |' : ''} service down / start-up |`,
    `|---|---|---|---|---|---|---|---|---|---|---|${probed ? '---|' : ''}---|`,
  ]
  for (const c of cases) {
    const g = c.range
    const down = c.runs.map((r) => r.restart).filter(Boolean)
    const downText = down.length === 0 ? '-' : `${span(rangeOfNumbers(down.map((d) => d.downMs)), seconds)} / ${span(rangeOfNumbers(down.map((d) => d.startupMs)), seconds)}`
    lines.push(
      `| ${c.scenario} (${c.waits}) | ${c.clients} | ${g.runs} | ${g.notConverged} | ${span(g.allLiveAfterMs, seconds)} | ${span(g.medianLiveAfterMs, seconds)} | ${span(g.refusedReads, plain)} | ${span(g.networkFailures, plain)} | ${span(g.peakReadsPerSecond, plain)} | ${span(g.serverCpuSeconds, (v) => `${v} s`)} | ${span(g.startIdlePercent, (v) => `${v} %`)} |` +
        (probed ? ` ${span(g.ingestP50, msOf)} / ${span(g.ingestP99, msOf)} / ${span(g.ingestMax, msOf)} |` : '') +
        ` ${downText} |`,
    )
  }
  return lines.join('\n')
}

const rangeOfNumbers = (values) => ({ min: Math.min(...values), max: Math.max(...values) })

async function main() {
  let o
  try {
    o = parseArgs(process.argv.slice(2))
  } catch (e) {
    if (!(e instanceof UsageError)) throw e
    console.error(`crowd-check: ${e.message}`)
    process.exit(2)
  }
  const dir = await mkdtemp(join(tmpdir(), 'crowd-check-'))
  const cases = []
  try {
    for (const clients of o.clients) {
      for (const name of o.scenarios) {
        const runs = []
        for (let run = 1; run <= o.runs; run += 1) {
          const r = await scenario(name, clients, o, dir, run)
          runs.push(r)
          console.error(`crowd-check: ${name} ${clients} (${o.waits}) run ${run}: all live after ${seconds(r.allLiveAfterMs)}, ${r.refusedReads} reads refused`)
        }
        cases.push({ scenario: name, clients, waits: o.waits, classes: o.classes, phases: o.phases, runs, range: aggregate(runs) })
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  console.log(o.json ? JSON.stringify(cases, null, 2) : table(cases, o))
  process.exit(cases.every((c) => c.range.notConverged === 0) ? 0 : 1)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
