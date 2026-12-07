#!/usr/bin/env node
// Tier-4 check: what the on-site server holds is what the live service serves (CONTRACTS section 8.4 against 7.1).
//   node scripts/live-check.mjs --onsite <url> --live <url> --event <eventId> [--settle <seconds>] [--timeout <minutes>]
//     [--player <control url>]
// Waits until the bridge reports nothing pending (SourceStatus.live.pendingResources 0) and asOfSeq of the live service has not
// moved for --settle seconds (default 30), with --player, the player's Control API (GET /status) also reports the end of the recording; then compares resource by resource. Exit 0: no difference; 1: differences (printed);
// 2: usage or an unreachable address. LIVE_CHECK_MAX (default 40) caps the printed differences. The on-site asOfSeq cannot serve as the quiet signal: its heartbeat (sources.updated, section
// 7.2) takes a sequence number every 10 s of its clock, so it moves while nothing else happens. Compared by the contract's rules:
// nullable bare fields of a Phase (8.3), only courses whose gates and splits are known (2.12), each Course whole with its layout,
// slots and captions (an on-site value that is not known equals live not-yet, 8.3), no `asOf` of a Standing. Imports nothing from either server; starts no child process.
const MAX_PRINTED = Number(process.env.LIVE_CHECK_MAX ?? 40)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function usage(msg) {
  console.error(`live-check: ${msg}`)
  console.error('usage: node scripts/live-check.mjs --onsite <url> --live <url> --event <eventId> [--settle <seconds>] [--timeout <minutes>] [--player <control url>]')
  process.exit(2)
}

function parseArgs(argv) {
  const o = { settle: 30, timeout: 60 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => (i + 1 < argv.length ? argv[++i] : usage(`${a} needs a value`))
    if (a === '--onsite') o.onsite = next()
    else if (a === '--live') o.live = next()
    else if (a === '--event') o.event = next()
    else if (a === '--settle') o.settle = Number(next())
    else if (a === '--timeout') o.timeout = Number(next())
    else if (a === '--player') o.player = next().replace(/\/+$/, '')
    else usage(`unknown argument ${a}`)
  }
  if (!o.onsite || !o.live || !o.event) usage('--onsite, --live and --event are required')
  if (!(o.settle > 0) || !(o.timeout > 0)) usage('--settle and --timeout must be positive numbers')
  o.onsite = o.onsite.replace(/\/+$/, '')
  o.live = o.live.replace(/\/+$/, '')
  return o
}

// ---- comparison -----------------------------------------------------------------------------------------------------------------

// An observation envelope is compared by `state`, `value` and `reason`; `source`, `observedAt`, `confidence` and `provisional`
// differ by rule for fields the bridge wraps itself.
const isEnvelope = (o) =>
  o !== null && typeof o === 'object' && !Array.isArray(o) && typeof o.state === 'string' &&
  ('observedAt' in o || 'value' in o || 'reason' in o || o.state === 'not-yet')

function normalise(v) {
  if (Array.isArray(v)) return v.map(normalise)
  if (v === null || typeof v !== 'object') return v
  if (isEnvelope(v)) {
    const out = { state: v.state }
    if ('value' in v) out.value = normalise(v.value)
    if ('reason' in v) out.reason = v.reason
    return out
  }
  const out = {}
  for (const k of Object.keys(v)) out[k] = normalise(v[k])
  return out
}

const show = (v) => (v === undefined ? '<absent>' : JSON.stringify(v))

// Differences between two JSON values as `path: onsite != live` lines.
function diff(a, b, path = '') {
  if (Object.is(a, b)) return []
  const aObj = a !== null && typeof a === 'object'
  const bObj = b !== null && typeof b === 'object'
  if (!aObj || !bObj || Array.isArray(a) !== Array.isArray(b)) return [`${path || '.'}: ${show(a)} != ${show(b)}`]
  if (Array.isArray(a)) {
    const out = []
    if (a.length !== b.length) out.push(`${path || '.'}: ${a.length} items != ${b.length} items`)
    for (let i = 0; i < Math.min(a.length, b.length); i++) out.push(...diff(a[i], b[i], `${path}[${i}]`))
    return out
  }
  const out = []
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const p = path ? `${path}.${k}` : k
    if (!(k in a)) out.push(`${p}: <absent> != ${show(b[k])}`)
    else if (!(k in b)) out.push(`${p}: ${show(a[k])} != <absent>`)
    else out.push(...diff(a[k], b[k], p))
  }
  return out
}

