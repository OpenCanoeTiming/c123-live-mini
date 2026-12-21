#!/usr/bin/env node
// Loads one finished event onto a live service from its final Canoe123 XML (c123-live-mini#378, procedure in docs/RUNBOOK.md,
// "Load a finished event from its final XML").
//   node scripts/load-finished-event.mjs --xml <file> --live <url> (--key <eventKey> | --master <credential> --name <n> --organiser <o> [--start <date> --end <date>])
//     [--status finished|official] [--event-date <YYYY-MM-DD>] [--onsite-dir <dir>] [--settle <seconds>] [--timeout <minutes>] [--hold <seconds>]
// It starts the on-site process of ../c123-server on that file alone (--xml, --no-discovery, no TCP) with its bridge pointed at the service, waits until the
// bridge states nothing is left to send (GET /api/sources: live.pendingResources 0, something accepted, nothing new for --settle seconds), sets the event's
// state, stops the process and prints the event's public address and a summary. The credentials may be given as LIVE_KEY and LIVE_MASTER_KEY instead of flags.
// A fresh data directory per run; no process is left behind, also on failure; nothing is deleted on the service.
// Exit 0: loaded, nothing refused. 1: not loaded or something refused (printed). 2: usage.
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const POLL_MS = 1000

export class UsageError extends Error {}

export function parseArgs(argv, env = process.env) {
  const o = { status: 'finished', settle: 10, timeout: 30, hold: 0 }
  const flags = { '--xml': 'xml', '--live': 'live', '--key': 'key', '--master': 'master', '--name': 'name', '--organiser': 'organiser', '--start': 'start', '--end': 'end',
    '--status': 'status', '--event': 'event', '--event-date': 'eventDate', '--onsite-dir': 'onsiteDir', '--settle': 'settle', '--timeout': 'timeout', '--hold': 'hold' }
  for (let i = 0; i < argv.length; i++) {
    const field = flags[argv[i]]
    if (!field) throw new UsageError(`unknown argument ${argv[i]}`)
    if (i + 1 >= argv.length) throw new UsageError(`${argv[i]} needs a value`)
    o[field] = argv[++i]
  }
  o.key ??= env.LIVE_KEY
  o.master ??= env.LIVE_MASTER_KEY
  if (!o.xml) throw new UsageError('--xml is required')
  if (!o.live) throw new UsageError('--live is required')
  o.live = o.live.replace(/\/+$/, '')
  if (o.key && o.master) throw new UsageError('give either the event key or the master credential, not both')
  if (!o.key && !o.master) throw new UsageError('the event key (--key, LIVE_KEY) or the master credential (--master, LIVE_MASTER_KEY) is required')
  if (o.status !== 'finished' && o.status !== 'official') throw new UsageError('--status is finished or official')
  if (o.master && (!o.name || !o.organiser)) throw new UsageError('with the master credential, --name and --organiser are required to provision the event')
  if (Boolean(o.start) !== Boolean(o.end)) throw new UsageError('--start and --end come together')
  for (const k of ['settle', 'timeout', 'hold']) {
    o[k] = Number(o[k])
    if (!(o[k] >= 0) || (k !== 'hold' && !(o[k] > 0))) throw new UsageError(`--${k} must be a positive number`)
  }
  o.eventDate ??= o.start
  return o
}

// The on-site process on the file alone: no TCP source, no discovery, its own data directory, the bridge pointed at the service (c123-server#557).
export function buildOnsiteArgs({ xml, dataDir, liveUrl, key, eventDate }) {
  return ['--port', '0', '--data-dir', dataDir, '--xml', xml, '--xml-poll-seconds', '1', ...(eventDate ? ['--event-date', eventDate] : []), '--no-discovery', '--live-url', liveUrl, '--live-key', key]
}

async function json(res) {
  try { return await res.json() } catch { return null }
}

async function waitDelivered(o, handle, deps) {
  const url = `http://127.0.0.1:${handle.port}/api/sources`
  const deadline = deps.now() + o.timeout * 60_000
  let since = deps.now()
  let seenAccepted
  for (;;) {
    const res = await deps.fetch(url)
    const live = (await json(res))?.live
    if (!res.ok || !live) throw new Error(`the on-site process answered no bridge state (${url}: HTTP ${res.status})`)
    if (live.state === 'rejected') throw new Error(`the service rejected the push (bridge state rejected, ${live.lastError?.code ?? 'no code'}); check the address and the key`)
    const now = deps.now()
    if (live.pendingResources > 0 || live.lastAcceptedAt !== seenAccepted) since = now
    seenAccepted = live.lastAcceptedAt
    if (live.pendingResources === 0 && live.lastAcceptedAt !== null && live.state === 'connected' && now - since >= o.settle * 1000) return
    if (now >= deadline) throw new Error(`not delivered after ${o.timeout} min (pendingResources ${live.pendingResources}, state ${live.state}, last error ${live.lastError?.code ?? 'none'})`)
    await deps.sleep(POLL_MS)
  }
}

async function summarise(o, eventId, deps) {
  const get = async (path) => {
    const res = await deps.fetch(`${o.live}/public/events/${encodeURIComponent(eventId)}${path}`)
    if (!res.ok) throw new Error(`reading ${path || 'the event'} back: HTTP ${res.status}`)
    return res.json()
  }
  const event = await get('')
  let attempts = 0
  for (const p of event.phases) attempts += (await get(`/phases/${encodeURIComponent(p.phaseId)}/attempts`)).attempts.length
  return `pushed: ${event.classes.length} classes, ${event.phases.length} phases, ${attempts} attempts`
}

