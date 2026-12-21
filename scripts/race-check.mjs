#!/usr/bin/env node
// Tier-4 check on a recording: the whole new line, the client open from before the replay starts (CONTRACTS section 8.4).
//   node scripts/race-check.mjs --live <url> --event <eventId> --state-dir <dir> [--late] [--self-test] [--headed]
//     [--sample <seconds>] [--tolerance <seconds>] [--settle <seconds>] [--timeout <minutes>] [--start-timeout <minutes>]
//
// Recipe in CLAUDE.md ("Check against a recording"). The live service runs in production mode on a temporary database with one
// provisioned event and serves the client build on its own origin; the c123-server dev environment replays the recording into it at
// SPEED with the same --state-dir. The script starts no child process and imports nothing from either server.
//
// The recording is 2026-04-18-jarni-so-odp (two-run races K1M, K1W, C1M, C1W, PZK). It lasts 174 min; at SPEED 15 the replay takes
// about 12 min, and a rider's running time (about 90 s of recording per run) is on the screen for several samples and moves between them.
//
//  1. Opens the event page of the still empty event and one more tab on the calendar, then waits for the replay (its state.json
//     appears in --state-dir). Neither tab is reloaded or navigated by address: the page tokens are checked before every later read.
//  2. While the replay runs: every --sample seconds (default 4) reads the on-course panel. Every rider shown must be in the on-site
//     /api/oncourse set of a moment within --tolerance seconds (default 15) of the sample, and some running time must have moved.
//     Samples taken before the bridge first reports pendingResources 0 (its initial push burst, #295) are not judged for membership.
//  3. When the player has ended, the bridge has nothing pending and asOfSeq of the live service has not moved for --settle seconds
//     (default 30): walks every day, class and round in the first tab by clicks, and compares each result table with the on-site
//     standings and each start list with the on-site attempts. The calendar tab must show the event under the group of the state
//     the event read serves (CONTRACTS section 8.3: live, or finished once every race is over). The event's state is logged before
//     the replay (it must be upcoming) and at every sample (it must be live at least once).
//  4. Opens a second, fresh tab on the event and requires the same tables.
// --late opens the first tab after the replay (steps 1 and 2 are skipped); it must pass too.
// --self-test drops one stream message on its way to the first tab: that tab must then differ from the on-site tables (a difference is
// reported) and the fresh tab must not. A Playwright route cannot deliver a Server-Sent Events body piece by piece, so the frame is
// dropped where the page receives it, by an init script of the first tab only.
//
// The expected cells are formatted here, by the script's own few lines, not by the client's view-model. Exit 0: no difference;
// 1: differences (printed); 2: usage or an unreachable address. A difference is never waived.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from '@playwright/test'
import { eventIsEmpty } from './event-empty.mjs'
import { expectedStartCell, startCellText } from './start-cell.mjs'

/** The speed the recording is replayed at; the script refuses another, so that two runs are comparable. */
const SPEED = 15
const MAX_PRINTED = Number(process.env.RACE_CHECK_MAX ?? 40)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (m) => console.log(m)

function usage(msg) {
  console.error(`race-check: ${msg}`)
  console.error('usage: node scripts/race-check.mjs --live <url> --event <eventId> --state-dir <dir> [--late] [--self-test] [--headed]')
  console.error('         [--sample <s>] [--tolerance <s>] [--settle <s>] [--timeout <min>] [--start-timeout <min>] [--drop <stream message type>]')
  process.exit(2)
}

function parseArgs(argv) {
  const o = { sample: 4, tolerance: 15, settle: 30, timeout: 40, startTimeout: 10, drop: 'entry.updated', late: false, selfTest: false, headed: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => (i + 1 < argv.length ? argv[++i] : usage(`${a} needs a value`))
    if (a === '--live') o.live = next().replace(/\/+$/, '')
    else if (a === '--event') o.event = next()
    else if (a === '--state-dir') o.stateDir = next()
    else if (a === '--sample') o.sample = Number(next())
    else if (a === '--tolerance') o.tolerance = Number(next())
    else if (a === '--settle') o.settle = Number(next())
    else if (a === '--timeout') o.timeout = Number(next())
    else if (a === '--start-timeout') o.startTimeout = Number(next())
    else if (a === '--drop') o.drop = next()
    else if (a === '--late') o.late = true
    else if (a === '--self-test') o.selfTest = true
    else if (a === '--headed') o.headed = true
    else usage(`unknown argument ${a}`)
  }
  if (!o.live || !o.event || !o.stateDir) usage('--live, --event and --state-dir are required')
  for (const k of ['sample', 'tolerance', 'settle', 'timeout', 'startTimeout']) if (!(o[k] > 0)) usage(`--${k} must be a positive number`)
  return o
}

