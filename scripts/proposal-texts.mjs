#!/usr/bin/env node
// The list of texts for correction (#375 for #11): one row per key of the catalogue with where it shows, the Czech, English and German
// text and a note; plus the new texts of the club filter proposal (#373). Writes texts.md and texts.csv. Local; never committed.
//   node scripts/proposal-texts.mjs --out <dir>
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const i = process.argv.indexOf('--out')
if (i < 0) {
  console.error('usage: node scripts/proposal-texts.mjs --out <dir>')
  process.exit(2)
}
const out = process.argv[i + 1]
fs.mkdirSync(out, { recursive: true })
const here = path.dirname(fileURLToPath(import.meta.url))
const i18n = path.join(here, '../packages/client/src/i18n')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'texts-'))
async function load(lang) {
  const file = path.join(tmp, `${lang}.mjs`)
  await build({ entryPoints: [path.join(i18n, `${lang}.ts`)], bundle: true, format: 'esm', outfile: file, logLevel: 'silent' })
  return (await import(pathToFileURL(file).href))[lang]
}
const cs = await load('cs')
const en = await load('en')
const de = await load('de')

const flat = (m) => (typeof m === 'string' ? m : Object.entries(m).map(([k, v]) => `${k}: ${v}`).join(' | '))

// ---- where it shows: [words, screenshot]; a screenshot name stands for {cs,en,de}-<name>-{phone,desktop}.png ---------------------------------
const NONE = null
const WHERE = {
  'brand.appName': ['Page header, beside the link back to kanoe.cz (every screen)', 'calendar'],
  'brand.subtitle': ['Calendar: the page heading', 'calendar'],
  'brand.homeLinkLabel': ['Page header, link to kanoe.cz (every screen)', 'calendar'],
  'app.footer': ['Page footer (every screen); {version} is the build number', 'calendar'],
  'lang.switch': ['Accessible name of the language switcher (not visible)', NONE],
  'app.documentTitle': ['Title of the browser tab on an event page; {event} is the event name, {app} the application name', NONE],
  'date.shortDay': ['Day switch of an event ("Sat 19/9") and the day headings of the schedule', 'results'],
  'date.dayMonth': ['First half of a date range ("19 September" in "19 September – 20 September 2026")', 'calendar'],
  'date.dayMonthYear': ['A single date with the year (event card, event header)', 'calendar'],
  'date.range': ['Date range of an event under its name (calendar card, event header)', 'calendar'],
  'stage.run': ['Label of a round that is one run, when the organiser gave no title; also the heading of a run block in the opened row', NONE],
  'stage.time-trial': ['Label of a time-trial round (round switch, results header)', NONE],
  'stage.heats': ['Label of a heats round', NONE],
  'stage.quarter-final': ['Label of a round', NONE],
  'stage.semi-final': ['Label of a round', NONE],
  'stage.final': ['Label of a round', NONE],
  'stage.super-final': ['Label of a round', NONE],
  'stage.classification': ['Label of the round that ranks the whole class', NONE],
  'round.best': ['Label of the round that joins two runs and ranks by the better one', NONE],
  'round.sum': ['Label of the round that joins two runs and ranks by their sum', NONE],
  'run.first': ['Heading of the first run in an opened row ("1ST RUN"); label of the first run when the organiser gave no title', 'results-detailed'],
  'run.second': ['Heading of the second run in an opened row', 'results-detailed'],
  'run.afterFirst': ['Results status line: the table stands after the first run', NONE],
  'run.afterSecond': ['Results status line: the table stands after the second run ("after 2nd run")', 'results'],
  'status.paused': ['Status badge of a run on the schedule', NONE],
  'status.revised': ['Status badge of a run on the schedule', NONE],
  'status.protested': ['Status badge of a run on the schedule', NONE],
  'status.postponed': ['Status badge of a run on the schedule', NONE],
  'status.cancelled': ['Status badge of a run on the schedule', NONE],
  'status.other': ['Status badge of a run on the schedule; the mark of an athlete with an unlisted outcome', NONE],
  'eventStatus.finished': ['Badge in the event header: results are provisional', NONE],
  'eventStatus.official': ['Badge in the event header: results are official', NONE],
  'eventStatus.startlist': ['Badge in the event header: only the start list exists', NONE],
  'calendar.races': ['Count line under a section heading of the calendar ("1 race running right now")', 'calendar'],
  'calendar.live.title': ['Calendar: heading of the running events', 'calendar'],
  'calendar.live.describe': ['Calendar: line under it; {races} is the count above', 'calendar'],
  'calendar.upcoming.title': ['Calendar: heading of the events to come', 'calendar'],
  'calendar.upcoming.describe': ['Calendar: line under it', 'calendar'],
  'calendar.finished.title': ['Calendar: heading of the finished events', NONE],
  'calendar.finished.describe': ['Calendar: line under it', NONE],
  'calendar.state.live': ['State label of an event card, red ("PROBÍHÁ" in Czech, "LIVE" in English)', 'calendar'],
  'calendar.state.upcoming': ['State label of an event card (grey, right)', 'calendar'],
  'calendar.state.finished': ['State label of an event card', NONE],
  'calendar.error.network': ['Calendar when the service cannot be reached: the reason line', 'calendar-error-network'],
  'calendar.error.server': ['Calendar when the service answers with an error: the reason line; {status} is the HTTP status', 'calendar-error-server'],
  'calendar.error.title': ['Calendar error: heading', 'calendar-error-server'],
  'calendar.error.fallback': ['Calendar error: reason when none is known', NONE],
  'calendar.loading': ['Accessible name of the loading placeholder of the calendar (not visible)', 'calendar-loading'],
  'calendar.retry': ['Calendar error: button', 'calendar-error-server'],
  'calendar.empty.title': ['Calendar without any event: heading', 'calendar-empty'],
  'calendar.empty.description': ['Calendar without any event: line under it', 'calendar-empty'],
  'calendar.liveBadge': ['Calendar: red badge above the heading; {count} is the number of running events', 'calendar'],
  'card.place': ['Accessible name of the venue icon on an event card (not visible)', NONE],
  'card.date': ['Accessible name of the date icon on an event card (not visible)', NONE],
  'view.results': ['Event page: first view of the switch (tab on desktop, bottom bar on a phone)', 'results'],
  'view.startlist': ['Event page: second view', 'startlist'],
  'view.oncourse': ['Event page: third view', 'oncourse'],
  'view.schedule': ['Event page: fourth view', 'schedule'],
  'nav.viewSwitch': ['Accessible name of the view switch (not visible)', NONE],
  'nav.class': ['Accessible name of the class tabs (not visible)', NONE],
  'nav.day': ['Accessible name of the day switch (not visible)', NONE],
  'nav.round': ['Accessible name of the round switch, which shows only for a class with several rounds (not visible)', NONE],
  'detail.error.title': ['Event page: generic error heading, when the error carries none of its own', NONE],
  'detail.error.unknown': ['Event page: generic error line', NONE],
  'detail.back': ['Event page error: button back to the calendar', 'error-notfound'],
  'detail.loadError.title': ['Event page: heading when neither results nor start list can be read', NONE],
  'detail.loadError.description': ['Event page: line under it', NONE],
  'detail.noRaces.title': ['Event page of an event with no race: heading', NONE],
  'detail.noRaces.description': ['Event page of an event with no race: line under it', NONE],
  'error.notFound.title': ['Event page for an address that is no event: heading', 'error-notfound'],
  'error.notFound.description': ['Event page for an address that is no event: line under it', 'error-notfound'],
  'error.loadEvent.title': ['Event page when the service cannot be read: heading', 'error-loadevent'],
  'error.loadEvent.description': ['Event page when the service cannot be read: line under it', 'error-loadevent'],
  'error.reload': ['Button on the page that replaces the site after an unexpected error', NONE],
  'oncourse.empty.title': ['On course, nobody on the course: heading', 'oncourse'],
  'oncourse.empty.description': ['On course, nobody on the course: line under it', 'oncourse'],
  'results.caption': ['Caption of the results table, read by screen readers (not visible)', NONE],
  'results.detailed': ['Results: label of the switch that opens every row', 'results'],
  'results.progress.finished': ['Results status line: {done} athletes of {total} have a result ("62 of 63 finished")', 'results'],
  'results.noRows.title': ['Results when the search or the filters match nobody: heading', 'results-nomatch'],
  'results.noRows.description': ['Results when the search or the filters match nobody: line under it', 'results-nomatch'],
  'results.emptyCategory.title': ['Results when the chosen category has nobody in this race: heading', NONE],
  'results.emptyCategory.description': ['Results when the chosen category has nobody in this race: line under it', NONE],
  'results.none.title': ['Results of a round that has not started: heading', 'day2-results'],
  'results.none.description': ['Results of a round that has not started: line under it', 'day2-results'],
  'category.all': ['Category menu: the entry that clears the filter', 'category-menu'],
  'category.trigger': ['Category pill when no category is chosen', 'results'],
  'category.filter': ['Accessible name of the category menu (not visible)', NONE],
  'startlist.caption': ['Caption of the start list table, read by screen readers (not visible)', NONE],
  'startlist.toolbar': ['Accessible name of the start list toolbar (not visible)', NONE],
  'startlist.col.order': ['Start list: column header, position in the start order', 'startlist'],
  'startlist.col.bib': ['Start list: column header, the bib number', 'startlist'],
  'startlist.col.name': ['Start list: column header, the athlete', 'startlist'],
  'startlist.col.start': ['Start list: column header, the start times', 'startlist'],
  'startlist.shown': ['Start list footer while a search or favourites filter is on ("Showing 9 of 63")', 'startlist-favourites'],
  'startlist.empty.title': ['Start list without athletes: heading', NONE],
  'startlist.empty.description': ['Start list without athletes: line under it', NONE],
  'startlist.unavailable.title': ['Start list not published yet: heading', NONE],
  'startlist.unavailable.description': ['Start list not published yet: line under it', NONE],
  'startlist.noFavourites.title': ['Start list with favourites only and no favourite in it: heading', NONE],
  'startlist.noMatch.title': ['Start list when the search matches nobody: heading', 'startlist-nomatch'],
  'startlist.adjust': ['Start list when the search matches nobody: line under it', 'startlist-nomatch'],
  'search.label': ['Accessible name of the search box (not visible)', NONE],
  'search.placeholder': ['Search box (results and start list), the grey hint', 'results'],
  'favourites.only': ['Favourites toggle (a star with the count); the text is its accessible name, shown only once a favourite exists', 'results-favourite'],
  'favourite.label': ['Accessible name of the star of an athlete in the start list (not visible); {name} is the athlete', NONE],
  'favourite.alert.start': ['Notification title when a favourite starts; {name} is the athlete (browser notification, not in a page)', NONE],
  'favourite.alert.finish': ['Notification title when a favourite finishes; {name} is the athlete', NONE],
}

