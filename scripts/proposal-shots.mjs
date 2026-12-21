#!/usr/bin/env node
// Screenshots of the #158 proposal: reverse gates (?gates=a|b), colour of the second run (?run2=a|b), larger type on a phone (?type=1|2),
// each against today's site, phone 390x844 and desktop 1440x900, on a replayed two-run race. Local; the output is never committed.
//   node scripts/proposal-shots.mjs --live <url> --event <eventId> --out <dir> [--phase <second-run phaseId>] [--headed]
// The live service must serve a build of this branch (NODE_ENV=production) and hold a replayed race (CLAUDE.md "Check against a recording").
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'

function arg(name, required = true) {
  const i = process.argv.indexOf(`--${name}`)
  if (i < 0 || i + 1 >= process.argv.length) {
    if (required) {
      console.error('usage: node scripts/proposal-shots.mjs --live <url> --event <eventId> --out <dir> [--phase <phaseId>] [--headed]')
      process.exit(2)
    }
    return undefined
  }
  return process.argv[i + 1]
}
const live = arg('live').replace(/\/+$/, '')
const eventId = arg('event')
const out = arg('out')
const wanted = arg('phase', false)
const headed = process.argv.includes('--headed')
fs.mkdirSync(out, { recursive: true })

const get = async (p) => {
  const res = await fetch(live + p)
  if (!res.ok) throw new Error(`${p}: HTTP ${res.status}`)
  return res.json()
}

// ---- pick the race: a second run of a pair whose course has upstream gates, many boats penalised on them in both runs ---------------
const base = `/public/events/${encodeURIComponent(eventId)}`
const event = await get(base)
const gatesOf = new Map(event.courses.filter((c) => c.gates.state === 'known').map((c) => [c.courseId, c.gates.value]))
const hit = (a, up) => a?.gates.state === 'known' && a.gates.value.some((g) => up.has(g.number) && g.penalty > 0)
const timed = (a) => (a?.outcome.state === 'known' && a.outcome.value.kind === 'duration' ? a.outcome.value : null)
let best = null
for (const ph of event.phases) {
  if (ph.pair?.role !== 'second' || ph.courseId.state !== 'known') continue
  if (wanted && ph.phaseId !== wanted) continue
  const up = new Set((gatesOf.get(ph.courseId.value) ?? []).filter((g) => g.kind === 'upstream').map((g) => g.number))
  if (up.size === 0) continue
  const { attempts: a2 } = await get(`${base}/phases/${encodeURIComponent(ph.phaseId)}/attempts`)
  const { attempts: a1 } = await get(`${base}/phases/${encodeURIComponent(ph.pair.siblingPhaseId)}/attempts`)
  const both = a2.filter((a) => hit(a, up) && hit(a1.find((x) => x.bib === a.bib), up))
  if (!best || both.length > best.both.length) best = { ph, up, a1, a2, both }
}
if (!best) throw new Error('no second run with penalties on upstream gates in the event')
const { entries } = await get(`${base}/classes/${best.ph.classId}/entries`)
const byId = new Map(entries.map((e) => [e.entryId, e]))
const nameOf = (a) => byId.get(a.entry.state === 'known' ? a.entry.value.entryId : '')?.displayName.value ?? '?'
const pen = (a) => timed(a)?.penaltySeconds ?? 0
const pick = (list, score) => list.reduce((m, a) => (score(a) > score(m) ? a : m), list[0])
// B: the largest penalty; A: penalised on upstream gates in both runs, a three-digit penalty in the second if one has it, not B; C: the longest name
const B = pick(best.a2.filter((a) => timed(a)), pen)
const A = pick(best.both.filter((a) => a.bib !== B.bib), (a) => (pen(a) >= 100 ? 1000 : 0) + pen(a))
const C = pick(best.a2.filter((a) => timed(a)), (a) => nameOf(a).length)
const facts = {
  event: eventId,
  phase: best.ph.phaseId,
  class: best.ph.classId,
  boats: best.a2.length,
  upstreamGates: [...best.up],
  penalisedUpstreamInBothRuns: best.both.length,
  rowA: { bib: A.bib, name: nameOf(A), penalties: [pen(best.a1.find((x) => x.bib === A.bib)), pen(A)] },
  rowB: { bib: B.bib, name: nameOf(B), penalties: [pen(best.a1.find((x) => x.bib === B.bib)), pen(B)] },
  rowC: { bib: C.bib, name: nameOf(C), penalties: [pen(best.a1.find((x) => x.bib === C.bib)), pen(C)] },
}
console.log(JSON.stringify(facts))
fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2))

// ---- screens ---------------------------------------------------------------------------------------------------------------------
const SCREENS = { phone: { width: 390, height: 844 }, desktop: { width: 1440, height: 900 } }
const shots = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const url = (query) => `${live}/${query ? `?${query}` : ''}#/events/${encodeURIComponent(eventId)}/race/${encodeURIComponent(best.ph.phaseId)}`
const rowOf = (page, name) => page.locator('tr', { hasText: name }).first()