// ---- reads ----------------------------------------------------------------------------------------------------------------------

async function get(base, p) {
  try {
    const res = await fetch(base + p)
    if (!res.ok) return { error: `${base}${p}: HTTP ${res.status}` }
    return { body: await res.json() }
  } catch (e) {
    return { error: `${base}${p}: ${e.message}` }
  }
}
async function need(base, p) {
  const r = await get(base, p)
  if (r.error) usage(r.error)
  return r.body
}

const problems = []
const fail = (part, msg) => problems.push(`${part}: ${msg}`)

// ---- what the on-site server holds, as the cells the client is expected to show ---------------------------------------------------

const MARK = { dns: 'DNS', dnf: 'DNF', dsq: 'DSQ', 'dsq-r': 'DSQ-R', dqb: 'DQB', cap: 'CAP', ral: 'RAL' }
const sec = (x) => x.toFixed(2)
const known = (o) => (o && o.state === 'known' ? o.value : null)

/** One run cell: the time (pair: with penalty), the penalty when above 0, or the mark. */
function runCell(result, pair) {
  if (!result) return { t: '', p: '' }
  if (result.kind === 'duration') return { t: sec(pair ? result.totalSeconds : result.runSeconds), p: result.penaltySeconds > 0 ? String(result.penaltySeconds) : '' }
  if (result.kind === 'no-result') return { t: MARK[result.status] ?? '', p: '' }
  return { t: '', p: '' }
}

async function loadOnsite(onsite) {
  const current = await need(onsite, '/api/events/current')
  const data = { classes: current.classes, phases: new Map(), standings: new Map(), names: new Map(), attempts: new Map() }
  for (const c of current.classes) {
    const id = encodeURIComponent(c.classId)
    for (const p of (await need(onsite, `/api/classes/${id}/phases`)).phases) data.phases.set(p.phaseId, p)
    data.standings.set(c.classId, (await need(onsite, `/api/classes/${id}/standings`)).standings)
    for (const e of (await need(onsite, `/api/classes/${id}/entries`)).entries) data.names.set(e.entryId, known(e.displayName) ?? '—')
  }
  for (const phaseId of data.phases.keys()) data.attempts.set(phaseId, (await need(onsite, `/api/phases/${encodeURIComponent(phaseId)}/attempts`)).attempts)
  return data
}

/** The rounds the page lists: a phase, the two runs of a pair as its second; no classification. */
function expectedRounds(data) {
  const phases = [...data.phases.values()]
  const named = new Set(phases.filter((p) => p.pair?.role === 'second' && p.pair.siblingPhaseId).map((p) => p.pair.siblingPhaseId))
  return phases.filter((p) => p.kind !== 'classification' && !(p.pair?.role === 'first' && named.has(p.phaseId))).map((p) => p.phaseId)
}

/** The rows of the result table of round `phaseId`, in the delivered order. */
function expectedResults(data, phaseId) {
  const phase = data.phases.get(phaseId)
  const all = data.standings.get(phase.classId).filter((s) => s.ageCategoryId === null)
  const second = phase.pair?.role === 'second' && phase.pair.siblingPhaseId !== null
  const standing =
    (second && all.find((s) => s.scope.kind === 'pair' && s.scope.secondPhaseId === phaseId)) ||
    all.find((s) => s.scope.kind === 'phase' && s.scope.phaseId === phaseId)
  if (!standing) return []
  const first = second ? all.find((s) => s.scope.kind === 'phase' && s.scope.phaseId === phase.pair.siblingPhaseId) : undefined
  return standing.entries.map((se) => {
    let runs
    let result
    if (phase.pair) {
      if (phase.pair.role === 'first') {
        runs = [runCell(se.result, true), { t: '', p: '' }]
        result = se.result.kind === 'duration' ? sec(se.result.totalSeconds) : '—'
      } else {
        runs = [runCell(first?.entries.find((x) => x.entryId === se.entryId)?.result, true), runCell(se.result, true)]
        result = se.pairTotalSeconds !== null && se.pairTotalSeconds !== undefined ? sec(se.pairTotalSeconds) : '—'
      }
    } else {
      runs = [runCell(se.result, false)]
      result = se.result.kind === 'duration' ? sec(se.result.totalSeconds) : '—'
    }
    const diff = se.behindSeconds === null ? '–' : se.behindSeconds === 0 ? sec(0) : `+${sec(se.behindSeconds)}`
    return { rank: se.rank !== null ? String(se.rank) : '·', bib: se.bib, name: data.names.get(se.entryId) ?? '—', runs, result, diff }
  })
}