// ---- doubts: what the translator was not sure of --------------------------------------------------------------------------------------------
const NOTE = {
  'brand.appName': 'Same in all three languages: the name of the application, not translated.',
  'app.footer': 'Same in all three languages; the product name stays English.',
  'date.shortDay': 'UNSURE (en): "Sat 19/9" is day/month; an English reader may expect "Sat 19 Sep". Would need the month name passed in (a small code change).',
  'date.dayMonthYear': 'Month names come from the browser (Intl) per language, not from this list. UNSURE (en): "19 September 2026" (day first, as in ICF documents) versus "September 19, 2026".',
  'stage.time-trial': 'UNSURE: "Time trial" (ICF) / German "Zeitfahren" is the cycling word; slalom has no common German term.',
  'stage.heats': 'UNSURE (de): "Vorläufe" (heats before a final) assumed; "Vorlauf" is also used for the first run.',
  'stage.super-final': 'UNSURE: ICF writes "Final" for the last round; "Super final" is the literal translation.',
  'stage.classification': 'UNSURE: "Overall ranking" / "Gesamtwertung"; ICF documents say "Overall Ranking" for the combined list.',
  'round.best': 'UNSURE: Czech "Závod" (the race) names the round that ranks by the better of two runs; "Race"/"Rennen" is literal and may be too vague. Alternatives: "Best run" / "Bester Lauf".',
  'round.sum': 'UNSURE: "Sum of runs" / "Summe der Läufe"; ICF says "Total of both runs" in two-run races.',
  'run.first': 'ICF: "1st run". German: "1. Lauf".',
  'status.paused': 'UNSURE: "Interrupted" / "Unterbrochen" (race stopped); "Paused" is more literal.',
  'status.revised': 'UNSURE: Czech "Revidováno" = results changed after a review. "Revised" / German "Korrigiert" (alternative: "Überprüft").',
  'status.protested': 'A protest has been lodged. Same word in all three languages.',
  'eventStatus.finished': 'Provisional results of a finished event, before they are official.',
  'calendar.races': 'Plural by the rules of each language (Intl.PluralRules). UNSURE (de): "Rennen" is both singular and plural; "Wettkampf/Wettkämpfe" is the alternative.',
  'calendar.live.describe': 'UNSURE (de): the word order differs ("Gerade live: 1 Rennen") so it reads right for every count.',
  'calendar.upcoming.describe': 'German word order differs, as above.',
  'calendar.finished.describe': 'German word order differs, as above.',
  'calendar.state.live': 'Lower case on purpose: a label on a card.',
  'card.place': 'UNSURE: "Venue" (place of the event).',
  'view.oncourse': 'UNSURE: "On course" is the ICF term for an athlete currently running; German "Auf der Strecke" (alternative "Im Lauf"). The design system writes this word itself in the on-course panel, see the design-system table.',
  'view.schedule': 'UNSURE: Czech "Program". "Schedule" / German "Zeitplan" (alternative "Programm"). The design system also writes "Program" itself.',
  'nav.round': 'UNSURE (de): "Runde" for "kolo" (a group of runs); "Lauf" is a single run.',
  'detail.back': 'Czech "Zpět na přehled závodů" = back to the list of races of the calendar.',
  'error.notFound.title': 'Czech "závod" here is the whole event (a competition), so "Event".',
  'oncourse.empty.description': 'UNSURE: "athlete" (ICF) versus "paddler"/"competitor"; German "Starter" (alternatives "Fahrer", "Paddler").',
  'results.detailed': 'The switch that opens the details (run times, gates) of every row.',
  'results.progress.finished': 'UNSURE (de): "im Ziel" (at the finish) matches the Czech "v cíli".',
  'results.emptyCategory.title': 'UNSURE (de): "Starter" for "závodník".',
  'startlist.col.order': 'UNSURE: short header; German "Reihenf." is abbreviated for width; alternatives "Pos." (but that suggests a rank) or "Nr.".',
  'startlist.col.bib': 'ICF: "Bib". German slalom lists: "Startnr." (alternative "St.-Nr.").',
  'startlist.col.name': 'UNSURE: the results table header (design system, "Závodník") cannot follow: it stays Czech. "Athlete"; German "Name" (alternative "Starter").',
  'startlist.shown': 'Placeholders: {shown} rows left after the filter, {total} in the list.',
  'search.label': 'UNSURE (de): "Starter" for "závodník".',
  'favourites.only': 'The star toggle with the count, visible only once a favourite is chosen.',
  'favourite.alert.start': 'Shown as a browser notification when a starred athlete starts.',
}