// CONTRACTS 8.3, bare values are wrapped by the store: the bridge sends null for every on-site state that is not `known`, and live
// serves it as unavailable/not-applicable. In these nullable body fields both sides count as "none" then; `known` must be equal.
const NULLABLE_PHASE_FIELDS = ['courseId', 'scheduledStart', 'programmeOrder', 'title']
const NONE = { state: 'none' }
const onsiteNullable = (o, keys) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, keys.includes(k) && v?.state !== 'known' ? NONE : v]))
const liveNullable = (o, keys) => Object.fromEntries(Object.entries(o).map(([k, v]) =>
  [k, keys.includes(k) && v?.state === 'unavailable' && v.reason === 'not-applicable' ? NONE : v]))

const COURSE_FIELDS = ['courseId', 'gates', 'sectorEndsAfterGate', 'splitsAfterGate', 'layout', 'slots', 'captions']
const COURSE_LAYOUT_FIELDS = ['layout', 'slots', 'captions']
const onsiteLayout = (o) => Object.fromEntries(COURSE_FIELDS.map((k) =>
  [k, COURSE_LAYOUT_FIELDS.includes(k) && o[k]?.state !== 'known' ? NONE : o[k]]))
const liveLayout = (o) => Object.fromEntries(COURSE_FIELDS.map((k) =>
  [k, COURSE_LAYOUT_FIELDS.includes(k) && o[k]?.state === 'not-yet' ? NONE : o[k]]))

const omit = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)))
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]))
const byId = (list, key) => new Map(list.map((x) => [x[key], x]))

// Compare two id-keyed collections: a missing item, an extra one or a different one is a difference.
function compareSets(label, onsite, live, key, view = (x) => x, liveView = view) {
  const out = []
  const a = byId(onsite, key)
  const b = byId(live, key)
  for (const id of a.keys()) if (!b.has(id)) out.push(`${label} ${id}: missing from live`)
  for (const id of b.keys()) if (!a.has(id)) out.push(`${label} ${id}: extra in live`)
  for (const [id, x] of a) if (b.has(id)) for (const d of diff(normalise(view(x)), normalise(liveView(b.get(id))))) out.push(`${label} ${id}: ${d}`)
  return out
}

// ---- reads ----------------------------------------------------------------------------------------------------------------------

async function get(base, path) {
  let res
  try {
    res = await fetch(base + path)
  } catch (e) {
    return { error: `${base}${path}: ${e.message}` }
  }
  if (!res.ok) return { error: `${base}${path}: HTTP ${res.status}` }
  return { body: await res.json() }
}

async function waitSettled(o) {
  const deadline = Date.now() + o.timeout * 60_000
  let lastSeq = null
  let stableSince = Date.now()
  for (;;) {
    const sources = await get(o.onsite, '/api/sources')
    const current = await get(o.live, `/public/events/${encodeURIComponent(o.event)}`)
    if (sources.error || current.error) usage(sources.error ?? current.error)
    const pending = sources.body.live?.pendingResources
    const seq = current.body.asOfSeq
    if (seq !== lastSeq) {
      lastSeq = seq
      stableSince = Date.now()
    }
    const quiet = (Date.now() - stableSince) / 1000
    let ended = true
    if (o.player) {
      const player = await get(o.player, '/status')
      if (player.error) usage(player.error)
      ended = player.body.state === 'stopped' && player.body.position >= player.body.duration
    }
    if (pending === 0 && quiet >= o.settle && ended) return { seq, pending }
    if (Date.now() > deadline) {
      console.log(`FAIL: not settled after ${o.timeout} min (pendingResources ${pending}, live asOfSeq ${seq}, unchanged for ${Math.round(quiet)} s)`)
      process.exit(1)
    }
    console.log(`waiting: pendingResources ${pending}, live asOfSeq ${seq}, unchanged for ${Math.round(quiet)} s of ${o.settle}${o.player ? (ended ? ', recording ended' : ', recording playing') : ''}`)
    await sleep(5000)
  }
}

