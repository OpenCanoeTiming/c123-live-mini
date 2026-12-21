#!/usr/bin/env node
// Screenshots of the club filter proposal (#373 for #151): every variant (?variant=a|b|c), phone and desktop, results and start list,
// filter off and on, with the category filter, a big class and a club with one athlete. Local; the output is never committed.
//   node scripts/proposal-shots.mjs --live <url> --event <eventId> --out <dir> [--headed]
// The live service must serve a build of this branch and hold a replayed race (CLAUDE.md "Check against a recording").
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'

function arg(name, required = true) {
  const i = process.argv.indexOf(`--${name}`)
  if (i < 0 || i + 1 >= process.argv.length) {
    if (required) {
      console.error('usage: node scripts/proposal-shots.mjs --live <url> --event <eventId> --out <dir> [--headed]')
      process.exit(2)
    }
    return undefined
  }
  return process.argv[i + 1]
}
const live = arg('live').replace(/\/+$/, '')
const eventId = arg('event')
const out = arg('out')
const headed = process.argv.includes('--headed')
fs.mkdirSync(out, { recursive: true })

const known = (o) => (o && o.state === 'known' ? o.value : null)
const get = async (p) => {
  const res = await fetch(live + p)
  if (!res.ok) throw new Error(`${p}: HTTP ${res.status}`)
  return res.json()
}

// ---- pick the data: the class nearest to 60 rows, a club with several athletes in it, a club with one -------------------------------------
const base = `/public/events/${encodeURIComponent(eventId)}`
const event = await get(base)
let best = null
for (const c of event.classes) {
  const { standings } = await get(`${base}/classes/${c.classId}/standings`)
  for (const s of standings) {
    if (s.ageCategoryId !== null) continue
    const phaseId = s.scope.kind === 'pair' ? s.scope.secondPhaseId : s.scope.phaseId
    if (!best || Math.abs(s.entries.length - 60) < Math.abs(best.rows - 60)) best = { classId: c.classId, phaseId, rows: s.entries.length, standing: s, cls: c }
  }
}
if (!best) throw new Error('no standing with results in the event')
const { entries } = await get(`${base}/classes/${best.classId}/entries`)
const byId = new Map(entries.map((e) => [e.entryId, e]))
const clubOf = (id) => known(byId.get(id)?.club)
const catOf = (id) => known(byId.get(id)?.ageCategoryId)
const count = new Map()
for (const se of best.standing.entries) {
  const c = clubOf(se.entryId)
  if (c) count.set(c, (count.get(c) ?? 0) + 1)
}
const ranked = [...count].sort((a, b) => b[1] - a[1])
const multi = ranked[0][0]
// a club with one athlete: the one in the lowest category count, so its row is somewhere in the middle of the list
const singles = ranked.filter(([, n]) => n === 1).map(([c]) => c)
const single = singles[Math.floor(singles.length / 2)]
// the category with the most athletes of the multi club
const catCount = new Map()
for (const se of best.standing.entries) if (clubOf(se.entryId) === multi) catCount.set(catOf(se.entryId), (catCount.get(catOf(se.entryId)) ?? 0) + 1)
const catId = [...catCount].filter(([c]) => c).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
const catName = known(best.cls.ageCategories)?.find((c) => c.ageCategoryId === catId)?.name ?? catId
const facts = { class: known(best.cls.name), classId: best.classId, phaseId: best.phaseId, rows: best.rows, clubs: count.size, multi: [multi, count.get(multi)], single, category: [catId, catName] }
console.log(JSON.stringify(facts))
fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2))