// ---- the sibling proposals ----------------------------------------------------------------------------------------------------------------
// #373 club filter: Czech from its branch, English and German by the translator (UNSURE flags in the note).
const sibling = [
  ['club.trigger', 'Club pill when no club is chosen (variants a and c on desktop)', 'club-filter variant a', 'Club', 'Verein', 'UNSURE: "Club" is the ICF word for the entry\'s club/team; German results say "Verein".'],
  ['club.filter', 'Accessible name of the club menu (not visible)', null, 'Club filter', 'Vereinsfilter', ''],
  ['club.all', 'Club menu: the entry that clears the filter', 'club-filter variant a', 'All clubs', 'Alle Vereine', ''],
  ['club.remove', 'Accessible name of the chip that removes the club filter (variant b); {club} is the club', null, 'Clear club filter {club}', 'Vereinsfilter {club} aufheben', ''],
  ['club.empty.title', 'Results when the chosen club has nobody in this class: heading; {club} is the club', 'club-filter variant a', 'Club {club} has nobody here', 'Für den Verein {club} gibt es hier keine Starter', ''],
  ['club.empty.description', 'Same screen: line under the heading', 'club-filter variant a', 'Clear the club filter or choose another.', 'Heben Sie den Vereinsfilter auf oder wählen Sie einen anderen.', ''],
  ['club.clear', 'Same screen: the button', 'club-filter variant a', 'Clear club filter', 'Vereinsfilter aufheben', ''],
  ['filter.button', 'Phone toolbar of variant c: the one filter button', 'club-filter variant c', 'Filter', 'Filter', ''],
  ['filter.buttonCount', 'Same button with {count} active filters', 'club-filter variant c', 'Filter · {count}', 'Filter · {count}', ''],
  ['filter.title', 'Variant c: heading of the filter sheet', 'club-filter variant c', 'Filter', 'Filter', ''],
  ['filter.reset', 'Variant c: button that clears both filters', 'club-filter variant c', 'Clear filter', 'Filter zurücksetzen', ''],
  ['filter.done', 'Variant c: button that closes the sheet', 'club-filter variant c', 'Done', 'Fertig', ''],
  ['filter.category', 'Variant c: label of the category choice', 'club-filter variant c', 'Category', 'Kategorie', ''],
  ['filter.club', 'Variant c: label of the club choice', 'club-filter variant c', 'Club', 'Verein', ''],
]
const siblingCs = execFileSync('git', ['show', 'origin/proposal/151-club-filter:packages/client/src/i18n/cs.ts'], { cwd: path.join(here, '..'), encoding: 'utf8' })
const siblingCsText = (key) => {
  const m = new RegExp(`'${key.replace(/\./g, '\\.')}':\\s*'((?:[^'\\\\]|\\\\.)*)'`).exec(siblingCs)
  if (!m) throw new Error(`sibling key ${key} not on the branch`)
  return m[1]
}