async function main() {
  const o = parseArgs(process.argv.slice(2))
  console.log(`live-check: on-site ${o.onsite}, live ${o.live}, event ${o.event}`)
  const settled = await waitSettled(o)
  console.log(`settled: live asOfSeq ${settled.seq}, pendingResources ${settled.pending}`)

  const pub = (p) => get(o.live, `/public/events/${encodeURIComponent(o.event)}${p}`)
  const problems = []
  const section = (name, diffs) => {
    console.log(`${diffs.length === 0 ? 'ok  ' : 'DIFF'} ${name}${diffs.length ? ` (${diffs.length})` : ''}`)
    for (const d of diffs) problems.push(`${name}: ${d}`)
  }
  const need = (r) => {
    if (r.error) problems.push(r.error)
    return r.body
  }

  const current = need(await get(o.onsite, '/api/events/current'))
  const event = need(await pub(''))
  if (!current || !event) return finish(problems)

  if (current.classes.length === 0) {
    problems.push('the on-site server has no classes: wrong event or address, or nothing replayed')
    return finish(problems)
  }
  section('classes', compareSets('class', current.classes, event.classes, 'classId', (c) => omit(c, ['eventId'])))
  // The bridge pushes a course once its gates are known (CONTRACTS 2.12); one with any of gates, sectorEndsAfterGate, splitsAfterGate not known is not expected on live. Live having a
  // course on-site lacks still fails.
  const pushedCourses = current.courses.filter((c) =>
    ['gates', 'sectorEndsAfterGate', 'splitsAfterGate'].every((k) => c[k]?.state === 'known'))
  // The Course whole (CONTRACTS 2.12, 8.3): layout, slots and captions are pushed while on-site presents them known and left out
  // otherwise; live stores an absent one not-yet. A non-known on-site value equals live not-yet; known must be equal.
  section('courses', compareSets('course', pushedCourses, event.courses, 'courseId',
    (c) => onsiteLayout(pick(c, COURSE_FIELDS)), (c) => liveLayout(pick(c, COURSE_FIELDS))))

  const onsitePhases = []
  for (const c of current.classes) {
    const r = need(await get(o.onsite, `/api/classes/${encodeURIComponent(c.classId)}/phases`))
    if (r) onsitePhases.push(...r.phases)
  }
  section('phases', compareSets('phase', onsitePhases, event.phases, 'phaseId',
    (p) => onsiteNullable(omit(p, ['format']), NULLABLE_PHASE_FIELDS), (p) => liveNullable(omit(p, ['format']), NULLABLE_PHASE_FIELDS)))

  const entriesDiffs = []
  const standingsDiffs = []
  for (const c of current.classes) {
    const id = encodeURIComponent(c.classId)
    const a = need(await get(o.onsite, `/api/classes/${id}/entries`))
    const b = need(await pub(`/classes/${id}/entries`))
    if (a && b) {
      entriesDiffs.push(...compareSets(`entries ${c.classId}: entry`, a.entries, b.entries, 'entryId',
        (e) => ({ members: ((e.members.value ?? []).map((m) => pick(m, ['givenName', 'familyName', 'birthYear', 'externalId']))) })))
    }
    const sa = need(await get(o.onsite, `/api/classes/${id}/standings`))
    const sb = need(await pub(`/classes/${id}/standings`))
    if (sa && sb) {
      standingsDiffs.push(...compareSets(`standings ${c.classId}: standing`, sa.standings, sb.standings, 'standingKey', (s) => omit(s, ['anomalies', 'asOf'])))
    }
  }
  section('entries', entriesDiffs)
  section('standings', standingsDiffs)

  const attemptsDiffs = []
  let attemptCount = 0
  const phaseIds = new Set([...onsitePhases.map((p) => p.phaseId), ...(current.pendingPhaseIds ?? [])])
  for (const phaseId of phaseIds) {
    const id = encodeURIComponent(phaseId)
    const a = need(await get(o.onsite, `/api/phases/${id}/attempts`))
    const b = need(await pub(`/phases/${id}/attempts`))
    if (a && b) {
      attemptCount += a.attempts.length
      attemptsDiffs.push(...compareSets(`attempts ${phaseId}: attempt`, a.attempts, b.attempts, 'attemptId'))
    }
  }
  section(`attempts (${attemptCount} in ${phaseIds.size} phases)`, attemptsDiffs)

  const oa = need(await get(o.onsite, '/api/oncourse'))
  const ob = need(await pub('/oncourse'))
  if (oa && ob) {
    const ids = (r) => r.attempts.map((x) => x.attemptId)
    section(`oncourse (${oa.attempts.length} on course)`, [
      ...diff(ids(oa), ids(ob)).map((d) => `order ${d}`),
      ...compareSets('attempt', oa.attempts, ob.attempts, 'attemptId'),
    ])
  }
  return finish(problems)
}

function finish(problems) {
  if (problems.length === 0) {
    console.log('PASS: the public reads equal the on-site reads')
    process.exit(0)
  }
  console.log(`FAIL: ${problems.length} differences`)
  for (const p of problems.slice(0, MAX_PRINTED)) console.log(`  ${p}`)
  if (problems.length > MAX_PRINTED) console.log(`  ... ${problems.length - MAX_PRINTED} more`)
  process.exit(1)
}

main().catch((e) => {
  console.error(`live-check: ${e.stack ?? e}`)
  process.exit(2)
})
