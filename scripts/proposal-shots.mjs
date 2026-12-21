#!/usr/bin/env node
// Screenshots of the language proposal (#375 for #11): each switcher variant (?variant=a|b|c) on the calendar and on an event's page,
// phone and desktop, and every screen of the site once in each language (?lang=cs|en|de). Local; the output is never committed.
//   node scripts/proposal-shots.mjs --live <url> --event <eventId> --out <dir> [--headed]
// The live service must serve a build of this branch (NODE_ENV=production) and hold a replayed race (CLAUDE.md "Check against a recording").
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

function arg(name) {
  const i = process.argv.indexOf(`--${name}`)
  if (i < 0 || i + 1 >= process.argv.length) {
    console.error('usage: node scripts/proposal-shots.mjs --live <url> --event <eventId> --out <dir> [--headed]')
    process.exit(2)
  }
  return process.argv[i + 1]
}
const live = arg('live').replace(/\/+$/, '')
const eventId = arg('event')
const out = arg('out')
const headed = process.argv.includes('--headed')
fs.mkdirSync(out, { recursive: true })

const here = path.dirname(fileURLToPath(import.meta.url))
const LANGS = ['cs', 'en', 'de']
/** A text of a catalogue, by key (plain strings only). */
const catalogues = Object.fromEntries(LANGS.map((l) => [l, fs.readFileSync(path.join(here, `../packages/client/src/i18n/${l}.ts`), 'utf8')]))
const msg = (lang, key) => {
  const m = new RegExp(`'${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}':\\s*'((?:[^'\\\\]|\\\\.)*)'`).exec(catalogues[lang])
  if (!m) throw new Error(`no text ${key} in ${lang}`)
  return m[1].replace(/\\'/g, "'")
}

const known = (o) => (o && o.state === 'known' ? o.value : null)
const get = async (p) => {
  const res = await fetch(live + p)
  if (!res.ok) throw new Error(`${p}: HTTP ${res.status}`)
  return res.json()
}

// the class nearest to 60 rows, with a result table
const base = `/public/events/${encodeURIComponent(eventId)}`
const event = await get(base)
let best = null
for (const c of event.classes) {
  const { standings } = await get(`${base}/classes/${c.classId}/standings`)
  for (const s of standings) {
    if (s.ageCategoryId !== null) continue
    const phaseId = s.scope.kind === 'pair' ? s.scope.secondPhaseId : s.scope.phaseId
    if (!best || Math.abs(s.entries.length - 60) < Math.abs(best.rows - 60)) best = { classId: c.classId, phaseId, rows: s.entries.length, cls: c }
  }
}
if (!best) throw new Error('no standing with results in the event')
const facts = { class: known(best.cls.name), classId: best.classId, phaseId: best.phaseId, rows: best.rows }
console.log(JSON.stringify(facts))
fs.writeFileSync(path.join(out, 'facts.json'), JSON.stringify(facts, null, 2))

const WIDTHS = { phone: { width: 390, height: 844 }, desktop: { width: 1440, height: 900 } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const eventUrl = (q) => `${live}/?${q}#/events/${encodeURIComponent(eventId)}/race/${encodeURIComponent(best.phaseId)}`
const calendarUrl = (q) => `${live}/?${q}`
const shots = []

async function shot(page, file, group, caption) {
  await sleep(500)
  await page.screenshot({ path: path.join(out, file), timeout: 60000 })
  shots.push({ file, group, caption })
}

const waitTable = (page) => page.waitForSelector('table, [role=table]', { timeout: 30000 })

async function fresh(browser, width, lang) {
  const ctx = await browser.newContext({ viewport: WIDTHS[width], locale: 'cs-CZ', reducedMotion: 'reduce' })
  return { ctx, page: await ctx.newPage(), lang }
}

async function openEvent(page, q) {
  await page.goto(eventUrl(q))
  await page.reload()
  await waitTable(page)
  await sleep(800)
}

async function showView(page, lang, key) {
  const label = msg(lang, key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  await page.locator('button, [role=radio], [role=tab], [role=button]', { hasText: new RegExp(`^\\s*${label}\\s*$`) }).locator('visible=true').first().click()
  await sleep(600)
}

const browser = await chromium.launch({ headless: !headed })
try {
  // ---- Part 1: the switcher variants ------------------------------------------------------------------------------------------
  for (const variant of ['a', 'b', 'c']) {
    for (const width of Object.keys(WIDTHS)) {
      const { ctx, page } = await fresh(browser, width)
      const q = `variant=${variant}&lang=cs`
      await page.goto(calendarUrl(q))
      await page.waitForSelector('a[href*="/events/"], [role=link]', { timeout: 30000 }).catch(() => {})
      await sleep(800)
      await shot(page, `switcher-${variant}-calendar-${width}.png`, 'switcher', `Variant ${variant}, calendar, ${width}`)
      if (variant === 'b') {
        await page.getByRole('button', { name: /^CS/ }).first().click()
        await shot(page, `switcher-b-calendar-${width}-open.png`, 'switcher', `Variant b, calendar, ${width}: the list open`)
        await page.keyboard.press('Escape')
      }
      await openEvent(page, q)
      await shot(page, `switcher-${variant}-event-${width}.png`, 'switcher', `Variant ${variant}, an event's page, ${width}`)
      if (variant === 'b') {
        await page.getByRole('button', { name: /^CS/ }).first().click()
        await shot(page, `switcher-b-event-${width}-open.png`, 'switcher', `Variant b, an event's page, ${width}: the list open`)
        await page.keyboard.press('Escape')
      }
      if (variant === 'c') {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
        await shot(page, `switcher-c-event-${width}-bottom.png`, 'switcher', `Variant c, an event's page scrolled to the footer, ${width}`)
      }
      await ctx.close()
      console.log(`switcher ${variant} ${width}`)
    }
  }

  // ---- Part 2: every screen in each language ----------------------------------------------------------------------------------
  for (const lang of LANGS) {
    for (const width of Object.keys(WIDTHS)) {
      const { ctx, page } = await fresh(browser, width, lang)
      const q = `variant=a&lang=${lang}`
      const name = (screen) => `${lang}-${screen}-${width}.png`
      const grp = `screen:${lang}-${width}`
      const S = async (screen, caption) => shot(page, name(screen), grp, caption)
      const route = (pattern, handler) => page.route(pattern, handler)
      const publicEvents = '**/public/events?*'
      const publicEventsPlain = (url) => /\/public\/events(\?.*)?$/.test(new URL(url).pathname + new URL(url).search)

      // calendar and its error states
      await page.goto(calendarUrl(q))
      await sleep(1500)
      await S('calendar', 'Calendar (event list)')
      await page.route((u) => publicEventsPlain(u.href), (r) => r.abort())
      await page.goto(calendarUrl(q))
      await page.reload()
      await sleep(1500)
      await S('calendar-error-network', 'Calendar, no connection')
      await page.unroute((u) => publicEventsPlain(u.href))
      await page.route((u) => publicEventsPlain(u.href), (r) => r.fulfill({ status: 500, body: 'x' }))
      await page.reload()
      await sleep(1500)
      await S('calendar-error-server', 'Calendar, server error')
      await page.unroute((u) => publicEventsPlain(u.href))
      await page.route((u) => publicEventsPlain(u.href), (r) => r.fulfill({ json: { asOfSeq: 0, events: [], nextCursor: null } }))
      await page.reload()
      await sleep(1500)
      await S('calendar-empty', 'Calendar, no events')
      await page.unroute((u) => publicEventsPlain(u.href))
      await page.route((u) => publicEventsPlain(u.href), () => new Promise(() => {}))
      await page.reload()
      await sleep(1000)
      await S('calendar-loading', 'Calendar while loading')
      await page.unroute((u) => publicEventsPlain(u.href))

      // an event's page
      await openEvent(page, q)
      await S('results', `Results of ${facts.class}`)
      await page.getByText(msg(lang, 'results.detailed'), { exact: true }).locator('visible=true').first().click().catch(() => {})
      await sleep(800)
      await S('results-detailed', 'Results, detailed view')
      await openEvent(page, q)
      await page.getByRole('button', { name: new RegExp(`^${msg(lang, 'category.trigger')}`) }).first().click().catch(() => {})
      await S('category-menu', 'Category menu open')
      await page.keyboard.press('Escape')
      await page.getByPlaceholder(msg(lang, 'search.placeholder')).first().fill('zzzzqq').catch(() => {})
      await sleep(600)
      await S('results-nomatch', 'Results, a search nobody matches')
      await showView(page, lang, 'view.startlist')
      await S('startlist-nomatch', 'Start list, a search nobody matches')
      await page.getByPlaceholder(msg(lang, 'search.placeholder')).first().fill('')
      await sleep(500)
      await S('startlist', 'Start list')
      await page.getByPlaceholder(msg(lang, 'search.placeholder')).first().fill('Pha')
      await sleep(700)
      await S('startlist-search', 'Start list, a search that matches some of the rows (the footer counts them)')
      await page.getByPlaceholder(msg(lang, 'search.placeholder')).first().fill('')
      await sleep(500)
      await showView(page, lang, 'view.oncourse')
      await S('oncourse', 'On course')
      await showView(page, lang, 'view.schedule')
      await S('schedule', 'Schedule')

      // favourites, and the second day (nothing has run yet)
      await openEvent(page, q)
      await page.getByRole('button', { name: /^(Oblíbený|Favourite|Favorit)/ }).first().click()
      await sleep(600)
      await S('results-favourite', 'Results, one athlete starred (the favourites count appears)')
      await page.getByRole('button', { name: new RegExp(msg(lang, 'favourites.only')) }).first().click().catch(async () => {
        await page.getByText(msg(lang, 'favourites.only'), { exact: true }).locator('visible=true').first().click().catch(() => {})
      })
      await sleep(600)
      await S('results-favourites-only', 'Results, favourites only')
      await showView(page, lang, 'view.startlist')
      await S('startlist-favourites', 'Start list with a favourite')
      await page.evaluate(() => localStorage.clear())
      await openEvent(page, q)
      await page.getByText(/20[./]9/).locator('visible=true').first().click()
      await sleep(1000)
      await showView(page, lang, 'view.results')
      await S('day2-results', 'The second day, results (nothing has run)')
      await showView(page, lang, 'view.startlist')
      await S('day2-startlist', 'The second day, start list')

      // error pages
      await page.goto(`${live}/?${q}#/events/does-not-exist`)
      await page.reload()
      await sleep(2000)
      await S('error-notfound', 'An event that does not exist')
      await page.route((u) => new URL(u.href).pathname === base, (r) => r.fulfill({ status: 500, body: 'x' }))
      await page.goto(eventUrl(q))
      await page.reload()
      await sleep(2500)
      await S('error-loadevent', 'An event the service cannot read')
      await ctx.close()
      console.log(`screens ${lang} ${width}`)
    }
  }
} finally {
  await browser.close()
}

// ---- index.html -------------------------------------------------------------------------------------------------------------------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
let html = `<!doctype html><meta charset="utf-8"><title>Language proposal (#11)</title>
<style>body{font:14px system-ui;margin:16px;background:#f4f5f7}h2{margin-top:32px}.row{display:flex;gap:12px;align-items:flex-start;margin-bottom:12px;flex-wrap:wrap}
figure{margin:0;background:#fff;padding:8px;border:1px solid #ccd}figure img{display:block}figcaption{margin-top:6px;max-width:300px}
.phone img{width:240px}.desktop img{width:560px}</style><h1>Language proposal (#11)</h1><pre>${esc(JSON.stringify(facts, null, 2))}</pre>`
html += '<h2>Switcher variants</h2>'
for (const screen of ['calendar', 'event']) {
  for (const width of Object.keys(WIDTHS)) {
    html += `<h3>${screen}, ${width}</h3><div class="row ${width}">`
    for (const s of shots.filter((x) => x.group === 'switcher' && x.file.includes(`-${screen}-${width}`))) {
      html += `<figure><img src="${s.file}"><figcaption>${esc(s.caption)}</figcaption></figure>`
    }
    html += '</div>'
  }
}
html += '<h2>Every screen in the three languages</h2>'
const screens = [...new Set(shots.filter((x) => x.group.startsWith('screen:')).map((x) => x.file.replace(/^\w+-(.*)-(phone|desktop)\.png$/, '$1')))]
for (const width of Object.keys(WIDTHS)) {
  html += `<h2>${width}</h2>`
  for (const screen of screens) {
    html += `<h3>${esc(screen)}</h3><div class="row ${width}">`
    for (const lang of LANGS) {
      const s = shots.find((x) => x.file === `${lang}-${screen}-${width}.png`)
      if (s) html += `<figure><img src="${s.file}"><figcaption><b>${lang}</b>: ${esc(s.caption)}</figcaption></figure>`
    }
    html += '</div>'
  }
}
fs.writeFileSync(path.join(out, 'index.html'), html)
console.log(`${shots.length} screenshots, ${path.join(out, 'index.html')}`)