// ---- design-system texts: visible on the site, outside the catalogue --------------------------------------------------------------------------
const DS = [
  ['"Závody" with a back arrow', 'Event header: link back to the calendar (every event screen)', 'results', 'Races', 'Rennen'],
  ['"aktualizováno před N s"', 'Event header, right: age of the data', 'results', 'updated N s ago', 'aktualisiert vor N s'],
  ['"Oficiální"', 'Status badge of the results table and of the schedule rows', 'results', 'Official', 'Offiziell'],
  ['"Předběžné"', 'Status badge of the schedule rows', 'schedule', 'Provisional', 'Vorläufig'],
  ['"Aktuální"', 'Badge of the schedule row that is open now', 'schedule', 'Current', 'Aktuell'],
  ['"Závodník"', 'Results table: column header', 'results', 'Athlete', 'Name'],
  ['"Oddíl"', 'Results table: column header (desktop)', 'results', 'Club', 'Verein'],
  ['"1. jízda", "2. jízda"', 'Results table: column headers of the two runs (desktop)', 'results', '1st run, 2nd run', '1. Lauf, 2. Lauf'],
  ['"Jízdy"', 'Results table: column header of the runs (phone)', 'results', 'Runs', 'Läufe'],
  ['"Výsledek"', 'Results table: column header', 'results', 'Result', 'Ergebnis'],
  ['"Ztráta"', 'Results table: column header, the gap to the leader (desktop)', 'results', 'Behind', 'Rückstand'],
  ['"St. č."', 'Opened row: label of the bib', 'results-detailed', 'Bib', 'Startnr.'],
  ['"Čas", "Tr.", "Celkem"', 'Opened row: the labels of the time, the penalties and the total of a run', 'results-detailed', 'Time, Pen., Total', 'Zeit, Strafs., Gesamt'],
  ['"počítá se"', 'Opened row: marks the run that counts', 'results-detailed', 'counts', 'zählt'],
  ['"v cíli"', 'Schedule rows and the on-course panel: "62 z 63 v cíli"', 'schedule', 'finished', 'im Ziel'],
  ['"Oblíbený: {name}"', 'Accessible name of the star in the results table (not visible)', null, 'Favourite: {name}', 'Favorit: {name}'],
]

