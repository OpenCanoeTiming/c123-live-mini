#!/usr/bin/env node
// The table of the site's texts for proof-reading, written from the catalogue and read back.
//   node scripts/texts-table.mjs write <file.csv>   one row per key: key, where it shows, cs, en, de, pl, it, note
//   node scripts/texts-table.mjs check <file.csv>   which cells of a corrected file differ from the catalogue
//   node scripts/texts-table.mjs apply <file.csv>   write the corrected cells into the catalogue sources
// Where each text shows and the notes on doubtful terms are in texts-meta.json (by key); the texts themselves are only ever
// read from the catalogue (packages/client/src/i18n), so the table cannot drift from it. The file is local and never committed.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const LANGS = ['cs', 'en', 'de', 'pl', 'it']
export const HEADER = ['key', 'where it shows', ...LANGS, 'note']
const FORMS = ['zero', 'one', 'two', 'few', 'many', 'other']

// ---- cells: a text as it is, a plural as "one: … | few: … | other: …" -------------------------------------------------------

export const cellOf = (message) =>
  typeof message === 'string' ? message : Object.entries(message).map(([form, text]) => `${form}: ${text}`).join(' | ')

export function parseCell(cell) {
  const parts = cell.split(' | ')
  const forms = parts.map((p) => /^(zero|one|two|few|many|other): ([\s\S]*)$/.exec(p))
  if (!forms.every(Boolean) || !forms.some((m) => m[1] === 'other')) return cell
  return Object.fromEntries(forms.map((m) => [m[1], m[2]]))
}

export const placeholdersOf = (message) => [
  ...new Set((typeof message === 'string' ? [message] : Object.values(message)).flatMap((t) => [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))),
].sort()

// ---- rows ------------------------------------------------------------------------------------------------------------------

export function buildRows(catalogues, meta) {
  return Object.keys(catalogues.cs).map((key) => {
    const placeholders = placeholdersOf(catalogues.cs[key])
    const plural = typeof catalogues.cs[key] !== 'string'
    const note = [
      meta[key]?.note ?? '',
      placeholders.length ? `Placeholders: ${placeholders.map((p) => `{${p}}`).join(', ')}.` : '',
      plural ? 'Plural forms by the rules of each language (Intl.PluralRules).' : '',
      'pl, it: not proof-read.',
    ]
      .filter(Boolean)
      .join(' ')
    return [key, meta[key]?.where ?? '', ...LANGS.map((l) => cellOf(catalogues[l][key])), note]
  })
}

// ---- csv: UTF-8 with a byte order mark (so a spreadsheet reads it), every field quoted -------------------------------------------

export const toCsv = (table) =>
  '﻿' + table.map((row) => row.map((f) => `"${String(f).replaceAll('"', '""')}"`).join(',')).join('\n') + '\n'

export function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  const src = text.replace(/^﻿/, '')
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') (field += '"'), i++
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') (row.push(field), (field = ''))
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field !== '' || row.length) (row.push(field), rows.push(row))
  return rows
}

/** A file as objects by column name; the columns may stand in any order, a spreadsheet may add empty rows. */
export function readTable(text) {
  const [head, ...rest] = parseCsv(text)
  return rest.filter((r) => r.some((f) => f !== '')).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])))
}

// ---- reading a corrected file against the catalogue ---------------------------------------------------------------------------

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export function diffTable(table, catalogues) {
  const report = { changed: [], unknown: [], missing: [], problems: [] }
  const keys = new Set(Object.keys(catalogues.cs))
  const seen = new Set()
  for (const row of table) {
    if (!keys.has(row.key)) {
      report.unknown.push(row.key)
      continue
    }
    seen.add(row.key)
    for (const lang of LANGS) {
      const was = catalogues[lang][row.key]
      const now = parseCell(row[lang] ?? '')
      if (same(was, now)) continue
      const empty = (typeof now === 'string' ? [now] : Object.values(now)).some((t) => t.trim() === '')
      const lost = placeholdersOf(catalogues.cs[row.key]).filter((p) => !placeholdersOf(now).includes(p))
      const invented = placeholdersOf(now).filter((p) => !placeholdersOf(catalogues.cs[row.key]).includes(p))
      if (empty) report.problems.push({ key: row.key, lang, reason: 'empty text' })
      else if (lost.length || invented.length)
        report.problems.push({ key: row.key, lang, reason: `placeholders differ from the Czech text (lost: ${lost.join(', ') || '-'}; invented: ${invented.join(', ') || '-'})` })
      else report.changed.push({ key: row.key, lang, was, now })
    }
  }
  report.missing = [...keys].filter((k) => !seen.has(k))
  return report
}

