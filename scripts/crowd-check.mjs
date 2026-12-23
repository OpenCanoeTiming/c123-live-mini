#!/usr/bin/env node
// Measures what a crowd behind ONE address does to the public site: N simulated pages (each does what a page does: opens the stream,
// reads the event and the on-course set, then what the open view shows, with no race in the address, then holds the stream)
// against a local service started by this script, in two situations: a cold start, and a service restart with every client connected.
//   node scripts/crowd-check.mjs [--clients 100,300] [--scenarios cold,restart] [--waits plain|spread] [--classes 12] [--phases 29]
//     [--down 3] [--timeout 240] [--race P0] [--json]
// --race names a Phase of the seeded event (P0 ...): the pages open on a deep link to it, as a phone does on a race day; without it no race is named.
// --waits plain is the client's wait rule without a random spread, spread is the client with it (the logic is in crowd-check-core.mjs).
// The service takes its limits from the environment as in production (PUBLIC_RATE_BURST, PUBLIC_RATE_PER_SECOND, STREAM_CAP_PER_ADDRESS,
// STREAM_CAP_TOTAL), so a different setting is tried by exporting it; one page load of the seeded event (12 classes, 29 Phases, nobody on course) is 16 reads.
// All clients come from 127.0.0.1, which is one address (TRUST_PROXY_HOPS is 0 here). Reported per situation: reads and streams refused
// with 429, the time until every client is live (also the first, the median and the 90th percentile), the peak reads in one second.
// Before a restart the service runs without a read limit so every client is connected first; it then restarts on the same database
// with the limits above after --down seconds. Run it only under the machine's lock; it stops what it started, also on failure.
// Exit 0: every client converged in every situation. 1: some did not within --timeout seconds. 2: usage.
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { setMaxListeners } from 'node:events'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { UsageError, createRecorder, parseArgs, runClient, summarise } from './crowd-check-core.mjs'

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

/** An event with `classes` classes and `phases` Phases: one page load is the event, the on-course set, a standing for each class, and the entries and Attempts of the round that opens. */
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
  return created.event.eventId
}

function abortableWait(ms, signal) {
  return new Promise((r) => {
    const done = () => { clearTimeout(t); signal.removeEventListener('abort', done); r() }
    const t = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}

async function untilLive(recorder, clients, from, deadline) {
  for (;;) {
    const ids = new Set(recorder.data().live.filter(([, at]) => at >= from).map(([id]) => id))
    if (ids.size >= clients || Date.now() >= deadline) return
    await sleep(250)
  }
}

async function scenario(name, clients, o, dir) {
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const dbPath = join(dir, `${name}-${clients}.db`)
  const recorder = createRecorder()
  const stop = new AbortController()
  setMaxListeners(0, stop.signal) // every simulated page hangs its own listeners on it
  const fetchOf = (path, init) => fetch(base + path, { ...init, headers: { accept: 'application/json' } })
  let service
  try {
    service = await startService({ port, dbPath, env: name === 'restart' ? UNLIMITED : {} })
    const eventId = await seed(base, o)
    const pages = Array.from({ length: clients }, (_, i) =>
      runClient({ id: `c${i}`, eventId, race: o.race, fetch: fetchOf, wait: abortableWait, rule: o.waits, random: Math.random, now: Date.now, record: recorder, signal: stop.signal }),
    )
    let from = Date.now()
    if (name === 'restart') {
      await untilLive(recorder, clients, from, Date.now() + o.timeout * 1000)
      if (new Set(recorder.data().live.map(([id]) => id)).size < clients) throw new Error('the clients did not all connect before the restart')
      await stopService(service)
      await sleep(o.down * 1000)
      service = await startService({ port, dbPath, env: {} })
      from = Date.now()
    }
    await untilLive(recorder, clients, from, from + o.timeout * 1000)
    const summary = summarise(recorder.data(), { clients, from })
    stop.abort()
    await Promise.allSettled(pages)
    return { scenario: name, clients, waits: o.waits, ...summary }
  } finally {
    stop.abort()
    if (service) await stopService(service)
  }
}

const seconds = (ms) => (ms === null ? 'never' : `${(ms / 1000).toFixed(1)} s`)

function table(results) {
  const lines = [
    '| situation | clients | refused reads | refused streams | live | all live after | median | 90th | peak reads/s |',
    '|---|---|---|---|---|---|---|---|---|',
  ]
  for (const r of results) {
    lines.push(`| ${r.scenario} (${r.waits}) | ${r.clients} | ${r.refusedReads} of ${r.reads} | ${r.refusedStreams} of ${r.refusedStreams + r.streamsOpened} | ${r.live} | ${seconds(r.allLiveAfterMs)} | ${seconds(r.medianLiveAfterMs)} | ${seconds(r.p90LiveAfterMs)} | ${r.peakReadsPerSecond} |`)
  }
  return lines.join('\n')
}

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
  const results = []
  try {
    for (const clients of o.clients) {
      for (const name of o.scenarios) {
        const r = await scenario(name, clients, o, dir)
        results.push(r)
        console.error(`crowd-check: ${name} ${clients} (${o.waits}): all live after ${seconds(r.allLiveAfterMs)}, ${r.refusedReads} reads refused`)
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  console.log(o.json ? JSON.stringify(results, null, 2) : table(results))
  process.exit(results.every((r) => r.allLiveAfterMs !== null) ? 0 : 1)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