// ---- build -------------------------------------------------------------------------------------------------------------------------------
const placeholders = (t) => [...new Set([...flat(t).matchAll(/\{(\w+)\}/g)].map((m) => `{${m[1]}}`))]
const rows = []
for (const key of Object.keys(cs)) {
  if (!(key in WHERE)) throw new Error(`no "where" for ${key}`)
  const [where, screen] = WHERE[key]
  const ph = placeholders(cs[key])
  rows.push({
    key,
    where,
    screenshot: screen ? `{cs,en,de}-${screen}-{phone,desktop}.png` : 'none (not visible in the recording)',
    cs: flat(cs[key]),
    en: flat(en[key]),
    de: flat(de[key]),
    note: [NOTE[key], ph.length ? `Placeholders: ${ph.join(', ')}.` : ''].filter(Boolean).join(' '),
  })
}
const catalogueCount = rows.length
for (const [key, where, shot, csText, enText, deText, note] of sibling) {
  const c = siblingCsText(key)
  const ph = placeholders(c)
  rows.push({
    key,
    where,
    screenshot: shot ? `SIBLING #373: folder c123-live-mini-151, ${shot}` : 'SIBLING #373: none (not visible)',
    cs: c,
    en: enText,
    de: deText,
    note: ['NEW TEXT of the club filter proposal (#373), not in this branch.', note, ph.length ? `Placeholders: ${ph.join(', ')}.` : ''].filter(Boolean).join(' '),
  })
}