// ---- applying a correction to a catalogue source ------------------------------------------------------------------------------

const quote = (s) => (s.includes("'") ? `"${s.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"` : `'${s.replaceAll('\\', '\\\\')}'`)

/** Replaces the line of one key in the source of a catalogue; every entry of a catalogue is one line. */
export function applyCell(source, key, message) {
  const value = typeof message === 'string' ? quote(message) : `{ ${Object.entries(message).map(([f, t]) => `${f}: ${quote(t)}`).join(', ')} }`
  const line = new RegExp(`^(  ${quote(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}): .*,$`, 'm')
  if (!line.test(source)) throw new Error(`the key ${key} is not in the catalogue source`)
  return source.replace(line, (_, head) => `${head}: ${value},`)
}

// ---- command line ------------------------------------------------------------------------------------------------------------

async function loadCatalogues() {
  const { build } = await import('esbuild')
  const here = path.dirname(fileURLToPath(import.meta.url))
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'texts-'))
  const file = path.join(tmp, 'language.mjs')
  await build({ entryPoints: [path.join(here, '../packages/client/src/i18n/language.ts')], bundle: true, format: 'esm', outfile: file, logLevel: 'silent' })
  return (await import(pathToFileURL(file).href)).CATALOGUES
}

function printReport(report) {
  for (const c of report.changed) console.log(`${c.key} [${c.lang}]\n  was: ${cellOf(c.was)}\n  now: ${cellOf(c.now)}`)
  for (const p of report.problems) console.log(`PROBLEM ${p.key} [${p.lang}]: ${p.reason}`)
  for (const k of report.unknown) console.log(`UNKNOWN key not in the catalogue: ${k}`)
  for (const k of report.missing) console.log(`MISSING row of the catalogue key: ${k}`)
  console.log(`${report.changed.length} cell(s) differ, ${report.problems.length} problem(s), ${report.unknown.length} unknown, ${report.missing.length} missing`)
}

async function main(argv) {
  const [command, file] = argv
  if (!['write', 'check', 'apply'].includes(command) || !file) {
    console.error('usage: node scripts/texts-table.mjs write|check|apply <file.csv>')
    return 2
  }
  const here = path.dirname(fileURLToPath(import.meta.url))
  const catalogues = await loadCatalogues()
  if (command === 'write') {
    const meta = JSON.parse(fs.readFileSync(path.join(here, 'texts-meta.json'), 'utf8'))
    const table = buildRows(catalogues, meta)
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
    fs.writeFileSync(file, toCsv([HEADER, ...table]))
    console.log(`${table.length} rows written to ${file}`)
    return 0
  }
  const report = diffTable(readTable(fs.readFileSync(file, 'utf8')), catalogues)
  printReport(report)
  if (command === 'check') return report.changed.length || report.problems.length || report.unknown.length || report.missing.length ? 1 : 0
  if (report.problems.length || report.unknown.length) {
    console.error('nothing applied: fix the problems and unknown keys first')
    return 1
  }
  const sources = new Map()
  for (const c of report.changed) {
    const target = path.join(here, `../packages/client/src/i18n/${c.lang}.ts`)
    const source = sources.get(target) ?? fs.readFileSync(target, 'utf8')
    sources.set(target, applyCell(source, c.key, c.now))
  }
  for (const [target, source] of sources) fs.writeFileSync(target, source)
  console.log(`${report.changed.length} cell(s) written to ${sources.size} catalogue file(s)`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main(process.argv.slice(2)))