const FIRST_STILL_ON = new Set(['scheduled', 'running', 'paused', 'postponed'])
const clock = new Intl.DateTimeFormat('cs-CZ', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Prague' })

/** The rows of the start list of round `phaseId`: the list of the run that is open or next, each row with the start of both runs for a linked pair. */
function expectedStartlist(data, phaseId) {
  const open = data.phases.get(phaseId)
  const first = open.pair?.role === 'second' ? data.phases.get(open.pair.siblingPhaseId) : undefined
  let listed = open
  if (first) {
    const begun = known(open.status) !== null && known(open.status) !== 'scheduled'
    const firstOn = known(first.status) === null || FIRST_STILL_ON.has(known(first.status))
    listed = begun ? open : firstOn ? first : open
  }
  const attempts = (data.attempts.get(listed.phaseId) ?? [])
    .map((a, i) => ({ a, i, order: known(a.startOrder) }))
    .sort((x, y) => (x.order ?? Infinity) - (y.order ?? Infinity) || x.i - y.i)
  return attempts.map(({ a, order }, i) => {
    const entryId = known(a.entry)?.entryId
    return {
      order: String(order ?? i + 1),
      bib: a.bib,
      name: entryId !== undefined ? (data.names.get(entryId) ?? '—') : '—',
      start: expectedStartCell(data, listed.phaseId, a.bib, (iso) => clock.format(new Date(iso))),
    }
  })
}

// ---- what a tab shows -------------------------------------------------------------------------------------------------------------

function readResults() {
  const cell = (td) => {
    const mark = td.querySelector('.csk-mark-badge')
    if (mark) return mark.textContent.trim()
    const v = td.querySelector('.csk-time-value')
    return v && v.dataset.state === 'known' ? v.textContent.trim() : ''
  }
  const pen = (td) => (td.querySelector('.csk-penalty-chip')?.textContent ?? '').trim()
  return [...document.querySelectorAll('table.csk-results-table__table tbody > tr.csk-results-table__row')].map((tr) => {
    const detail = tr.nextElementSibling?.classList.contains('csk-results-table__detail-row') ? tr.nextElementSibling : null
    const times = [...tr.querySelectorAll('td.csk-results-table__run-time')]
    const pens = [...tr.querySelectorAll('td.csk-results-table__run-pen')]
    const main = tr.querySelector('.csk-results-table__result-main .csk-time-value')
    const diff = tr.querySelector('td.csk-results-table__diff .csk-time-value')
    return {
      rank: tr.querySelector('.csk-rank-value__main')?.textContent.trim() ?? '',
      bib: detail?.querySelector('.csk-bib-badge')?.textContent.trim() ?? '?',
      name: tr.querySelector('.csk-athlete-name__name')?.textContent.trim() ?? '',
      runs: times.map((td, i) => ({ t: cell(td), p: pens[i] ? pen(pens[i]) : '' })),
      result: main && main.dataset.state === 'known' ? main.textContent.trim() : '—',
      diff: diff && diff.dataset.state === 'known' ? diff.textContent.trim() : '–',
    }
  })
}

function readStartlist() {
  return [...document.querySelectorAll('table.csk-table tbody > tr')].map((tr) => {
    const tds = tr.querySelectorAll('td')
    return {
      order: tds[0]?.textContent.trim() ?? '',
      bib: tr.querySelector('.csk-bib-badge')?.textContent.trim() ?? '',
      name: tr.querySelector('.csk-athlete-name__name')?.textContent.trim() ?? '',
      // the cell is reduced outside the page: nothing imported is available inside it
      leaves: tds.length > 0 ? [...tds[tds.length - 1].querySelectorAll('*')].filter((el) => el.children.length === 0).map((el) => el.textContent.trim()) : [],
      whole: tds[tds.length - 1]?.textContent.trim() ?? '',
    }
  })
}

function readOnCourse() {
  return [...document.querySelectorAll('.csk-oncourse-panel__item .csk-oncourse-rider')].map((el) => ({
    bib: el.querySelector('.csk-bib-badge')?.textContent.trim() ?? '?',
    name: el.querySelector('.csk-athlete-name__name')?.textContent.trim() ?? '',
    status: el.getAttribute('data-status') ?? '',
    time: el.querySelector('.csk-oncourse-rider__time')?.textContent.trim() ?? '',
  }))
}

const show = (r) => JSON.stringify(r)
/** Differences between two lists of rows, by position; a missing or extra row is told as such. */
function diffRows(label, expected, shown) {
  const out = []
  if (expected.length !== shown.length) out.push(`${label}: ${expected.length} rows expected, ${shown.length} shown`)
  for (let i = 0; i < Math.min(expected.length, shown.length); i++) {
    if (show(expected[i]) !== show(shown[i])) out.push(`${label}: row ${i + 1} expected ${show(expected[i])}, shown ${show(shown[i])}`)
  }
  for (let i = shown.length; i < expected.length; i++) out.push(`${label}: missing row ${i + 1} ${show(expected[i])}`)
  for (let i = expected.length; i < shown.length; i++) out.push(`${label}: extra row ${i + 1} ${show(shown[i])}`)
  return out
}

// ---- the walk: every day, class and round, by clicks only -------------------------------------------------------------------------

const racePhase = async (page) => {
  const m = /\/race\/([^/]+)$/.exec(await page.evaluate(() => location.hash))
  return m ? decodeURIComponent(m[1]) : null
}

async function settleTable(page) {
  let last = ''
  for (let i = 0; i < 30; i++) {
    const now = await page.locator('main').innerText()
    if (now === last) return
    last = now
    await sleep(100)
  }
}

async function ensureDetailed(page) {
  const toggle = page.locator('.csk-table-toolbar__detail--desktop input[role=switch]')
  if ((await toggle.count()) === 0) return
  if (!(await toggle.isChecked())) await page.locator('.csk-table-toolbar__detail--desktop label').click()
  await settleTable(page)
}

/** Clicks a radio of a group; one already selected is left by clicking another first, so that the page navigates. */
async function pick(group, i) {
  const radios = group.getByRole('radio')
  if ((await radios.nth(i).getAttribute('aria-checked')) === 'true' && (await radios.count()) > 1) {
    const other = i === 0 ? 1 : 0
    await radios.nth(other).click()
    await sleep(150)
  }
  await radios.nth(i).click()
}

async function walk(page, name, data, onsiteFail) {
  const t0 = Date.now()
  await page.evaluate(() => 1)
  log(`${name}: responsive after ${Date.now() - t0} ms`)
  try {
    return await walkAll(page, name, data, onsiteFail)
  } catch (e) {
    onsiteFail(`${name}: the walk stopped: ${e.message.split('\n')[0]}`)
    const text = await page.locator('body').innerText({ timeout: 5000 }).catch(() => '(unreadable)')
    log(`${name}: the page shows: ${text.replace(/\s+/g, ' ').slice(0, 400)}`)
    return 0
  }
}

async function walkAll(page, name, data, onsiteFail) {
  const visited = new Set()
  await page.getByRole('radiogroup', { name: 'Zobrazení dat' }).getByRole('radio', { name: 'Výsledky' }).click()
  await settleTable(page)
  const days = page.getByRole('radiogroup', { name: 'Den' })
  const dayCount = (await days.count()) > 0 ? await days.getByRole('radio').count() : 0
  const views = page.getByRole('radiogroup', { name: 'Zobrazení dat' })
  const visit = async (where) => {
    const phaseId = await racePhase(page)
    if (phaseId === null || !data.phases.has(phaseId)) return onsiteFail(`${where}: the page shows no race of the on-site server (address ${phaseId})`)
    await settleTable(page)
    await ensureDetailed(page)
    visited.add(phaseId)
    const results = await page.evaluate(readResults)
    const rd = diffRows(`${name} ${where} results ${phaseId}`, expectedResults(data, phaseId), results)
    await views.getByRole('radio', { name: 'Startovka' }).click()
    await settleTable(page)
    const start = (await page.evaluate(readStartlist)).map(({ leaves, whole, ...row }) => ({ ...row, start: startCellText(leaves, whole) }))
    const sd = diffRows(`${name} ${where} startlist ${phaseId}`, expectedStartlist(data, phaseId), start)
    await views.getByRole('radio', { name: 'Výsledky' }).click()
    for (const d of [...rd, ...sd]) onsiteFail(d)
    log(`${rd.length + sd.length === 0 ? 'ok  ' : 'DIFF'} ${name} ${where} ${phaseId}: ${results.length} result rows, ${start.length} start rows`)
  }
  for (let d = 0; d < Math.max(dayCount, 1); d++) {
    if (dayCount > 0) await pick(days, d)
    await sleep(150)
    const dayLabel = dayCount > 0 ? (await days.getByRole('radio').nth(d).innerText()).trim() : 'single day'
    const tabs = page.getByRole('tablist', { name: 'Třída' }).getByRole('tab')
    const tabCount = await tabs.count()
    for (let c = 0; c < Math.max(tabCount, 1); c++) {
      let classLabel = 'single class'
      if (tabCount > 0) {
        classLabel = (await tabs.nth(c).innerText()).trim()
        await tabs.nth(c).click()
        await sleep(150)
      }
      const rounds = page.getByRole('radiogroup', { name: 'Kolo' }).getByRole('radio')
      const roundCount = await rounds.count()
      if (roundCount === 0) await visit(`${dayLabel} / ${classLabel}`)
      for (let r = 0; r < roundCount; r++) {
        const roundLabel = (await rounds.nth(r).innerText()).trim()
        await rounds.nth(r).click()
        await sleep(150)
        await visit(`${dayLabel} / ${classLabel} / ${roundLabel}`)
      }
    }
  }
  for (const id of expectedRounds(data)) if (!visited.has(id)) onsiteFail(`${name}: round ${id} was not reached by the clicks`)
  for (const id of visited) if (!expectedRounds(data).includes(id)) onsiteFail(`${name}: reached ${id}, which is not a round of the on-site server`)
  return visited.size
}

// ---- main -----------------------------------------------------------------------------------------------------------------------

/** Drops the first stream frame of one type on its way into the page (the first tab of the self-test only). */
function dropOne(type) {
  const Native = window.EventSource
  window.__dropped = null
  window.EventSource = class extends Native {
    set onmessage(fn) {
      if (this.__w) this.removeEventListener('message', this.__w)
      this.__w = fn
        ? (ev) => {
            if (window.__dropped === null) {
              try {
                const m = JSON.parse(ev.data)
                if (m.type === type) {
                  window.__dropped = `${m.type} seq ${m.seq}`
                  return
                }
              } catch {
                /* not JSON: passed on */
              }
            }
            fn.call(this, ev)
          }
        : null
      if (this.__w) this.addEventListener('message', this.__w)
    }
    get onmessage() {
      return this.__w ?? null
    }
  }
}

async function main() {
  const o = parseArgs(process.argv.slice(2))
  const statePath = path.join(o.stateDir, 'state.json')
  const eventPath = `/public/events/${encodeURIComponent(o.event)}`
  log(`race-check: live ${o.live}, event ${o.event}, speed ${SPEED}${o.late ? ', first tab after the replay' : ''}${o.selfTest ? ', self-test' : ''}`)
  const start = await need(o.live, eventPath)
  if (!o.late) {
    if (fs.existsSync(statePath)) usage(`${statePath} exists: a replay is already running or was; use a fresh --state-dir`)
    if (!eventIsEmpty(start)) usage('the event is not empty: provision a fresh one')
  }

  const browser = await chromium.launch({ headless: !o.headed })
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 }, timezoneId: 'Europe/Prague', locale: 'cs-CZ' })
  const shots = []
  // A Content-Security-Policy violation in any page fails the run (security headers, #122): the browser's own event, forwarded to the
  // console by an init script, and any console error that names the policy.
  const cspViolations = []
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => console.error(`CSPV ${e.violatedDirective} ${e.blockedURI}`))
  })
  const eventUrl = `${o.live}/#/events/${encodeURIComponent(o.event)}`
  const open = async (url, drop) => {
    const page = await context.newPage()
    // Before goto, so that a violation during the page load counts too.
    page.on('console', (m) => {
      if (m.type() === 'error' && /^CSPV |content security policy/i.test(m.text())) cspViolations.push(m.text())
    })
    if (drop) await page.addInitScript(dropOne, o.selfTest ? o.drop : null)
    await page.goto(url)
    await page.evaluate(() => {
      window.__raceCheckToken = Math.random()
    })
    const token = await page.evaluate(() => window.__raceCheckToken)
    page.on('crash', () => crashes.push(url))
    let loads = 0
    page.on('load', () => loads++)
    return { page, token, loads: () => loads }
  }
  const intact = async (tab, name) => {
    const token = await tab.page.evaluate(() => window.__raceCheckToken).catch(() => null)
    if (token !== tab.token || tab.loads() > 0) fail(name, 'the page was reloaded or navigated by address during the run')
  }

  let first = null
  let calendar = null
  const crashes = []
  if (!o.late) {
    first = await open(eventUrl, o.selfTest)
    calendar = await open(`${o.live}/`, false)
    await first.page.locator('.csk-event-header__title').waitFor({ timeout: 15000 }).catch(() => fail('step 1', 'the event page did not show the event'))
    // The on-course view while the replay runs (a click, not a reload); the walk leaves it for the tables.
    await first.page.getByRole('radiogroup', { name: 'Zobrazení dat' }).getByRole('radio', { name: 'Na trati' }).click().catch(() => fail('step 1', 'the event page has no on-course view'))
    const before = await need(o.live, eventPath)
    log(`${before.status === 'upcoming' ? 'ok  ' : 'DIFF'} step 1: the event is ${before.status} before the replay (receiving ${before.receiving})`)
    if (before.status !== 'upcoming') fail('step 1', `the event is ${before.status} before the replay, not upcoming`)
    log('step 1: the event page and the calendar are open; start the replay now (dev-env with this --state-dir, speed ' + SPEED + ')')
  }

  // Wait for the dev environment (state.json written at its end), then for the player.
  const deadline = Date.now() + o.startTimeout * 60_000
  let state = null
  while (state === null) {
    try {
      const s = JSON.parse(fs.readFileSync(statePath, 'utf8'))
      if (s.server?.port && s.player?.controlPort) state = s
    } catch {
      /* not yet */
    }
    if (state === null) {
      if (Date.now() > deadline) usage(`no ${statePath} after ${o.startTimeout} min`)
      await sleep(1000)
    }
  }
  const onsite = `http://127.0.0.1:${state.server.port}`
  const player = `http://127.0.0.1:${state.player.controlPort}`
  const status0 = await need(player, '/status')
  if (status0.speed !== SPEED) usage(`the player runs at speed ${status0.speed}; this script runs at ${SPEED} (dev-env --speed ${SPEED})`)
  log(`replay running: on-site ${onsite}, player ${player}`)
  const replayStart = Date.now()

  // Step 2: the on-course panel against the on-site set, while the replay runs.
  const sampleProblems = []
  let moved = 0
  let samples = 0
  const statesSeen = new Set()
  const polls = []
  const classOfPhase = new Map()
  const names = new Map()
  const nameOf = async (a) => {
    const entryId = a.entry?.state === 'known' ? a.entry.value.entryId : null
    if (entryId === null) return '—'
    if (!names.has(entryId)) {
      if (!classOfPhase.has(a.phaseId)) {
        const cur = await get(onsite, '/api/events/current')
        for (const c of cur.body?.classes ?? []) for (const p of (await get(onsite, `/api/classes/${encodeURIComponent(c.classId)}/phases`)).body?.phases ?? []) classOfPhase.set(p.phaseId, c.classId)
      }
      const cid = classOfPhase.get(a.phaseId)
      if (cid) for (const e of (await get(onsite, `/api/classes/${encodeURIComponent(cid)}/entries`)).body?.entries ?? []) names.set(e.entryId, known(e.displayName) ?? '—')
    }
    return names.get(entryId) ?? '—'
  }
  // The bridge's first push burst (about 1180 resources, one request at a time; a full re-push measured 19.7 s in #295, ruled no
  // finding by package 3) delays everything behind it, the on-course set included, by more than the tolerance at this speed.
  // Membership is therefore judged only for samples taken after the bridge first reports pendingResources 0 (after it has
  // reported some); the earlier samples are counted and skipped. The tolerance is not widened and no rider is special-cased.
  let sawPending = false
  let drainedAt = null
  let skipped = 0
  let stopPolling = false
  const keysOf = (r) => Promise.all(r.attempts.map(async (a) => `${a.bib}|${await nameOf(a)}`))
  const poller = (async () => {
    while (!stopPolling) {
      const t = Date.now()
      const [a, b, src] = await Promise.all([get(onsite, '/api/oncourse'), get(o.live, `${eventPath}/oncourse`), get(onsite, '/api/sources')])
      const pending = src.body?.live?.pendingResources
      if (pending > 0) sawPending = true
      if (drainedAt === null && sawPending && pending === 0) drainedAt = Date.now()
      if (a.body) polls.push({ t, keys: new Set(await keysOf(a.body)), liveKeys: new Set(b.body ? await keysOf(b.body) : []) })
      if (polls.length > 1000) polls.shift()
      await sleep(300)
    }
  })()
  let previous = null
  const ended = async () => {
    const s = await get(player, '/status')
    if (s.error) usage(s.error)
    return s.body.state === 'stopped' && s.body.position >= s.body.duration
  }
  // A sample is judged once the polls cover --tolerance seconds on both sides of it: every rider shown must be in the on-site set
  // of some moment in that window. For a rider that is not, the message says when the on-site set last had it and whether the live
  // service's own set had it in the window (which side of the bridge the difference is on).
  const queue = []
  const judge = ({ n, t0, t1, riders }) => {
    if (drainedAt === null || t0 < drainedAt) {
      skipped++
      return
    }
    const win = polls.filter((p) => p.t >= t0 - o.tolerance * 1000 && p.t <= t1 + o.tolerance * 1000)
    const allowed = new Set(win.flatMap((p) => [...p.keys]))
    const inLive = new Set(win.flatMap((p) => [...p.liveKeys]))
    for (const r of riders) {
      const key = `${r.bib}|${r.name}`
      if (allowed.has(key)) continue
      const seen = polls.filter((p) => p.keys.has(key)).at(-1)
      sampleProblems.push(
        `sample ${n}: ${r.bib} ${r.name} (${r.status}) is not in the on-site on-course set within ${o.tolerance} s of the sample (on-site set last had it ${seen ? `${Math.round((t0 - seen.t) / 1000)} s before the sample` : 'never in the last polls'}; live set had it in the window: ${inLive.has(key) ? 'yes' : 'no'})`,
      )
      log(`  ${sampleProblems.at(-1)}`)
    }
  }
  if (first) {
    while (!(await ended())) {
      const t0 = Date.now()
      const riders = await first.page.evaluate(readOnCourse)
      const t1 = Date.now()
      samples++
      queue.push({ n: samples, t0, t1, riders })
      for (const r of riders) {
        const before = previous?.find((p) => p.bib === r.bib && p.name === r.name && p.status === 'running')
        if (r.status === 'running' && before && parseFloat(r.time) > parseFloat(before.time)) moved++
      }
      const ev = await get(o.live, eventPath)
      if (ev.body) statesSeen.add(ev.body.status)
      log(`sample ${samples} (read ${t1 - t0} ms) [event ${ev.body ? `${ev.body.status}, receiving ${ev.body.receiving}` : ev.error}]: ${riders.length ? riders.map((r) => `${r.bib} ${r.status} ${r.time}`).join(', ') : 'nobody on course'}`)
      previous = riders
      while (queue.length > 0 && Date.now() > queue[0].t1 + o.tolerance * 1000 + 1000) judge(queue.shift())
      await sleep(Math.max(0, o.sample * 1000 - (Date.now() - t1)))
    }
    await sleep(o.tolerance * 1000 + 1000)
    while (queue.length > 0) judge(queue.shift())
    log(drainedAt === null ? 'step 2: the bridge never reported pendingResources 0 after a burst: no sample judged' : `step 2: the bridge first drained ${Math.round((drainedAt - replayStart) / 1000)} s after the start of the replay; ${skipped} of ${samples} samples taken before it were not judged for membership`)
    if (drainedAt === null) fail('step 2', 'no drain of the bridge was seen, so no sample could be judged')
    for (const p of sampleProblems) fail('step 2', p)
    log(`${statesSeen.has('live') ? 'ok  ' : 'DIFF'} step 2: event states seen during the replay: ${[...statesSeen].join(', ') || 'none'}`)
    if (!statesSeen.has('live')) fail('step 2', 'the event was never live during the replay')
    if (samples === 0 || moved === 0) fail('step 2', `no running time moved between two samples (${samples} samples)`)
    log(`${sampleProblems.length === 0 && moved > 0 ? 'ok  ' : 'DIFF'} step 2: ${samples} samples, ${moved} running times moved, ${sampleProblems.length} riders outside the on-site set`)
  }
  stopPolling = true
  await poller

  // Wait for the end: nothing pending in the bridge, asOfSeq of live at rest, the recording ended.
  const settleDeadline = Date.now() + o.timeout * 60_000
  let lastSeq = null
  let stableSince = Date.now()
  for (;;) {
    const sources = await need(onsite, '/api/sources')
    const cur = await need(o.live, eventPath)
    const pending = sources.live?.pendingResources
    if (cur.asOfSeq !== lastSeq) {
      lastSeq = cur.asOfSeq
      stableSince = Date.now()
    }
    const quiet = (Date.now() - stableSince) / 1000
    const isEnded = await ended()
    if (pending === 0 && quiet >= o.settle && isEnded) break
    if (Date.now() > settleDeadline) {
      log(`FAIL: not settled after ${o.timeout} min (pendingResources ${pending}, asOfSeq ${cur.asOfSeq}, unchanged for ${Math.round(quiet)} s)`)
      process.exit(1)
    }
    log(`waiting: pendingResources ${pending}, live asOfSeq ${cur.asOfSeq}, unchanged for ${Math.round(quiet)} s of ${o.settle}${isEnded ? ', recording ended' : ', recording playing'}`)
    await sleep(5000)
  }
  log(`settled: live asOfSeq ${lastSeq}`)

  const data = await loadOnsite(onsite)
  if (data.classes.length === 0) usage('the on-site server has no classes: nothing replayed')
  if (o.late) {
    first = await open(eventUrl, o.selfTest)
    calendar = await open(`${o.live}/`, false)
  }

  // The calendar tab, right after the end: the event under the group of its stored state (CONTRACTS 8.3, 8.4).
  const after = await need(o.live, eventPath)
  const eventName = after.event?.name
  const group = { live: 'Probíhá živě', upcoming: 'Nadcházející', finished: 'Skončené', official: 'Skončené' }[after.status] ?? after.status
  const card = calendar.page.locator(`section[aria-label="${group}"]`).getByText(eventName ?? '', { exact: true })
  const onCalendar = await card.waitFor({ timeout: 90_000 }).then(() => true, () => false)
  await intact(calendar, 'calendar tab')
  log(`${onCalendar ? 'ok  ' : 'DIFF'} step 3: the event is ${after.status} after the replay; the calendar tab shows "${eventName}" under "${group}"`)
  if (!onCalendar) fail('step 3', `the calendar tab does not show "${eventName}" under "${group}" (not touched since it was opened)`)


  // Step 3: the first tab, every day, class and round; the calendar tab.
  const firstProblems = []
  const rounds = await walk(first.page, 'tab 1', data, (d) => firstProblems.push(d))
  let dropped = null
  if (o.selfTest) {
    dropped = await first.page.evaluate(() => window.__dropped)
    log(`self-test: dropped on its way to the first tab: ${dropped ?? 'nothing (no such frame arrived)'}`)
  }
  await intact(first, 'tab 1')
  log(`${firstProblems.length === 0 ? 'ok  ' : 'DIFF'} step 3: ${rounds} rounds walked in the first tab, ${firstProblems.length} differences`)
  if (!o.selfTest) for (const d of firstProblems) fail('step 3', d)

  // Step 4: a second, fresh tab.
  const fresh = await open(eventUrl, false)
  await fresh.page.locator('.csk-event-header__title').waitFor({ timeout: 15000 }).catch(() => fail('step 4', 'the fresh tab did not show the event'))
  const freshProblems = []
  const freshRounds = await walk(fresh.page, 'tab 3', data, (d) => freshProblems.push(d))
  log(`${freshProblems.length === 0 ? 'ok  ' : 'DIFF'} step 4: ${freshRounds} rounds walked in the fresh tab, ${freshProblems.length} differences`)
  for (const d of freshProblems) fail('step 4', d)

  log(`${cspViolations.length === 0 ? 'ok  ' : 'DIFF'} csp: ${cspViolations.length} Content-Security-Policy violations in the console`)
  for (const v of cspViolations.slice(0, MAX_PRINTED)) fail('csp', v)
  for (const c of crashes) fail('tabs', `a tab crashed: ${c}`)
  if (problems.length > 0 || o.selfTest) {
    const base = path.join(os.tmpdir(), `race-check-${Date.now()}`)
    for (const [name, tab] of [['first', first], ['calendar', calendar], ['fresh', fresh]]) {
      const file = `${base}-${name}.png`
      await tab.page.screenshot({ path: file }).then(() => shots.push(file), () => {})
    }
  }
  await browser.close()
  return o.selfTest ? finishSelfTest(firstProblems, dropped) : finish()
}