// ---- screens ---------------------------------------------------------------------------------------------------------------------
const SCREENS = { phone: { width: 390, height: 844 }, desktop: { width: 1440, height: 900 } }
const shots = []
const url = (variant) => `${live}/?variant=${variant}#/events/${encodeURIComponent(eventId)}/race/${encodeURIComponent(best.phaseId)}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const exact = (s) => new RegExp(`^\\s*${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`)

async function shot(page, variant, screen, name, caption) {
  await sleep(400)
  const file = `${variant}-${screen}-${name}.png`
  await page.screenshot({ path: path.join(out, file) })
  shots.push({ variant, screen, name, file, caption })
}

async function showView(page, view) {
  await page.getByText(view, { exact: true }).locator('visible=true').first().click()
  await sleep(500)
}

/** Open a menu pill by its label and take an item. */
async function pickFromPill(page, pill, item) {
  await page.getByRole('button', { name: pill }).first().click()
  await page.getByText(item, { exact: true }).locator('visible=true').last().click()
}

async function chooseClub(page, variant, screen, club, view) {
  if (variant === 'a' || (variant === 'c' && screen === 'desktop')) {
    await pickFromPill(page, /^Klub/, club)
  } else if (variant === 'b') {
    const sel = view === 'startlist' ? '.csk-athlete-name__secondary' : '.csk-results-table__club-inline, .csk-results-table__club:not(th)'
    await page.locator(sel).filter({ hasText: exact(club) }).locator('visible=true').first().click()
  } else {
    await page.getByRole('button', { name: /^Filtr/ }).first().click()
    await page.getByLabel('Klub').selectOption(club)
    await sleep(300)
    await page.getByRole('button', { name: 'Hotovo' }).click()
  }
  await sleep(500)
}

async function chooseCategory(page, variant, screen, name) {
  if (variant === 'c' && screen === 'phone') {
    await page.getByRole('button', { name: /^Filtr/ }).first().click()
    await page.getByLabel('Kategorie').selectOption({ label: name })
    await sleep(300)
    await page.getByRole('button', { name: 'Hotovo' }).click()
  } else {
    await pickFromPill(page, /^Kategorie/, name)
  }
  await sleep(500)
}

async function clearAll(page, variant, screen) {
  await page.reload()
  await page.waitForSelector('table, [role=table]', { timeout: 30000 })
}

const browser = await chromium.launch({ headless: !headed })
try {
  for (const variant of ['a', 'b', 'c']) {
    for (const [screen, viewport] of Object.entries(SCREENS)) {
      const ctx = await browser.newContext({ viewport, locale: 'cs-CZ', reducedMotion: 'reduce' })
      const page = await ctx.newPage()
      const open = async () => {
        await page.goto(url(variant))
        await page.reload()
        await page.waitForSelector('table, [role=table]', { timeout: 30000 })
        await sleep(800)
      }
      const label = `${variant} ${screen}`
      await open()
      await shot(page, variant, screen, 'results-off', `Results of ${facts.class}, ${best.rows} rows, no club filter`)

      // the menu / the way in
      if (variant === 'a' || (variant === 'c' && screen === 'desktop')) {
        await page.getByRole('button', { name: /^Klub/ }).first().click()
        await shot(page, variant, screen, 'results-menu', 'Club menu open: the clubs present, sorted')
        await page.keyboard.press('Escape')
      } else if (variant === 'c') {
        await page.getByRole('button', { name: /^Filtr/ }).first().click()
        await shot(page, variant, screen, 'results-menu', 'The "Filtr" sheet: category and club together')
        await page.getByRole('button', { name: 'Hotovo' }).click()
      }

      await chooseClub(page, variant, screen, multi, 'results')
      await page.evaluate(() => window.scrollTo(0, 0))
      await shot(page, variant, screen, 'results-club', `Club on: ${multi} (${count.get(multi)} athletes); the rank column keeps the race rank`)

      await chooseCategory(page, variant, screen, catName)
      await shot(page, variant, screen, 'results-club-cat', `Club ${multi} and category ${catName} on together`)

      await open()
      await chooseClub(page, variant, screen, single, 'results')
      await shot(page, variant, screen, 'results-single', `A club with a single athlete: ${single}`)

      // start list
      await open()
      await showView(page, 'Startovka')
      await shot(page, variant, screen, 'startlist-off', 'Start list, no club filter')
      await chooseClub(page, variant, screen, multi, 'startlist')
      await shot(page, variant, screen, 'startlist-club', `Start list, club on: ${multi}`)
      await open()
      await showView(page, 'Startovka')
      await chooseClub(page, variant, screen, single, 'startlist')
      await shot(page, variant, screen, 'startlist-single', `Start list, a club with a single athlete: ${single}`)

      // survives a class change? (class tabs are in the nav band)
      await open()
      await chooseClub(page, variant, screen, multi, 'results')
      const other = event.classes.find((c) => c.classId !== best.classId && known(c.name))
      if (other) {
        await page.getByText(known(other.name), { exact: true }).locator('visible=true').first().click().catch(() => {})
        await sleep(800)
        await shot(page, variant, screen, 'other-class', `After a change of class (${known(other.name)}): the club choice is kept`)
      }
      await ctx.close()
      console.log(`done ${label}`)
    }
  }
} finally {
  await browser.close()
}

// ---- index.html ------------------------------------------------------------------------------------------------------------------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
const names = [...new Set(shots.map((s) => s.name))]
let html = `<!doctype html><meta charset="utf-8"><title>Club filter proposal (#151)</title>
<style>body{font:14px system-ui;margin:16px;background:#f4f5f7}h2{margin-top:32px}.row{display:flex;gap:12px;align-items:flex-start;margin-bottom:12px}
figure{margin:0;background:#fff;padding:8px;border:1px solid #ccd}figure img{display:block;max-width:100%}figcaption{margin-top:6px;max-width:420px}
.phone img{width:280px}.desktop img{width:640px}</style><h1>Club filter proposal (#151)</h1><pre>${esc(JSON.stringify(facts, null, 2))}</pre>`
for (const screen of Object.keys(SCREENS)) {
  html += `<h2>${screen}</h2>`
  for (const name of names) {
    html += `<h3>${esc(name)}</h3><div class="row ${screen}">`
    for (const variant of ['a', 'b', 'c']) {
      const s = shots.find((x) => x.variant === variant && x.screen === screen && x.name === name)
      if (s) html += `<figure><img src="${s.file}"><figcaption><b>${variant}</b>: ${esc(s.caption)}</figcaption></figure>`
    }
    html += '</div>'
  }
}
fs.writeFileSync(path.join(out, 'index.html'), html)
console.log(`${shots.length} screenshots, ${path.join(out, 'index.html')}`)