async function open(page, query, view) {
  await page.goto(url(query))
  await page.reload()
  await page.locator('tr', { hasText: facts.rowA.name }).first().waitFor({ timeout: 30000 })
  if (view === 'startlist') {
    await page.getByText('Startovka', { exact: true }).locator('visible=true').first().click()
    await page.locator('tr', { hasText: facts.rowA.name }).first().waitFor({ timeout: 30000 })
  }
  await sleep(600)
}
async function toRow(page, name, above = 130) {
  const row = rowOf(page, name)
  await row.evaluate((e, a) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - a), above)
  await sleep(300)
  return row
}
async function expand(page, name) {
  await rowOf(page, name).locator('[data-csk-row-toggle]').click()
  await sleep(600)
}
async function shot(page, point, variant, screen, name, caption) {
  const file = `${point}-${variant}-${screen}-${name}.png`
  await page.screenshot({ path: path.join(out, file) })
  shots.push({ point, variant, screen, name, file, caption })
}

const POINTS = [
  { point: 'gates', title: '1. Reverse gates', variants: [['today', ''], ['a', 'gates=a'], ['b', 'gates=b']] },
  { point: 'run2', title: '2. Second run', variants: [['today', ''], ['a', 'run2=a'], ['b', 'run2=b']] },
  { point: 'type', title: '3. Larger type on a phone', variants: [['today', ''], ['1', 'type=1'], ['2', 'type=2']], screens: ['phone'] },
]

const browser = await chromium.launch({ headless: !headed })
try {
  for (const { point, variants, screens } of POINTS) {
    for (const [screen, viewport] of Object.entries(SCREENS)) {
      if (screens && !screens.includes(screen)) continue
      for (const [variant, query] of variants) {
        const ctx = await browser.newContext({ viewport, locale: 'cs-CZ', reducedMotion: 'reduce' })
        const page = await ctx.newPage()
        const A = facts.rowA.name
        const B = facts.rowB.name
        const C = facts.rowC.name
        if (point === 'gates') {
          await open(page, query, 'results')
          await expand(page, A)
          await toRow(page, A)
          await shot(page, point, variant, screen, 'detail-a', `${A} (bib ${facts.rowA.bib}): penalties on upstream gates in both runs, expanded`)
          await expand(page, B)
          await toRow(page, B)
          await shot(page, point, variant, screen, 'detail-b', `${B} (bib ${facts.rowB.bib}): a long run of penalised gates (${facts.rowB.penalties[1]} s), expanded`)
        } else if (point === 'run2') {
          await open(page, query, 'results')
          await toRow(page, A, 360)
          await shot(page, point, variant, screen, 'list', 'Results of the round: first and second run side by side (desktop) or stacked (phone)')
          await expand(page, A)
          await toRow(page, A)
          await shot(page, point, variant, screen, 'detail', `Run detail of ${A}: the two run blocks`)
          await open(page, query, 'startlist')
          await toRow(page, A, 360)
          await shot(page, point, variant, screen, 'startlist', 'Start list of the round (start times of both runs)')
        } else {
          await open(page, query, 'results')
          await toRow(page, B, 300)
          await shot(page, point, variant, screen, 'list-penalty', `Results around ${B}: a three-digit penalty (${facts.rowB.penalties[1]} s) in a run`)
          await toRow(page, C, 300)
          await shot(page, point, variant, screen, 'list-name', `Results around ${C}: the longest name of the class`)
          await expand(page, C)
          await toRow(page, C, 120)
          await shot(page, point, variant, screen, 'detail', `Run detail of ${C}`)
          await open(page, query, 'startlist')
          await toRow(page, C, 300)
          await shot(page, point, variant, screen, 'startlist', `Start list around ${C}`)
        }
        await ctx.close()
        console.log(`done ${point} ${variant} ${screen}`)
      }
    }
  }
} finally {
  await browser.close()
}

// ---- index.html ------------------------------------------------------------------------------------------------------------------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
let html = `<!doctype html><meta charset="utf-8"><title>Proposal for #158</title>
<style>body{font:14px system-ui;margin:16px;background:#f4f5f7}h2{margin-top:36px}.row{display:flex;gap:12px;align-items:flex-start;margin-bottom:12px;flex-wrap:wrap}
figure{margin:0;background:#fff;padding:8px;border:1px solid #ccd}figure img{display:block}figcaption{margin-top:6px;max-width:420px}
.phone img{width:300px}.desktop img{width:640px}</style><h1>Proposal for #158 (c123-live-mini)</h1><pre>${esc(JSON.stringify(facts, null, 2))}</pre>`
for (const { point, title, variants } of POINTS) {
  html += `<h2>${esc(title)}</h2>`
  for (const screen of Object.keys(SCREENS)) {
    const names = [...new Set(shots.filter((s) => s.point === point && s.screen === screen).map((s) => s.name))]
    for (const name of names) {
      html += `<h3>${esc(screen)} - ${esc(name)}</h3><div class="row ${screen}">`
      for (const [variant] of variants) {
        const s = shots.find((x) => x.point === point && x.variant === variant && x.screen === screen && x.name === name)
        if (s) html += `<figure><img src="${s.file}"><figcaption><b>${esc(variant)}</b>: ${esc(s.caption)}</figcaption></figure>`
      }
      html += '</div>'
    }
  }
}
fs.writeFileSync(path.join(out, 'index.html'), html)
console.log(`${shots.length} screenshots, ${path.join(out, 'index.html')}`)