function finishSelfTest(firstProblems, dropped) {
  const shown = firstProblems.slice(0, MAX_PRINTED)
  log(`self-test: the first tab differs from the on-site tables in ${firstProblems.length} places`)
  for (const d of shown) log(`  ${d}`)
  if (firstProblems.length > MAX_PRINTED) log(`  ... ${firstProblems.length - MAX_PRINTED} more`)
  const freshOk = !problems.some((p) => p.startsWith('step 4'))
  // Only a frame that was really dropped can explain a difference of the first tab (review of #326, note 3).
  if (dropped === null) {
    log('FAIL: no stream frame was dropped, so the self-test proves nothing')
    process.exit(1)
  }
  if (firstProblems.length > 0 && freshOk) {
    log('PASS: the dropped frame was reported as a difference, and the fresh tab agrees with the on-site tables')
    process.exit(0)
  }
  log(firstProblems.length === 0 ? 'FAIL: the dropped frame was not reported as a difference' : 'FAIL: the fresh tab differs from the on-site tables')
  for (const p of problems.slice(0, MAX_PRINTED)) log(`  ${p}`)
  process.exit(1)
}

function finish() {
  if (problems.length === 0) {
    log('PASS: the client open from the start, a fresh tab and the on-site server agree')
    process.exit(0)
  }
  log(`FAIL: ${problems.length} differences`)
  for (const p of problems.slice(0, MAX_PRINTED)) log(`  ${p}`)
  if (problems.length > MAX_PRINTED) log(`  ... ${problems.length - MAX_PRINTED} more`)
  process.exit(1)
}

main().catch((e) => {
  console.error(`race-check: ${e.stack ?? e}`)
  process.exit(2)
})