const q = (s) => `"${String(s).replace(/"/g, '""')}"`
const csv = ['key,where,screenshot,cs,en,de,note', ...rows.map((r) => [r.key, r.where, r.screenshot, r.cs, r.en, r.de, r.note].map(q).join(','))].join('\r\n') + '\r\n'
fs.writeFileSync(path.join(out, 'texts.csv'), '﻿' + csv)

const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ')
let md = `# Texts for correction (#11)\n\n${catalogueCount} texts of the catalogue of this branch, then ${sibling.length} new texts of the club filter proposal (#373, marked SIBLING). The proposal for #374 adds none.\n\n`
md += 'A screenshot name `X` stands for the files `cs-X-phone.png`, `en-X-desktop.png` and so on in this folder (any of cs/en/de, phone/desktop). "UNSURE" marks a term the translator was not sure of.\n\n'
md += '| key | where it shows | screenshot | cs | en | de | note |\n|---|---|---|---|---|---|---|\n'
for (const r of rows) md += `| \`${r.key}\` | ${cell(r.where)} | ${cell(r.screenshot)} | ${cell(r.cs)} | ${cell(r.en)} | ${cell(r.de)} | ${cell(r.note)} |\n`
md += '\n## Texts the design system writes itself (not in the catalogue)\n\n'
md += 'These show on the live site and are Czech in every language until the design system takes labels (a change the maintainer would make there). The suggested English and German are for that change; they are not in the branch.\n\n'
md += '| text | where it shows | screenshot | suggested en | suggested de |\n|---|---|---|---|---|\n'
for (const [t, w, s, e, d] of DS) md += `| ${cell(t)} | ${cell(w)} | ${s ? `\`${s}\`` : 'none (not visible)'} | ${cell(e)} | ${cell(d)} |\n`
fs.writeFileSync(path.join(out, 'texts.md'), md)
console.log(`${rows.length} rows (${catalogueCount} + ${sibling.length} sibling), ${DS.length} design-system rows`)
