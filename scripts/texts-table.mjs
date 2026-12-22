#!/usr/bin/env node
// The table of the site's texts for proof-reading, written from the catalogue and read back.
//   node scripts/texts-table.mjs write <file.csv>   one row per key: key, where it shows, cs, en, de, pl, it, note
//   node scripts/texts-table.mjs check <file.csv>   which cells of a corrected file differ from the catalogue
//   node scripts/texts-table.mjs apply <file.csv>   write the corrected cells into the catalogue sources
// Where each text shows and the notes on doubtful terms are in texts-meta.json (by key); the texts themselves are only ever
// read from the catalogue (packages/client/src/i18n), so the table cannot drift from it. The file is local and never committed.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const LANGS = ['cs', 'en', 'de', 'pl', 'it']
export const HEADER = ['key', 'where it shows', ...LANGS, 'note']
const FORMS = ['zero', 'one', 'two', 'few', 'many', 'other']

// ---- cells: a text as it is, a plural as "one: … | few: … | other: …" -------------------------------------------------------

export const cellOf = (message) =>
  typeof message === 'string' ? message : Object.entries(message).map(([form, text]) => `${form}: ${text}`).join(' | ')

/** A plural cell is read with any spaces around the bars and the colons; anything else is the text itself. */
export function parseCell(cell) {
  const forms = cell.split('|').map((p) => /^\s*(zero|one|two|few|many|other)\s*:\s*([\s\S]*?)\s*$/.exec(p))
  if (!forms.every(Boolean)) return cell
  return Object.fromEntries(forms.map((m) => [m[1], m[2]]))
}

/** The forms a language's plural text needs: one for every category a whole count falls in, and `other`. */
function pluralForms(lang) {
  const rules = new Intl.PluralRules(lang)
  const needed = new Set(['other', ...Array.from({ length: 1001 }, (_, n) => rules.select(n))])
  return { needed: [...needed], allowed: rules.resolvedOptions().pluralCategories }
}

/** Why a cell is not the shape of the catalogue's text (a text or a plural with the forms of its language), or null. */
function shapeProblem(lang, was, now) {
  if (typeof was === 'string') return typeof now === 'string' ? null : 'a plural was written where the catalogue has a plain text'
  if (typeof now === 'string') return 'the cell is not a plural: write the forms as "one: … | other: …"'
  const { needed, allowed } = pluralForms(lang)
  const lacks = needed.filter((f) => !(f in now))
  const never = Object.keys(now).filter((f) => !allowed.includes(f))
  if (lacks.length) return `the plural lacks the form(s) ${lacks.join(', ')} that ${lang} needs`
  if (never.length) return `the plural has the form(s) ${never.join(', ')}, which ${lang} never uses`
  return null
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

/** The text of a file's bytes; a file that is not valid UTF-8 (a spreadsheet's plain "CSV" is Windows-1250) is refused, not misread. */
export function decodeUtf8(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error('the file is not UTF-8 (a plain "CSV" of a Czech spreadsheet is Windows-1250 and would turn every accented letter into a wrong one); save it as "CSV UTF-8"')
  }
}

/** The separator of a file, from its header line: a comma, a semicolon (a Czech spreadsheet) or a tab, whichever is most outside quotes. */
export function detectSeparator(text) {
  const head = text.replace(/^\uFEFF/, '').split(/\r?\n/)[0]
  const count = { ',': 0, ';': 0, '\t': 0 }
  let quoted = false
  for (const c of head) {
    if (c === '"') quoted = !quoted
    else if (!quoted && c in count) count[c]++
  }
  const [best, n] = Object.entries(count).sort((a, b) => b[1] - a[1])[0]
  return n > 0 ? best : ','
}

/** The records of a file and the line each starts on (1 for the header). */
export function parseCsvWithLines(text, separator = ',') {
  const rows = []
  const lines = []
  let row = []
  let field = ''
  let quoted = false
  let line = 1
  let start = 1
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') (field += '"'), i++
      else if (c === '"') quoted = false
      else {
        if (c === '\n') line++
        field += c
      }
    } else if (c === '"') quoted = true
    else if (c === separator) (row.push(field), (field = ''))
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      lines.push(start)
      row = []
      field = ''
      line++
      start = line
    } else field += c
  }
  if (field !== '' || row.length) (row.push(field), rows.push(row), lines.push(start))
  return { rows, lines }
}

export const parseCsv = (text, separator = ',') => parseCsvWithLines(text, separator).rows

/**
 * A file as objects by column name, whatever its separator and whether or not its fields are quoted; the columns may stand in any
 * order, a spreadsheet may add empty rows. `line` of a record is where it starts in the file.
 */