export async function run(o, deps) {
  const lines = []
  const say = (l) => { lines.push(l); deps.say?.(l) }
  let code = 0
  let handle
  let dataDir
  try {
    const headers = { 'Content-Type': 'application/json' }
    let key = o.key
    let eventId = o.event
    if (o.master) {
      const body = { organiserName: o.organiser, name: o.name, ...(o.start ? { details: { startDate: o.start, endDate: o.end } } : {}) }
      const res = await deps.fetch(`${o.live}/admin/v1/events`, { method: 'POST', headers: { ...headers, 'X-Master-Key': o.master }, body: JSON.stringify(body) })
      const made = await json(res)
      if (res.status !== 201) throw new Error(`provisioning the event: HTTP ${res.status}`)
      key = made.key.apiKey
      eventId = made.event.eventId
      say(`provisioned event ${eventId}`)
    }
    dataDir = await deps.makeDataDir()
    handle = await deps.start({ xml: o.xml, dataDir, liveUrl: o.live, key, eventDate: o.eventDate })
    say(`on-site process on http://127.0.0.1:${handle.port}`)
    await waitDelivered(o, handle, deps)
    if (o.hold > 0) await deps.sleep(o.hold * 1000)
    const refused = handle.refusals()
    if (refused.length === 0) {
      const res = await deps.fetch(`${o.live}/ingest/v2/event`, { method: 'PUT', headers: { ...headers, 'X-API-Key': key }, body: JSON.stringify({ status: o.status }) })
      const set = await json(res)
      if (!res.ok) throw new Error(`setting the event's state to ${o.status}: HTTP ${res.status}`)
      eventId ??= set?.event?.eventId
      say(`state: ${o.status}`)
    } else {
      say('state: not set, the load is not clean')
    }
    await handle.stop()
    handle = undefined
    if (eventId) {
      say(`address: ${o.live}/#/events/${eventId}`)
      say(await summarise(o, eventId, deps))
    }
    say(`${refused.length} refused`)
    for (const r of refused) say(`  refused: ${r.method} ${r.path} -> ${r.status} ${r.code ?? ''}`.trimEnd())
    if (refused.length > 0) code = 1
  } catch (e) {
    say(`FAILED: ${e.message}`)
    code = 1
  } finally {
    if (handle) await handle.stop().catch(() => {})
    if (dataDir && deps.removeDataDir) await deps.removeDataDir(dataDir).catch(() => {})
  }
  return { code, lines }
}

// ---- the real world --------------------------------------------------------------------------------------------------------------

function realDeps(o) {
  const onsiteDir = resolve(o.onsiteDir ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'c123-server'))
  let child
  const kill = () => { child?.kill('SIGKILL') }
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { kill(); process.exit(1) })
  process.on('exit', kill)
  return {
    say: (l) => console.log(l),
    fetch: (url, init) => fetch(url, init),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    makeDataDir: () => mkdtemp(join(tmpdir(), 'load-finished-event-')),
    removeDataDir: (dir) => rm(dir, { recursive: true, force: true }),
    start: (a) => new Promise((resolveStart, reject) => {
      child = spawn(process.execPath, ['--import', 'tsx', join(onsiteDir, 'src/onsite/main.ts'), ...buildOnsiteArgs(a)], { cwd: onsiteDir, stdio: ['ignore', 'pipe', 'pipe'] })
      const refusals = []
      let err = ''
      let out = ''
      let exited = false
      const timer = setTimeout(() => { kill(); reject(new Error('the on-site process printed no `listening <port>` line in 60 s')) }, 60_000)
      child.stderr.on('data', (d) => {
        err += d.toString()
        const lines = err.split('\n')
        err = lines.pop()
        for (const l of lines) {
          const m = /live-push-refused (\{.*\})/.exec(l)
          if (m) { try { refusals.push(JSON.parse(m[1])) } catch { /* not ours */ } }
        }
      })
      child.stdout.on('data', (d) => {
        out += d.toString()
        const m = /listening (\d+)/.exec(out)
        if (m) {
          clearTimeout(timer)
          out = ''
          resolveStart({
            port: Number(m[1]),
            refusals: () => refusals,
            stop: () => new Promise((done) => {
              if (exited) return done()
              const hard = setTimeout(kill, 10_000)
              child.once('exit', () => { clearTimeout(hard); done() })
              child.kill('SIGTERM')
            }),
          })
        }
      })
      child.on('exit', (c) => { exited = true; clearTimeout(timer); reject(new Error(`the on-site process exited with ${c} before it listened`)) })
    }),
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let o
  try {
    o = parseArgs(process.argv.slice(2))
  } catch (e) {
    console.error(`load-finished-event: ${e.message}`)
    console.error('usage: node scripts/load-finished-event.mjs --xml <file> --live <url> (--key <eventKey> | --master <credential> --name <n> --organiser <o> [--start <date> --end <date>]) [--status finished|official] [--event-date <date>] [--onsite-dir <dir>] [--settle <s>] [--timeout <min>] [--hold <s>]')
    process.exit(2)
  }
  const { code } = await run(o, realDeps(o))
  process.exit(code)
}