export function readTable(text) {
  const { rows, lines } = parseCsvWithLines(text, detectSeparator(text))
  const head = (rows[0] ?? []).map((h) => h.trim())
  const lacking = HEADER.filter((h) => !head.includes(h))
  if (lacking.length)
    throw new Error(`this is not the table of texts: the header lacks the columns ${lacking.join(', ')} (it has: ${head.join(', ') || 'nothing'}); write the table with "write" and correct that file`)
  return rows
    .slice(1)
    .map((r, i) => ({ r, line: lines[i + 1] }))
    .filter(({ r }) => r.some((f) => f !== ''))
    .map(({ r, line }) => Object.defineProperty(Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])), 'line', { value: line }))
}

// ---- reading a corrected file against the catalogue ---------------------------------------------------------------------------

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export function diffTable(table, catalogues) {
  const report = { changed: [], unknown: [], missing: [], problems: [], duplicates: [] }
  const keys = new Set(Object.keys(catalogues.cs))
  const seen = new Map()
  for (const row of table) {
    if (seen.has(row.key)) {
      report.duplicates.push({ key: row.key, lines: [seen.get(row.key), row.line] })
      continue
    }
    seen.set(row.key, row.line)
    if (!keys.has(row.key)) {
      report.unknown.push(row.key)
      continue
    }
    for (const lang of LANGS) {
      const was = catalogues[lang][row.key]
      const now = parseCell(row[lang] ?? '')
      if (same(was, now)) continue
      const texts = typeof now === 'string' ? [now] : Object.values(now)
      const lost = placeholdersOf(catalogues.cs[row.key]).filter((p) => !placeholdersOf(now).includes(p))
      const invented = placeholdersOf(now).filter((p) => !placeholdersOf(catalogues.cs[row.key]).includes(p))
      const reason = texts.some((t) => t.includes('\uFFFD'))
        ? 'the text holds a replacement character: the file was not saved as UTF-8'
        : texts.some((t) => /[\r\n]/.test(t))
        ? 'the text holds a line break'
        : shapeProblem(lang, was, now) ??
          (texts.some((t) => t.trim() === '')
            ? 'empty text'
            : lost.length || invented.length
              ? `placeholders differ from the Czech text (lost: ${lost.join(', ') || '-'}; invented: ${invented.join(', ') || '-'})`
              : null)
      if (reason) report.problems.push({ key: row.key, lang, reason })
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
  if ((typeof message === 'string' ? [message] : Object.values(message)).some((t) => /[\r\n]/.test(t))) throw new Error(`the text of ${key} holds a line break`)
  const value = typeof message === 'string' ? quote(message) : `{ ${Object.entries(message).map(([f, t]) => `${f}: ${quote(t)}`).join(', ')} }`
  const line = new RegExp(`^(  ${quote(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}): .*,$`, 'm')
  if (!line.test(source)) throw new Error(`the key ${key} is not in the catalogue source`)
  return source.replace(line, (_, head) => `${head}: ${value},`)
}

// ---- command line ------------------------------------------------------------------------------------------------------------

/** The catalogues of the client, bundled in memory (no temporary file) so plain node can read the TypeScript. */
export async function loadCatalogues() {
  const { build } = await import('esbuild')
  const here = path.dirname(fileURLToPath(import.meta.url))
  const { outputFiles } = await build({
    entryPoints: [path.join(here, '../packages/client/src/i18n/language.ts')],
    bundle: true,
    format: 'esm',
    write: false,
    outfile: 'language.mjs',
    logLevel: 'silent',
  })
  const module = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`)
  return module.CATALOGUES
}

function printReport(report) {
  for (const c of report.changed) console.log(`${c.key} [${c.lang}]\n  was: ${cellOf(c.was)}\n  now: ${cellOf(c.now)}`)
  for (const p of report.problems) console.log(`PROBLEM ${p.key} [${p.lang}]: ${p.reason}`)
  for (const k of report.unknown) console.log(`UNKNOWN key not in the catalogue: ${k}`)
  for (const d of report.duplicates) console.log(`DUPLICATE key ${d.key} stands on lines ${d.lines[0]} and ${d.lines[1]}`)
  for (const k of report.missing) console.log(`MISSING row of the catalogue key: ${k}`)
  console.log(`${report.changed.length} cell(s) differ, ${report.problems.length} problem(s), ${report.unknown.length} unknown, ${report.duplicates.length} duplicate, ${report.missing.length} missing`)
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
  let table
  try {
    table = readTable(decodeUtf8(fs.readFileSync(file)))
  } catch (e) {
    console.error(e.message)
    return 2
  }
  const report = diffTable(table, catalogues)
  printReport(report)
  if (command === 'check') return report.changed.length || report.problems.length || report.unknown.length || report.duplicates.length || report.missing.length ? 1 : 0
  if (report.problems.length || report.unknown.length || report.duplicates.length) {
    console.error('nothing applied: fix the problems, duplicate and unknown keys first')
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
