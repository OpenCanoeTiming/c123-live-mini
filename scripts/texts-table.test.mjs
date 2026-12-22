import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import { CATALOGUES, LANGUAGES } from '../packages/client/src/i18n/language'
import {
  HEADER,
  applyCell,
  buildRows,
  cellOf,
  loadCatalogues,
  decodeUtf8,
  diffTable,
  parseCell,
  parseCsv,
  placeholdersOf,
  readTable,
  toCsv,
} from './texts-table.mjs'

// The table of texts for proof-reading: one row per key of the catalogue, the five languages side by side, where each text
// shows and a note. A corrected file is read back: the cells that differ from the catalogue are reported and can be applied.

const meta = JSON.parse(fs.readFileSync(new URL('./texts-meta.json', import.meta.url), 'utf8'))
const rows = () => buildRows(CATALOGUES, meta)
const byKey = (key) => rows().find((r) => r[0] === key)

describe('texts table: cells', () => {
  it('writes a plural text as its forms and reads it back', () => {
    const message = { one: '{count} race', other: '{count} races' }
    expect(cellOf(message)).toBe('one: {count} race | other: {count} races')
    expect(parseCell(cellOf(message))).toEqual(message)
  })

  it('reads a plural with any spaces around the bars and the colons, and with none', () => {
    const message = { one: '{count} Rennen', other: '{count} Rennen' }
    expect(parseCell('one: {count} Rennen |other: {count} Rennen')).toEqual(message)
    expect(parseCell('one:{count} Rennen|other:{count} Rennen')).toEqual(message)
    expect(parseCell('  one : {count} Rennen  |  other : {count} Rennen ')).toEqual(message)
  })

  it('reads a plain text as it is, even one that holds a colon', () => {
    expect(parseCell('Gate 3: 2 s')).toBe('Gate 3: 2 s')
    expect(parseCell(cellOf('{event} — {app}'))).toBe('{event} — {app}')
  })

  it('names the placeholders of a text and of every form of a plural', () => {
    expect(placeholdersOf('{done} of {total}')).toEqual(['done', 'total'])
    expect(placeholdersOf({ one: '{count} a', other: '{count} b' })).toEqual(['count'])
    expect(placeholdersOf('none')).toEqual([])
  })
})

describe('texts table: csv', () => {
  it('quotes every field and reads quotes, commas and line breaks back', () => {
    const table = [HEADER, ['k', 'where, "here"', 'a\nb', '', '', '', '', 'n']]
    const text = toCsv(table)
    expect(text.startsWith('﻿"key","where it shows"')).toBe(true)
    expect(parseCsv(text)).toEqual(table)
  })
})

describe('texts table: a file saved by a spreadsheet', () => {
  const table = [HEADER, ['k', 'where', 'cs', 'a, b', 'c', 'd', 'e', 'n']]
  const joined = (sep, quote) => table.map((r) => r.map((f) => (quote ? `"${f}"` : f)).join(sep)).join('\r\n') + '\r\n'

  it.each([
    ['a comma', ','],
    ['a semicolon, as a Czech spreadsheet saves it', ';'],
    ['a tab', '\t'],
  ])('reads a file with %s as the separator, quoted or not', (_, sep) => {
    for (const quote of [true, false]) {
      const text = joined(sep, quote)
      // an unquoted field cannot hold its own separator
      const read = readTable(quote || sep !== ',' ? text : text.replace('a, b', 'a b'))
      expect(read).toHaveLength(1)
      expect(read[0].key).toBe('k')
      expect(read[0].en).toBe(quote || sep !== ',' ? 'a, b' : 'a b')
    }
  })

  it('says once, in one message, that the header is not the table of texts', () => {
    expect(() => readTable('"a","b"\n"1","2"\n')).toThrow(/columns/)
    try {
      readTable('"a","b"\n"1","2"\n')
    } catch (e) {
      expect(e.message.split('\n')).toHaveLength(1)
      expect(e.message).toContain('key')
    }
  })
})

describe('texts table: a file that is not UTF-8', () => {
  it('reads the bytes of a UTF-8 file, with or without its byte order mark', () => {
    expect(decodeUtf8(Buffer.from('\uFEFF"key"\n"Jízda"\n'))).toBe('"key"\n"Jízda"\n')
    expect(decodeUtf8(Buffer.from('"Jízda"'))).toBe('"Jízda"')
  })

  it('refuses a file saved in Windows-1250, in one message that says how to save it', () => {
    const windows1250 = Buffer.from([0x22, 0x4a, 0xed, 0x7a, 0x64, 0x61, 0x22]) // "Jízda" with the í of that code page
    expect(() => decodeUtf8(windows1250)).toThrow(/CSV UTF-8/)
    try {
      decodeUtf8(windows1250)
    } catch (e) {
      expect(e.message.split('\n')).toHaveLength(1)
      expect(e.message).toContain('UTF-8')
    }
  })

  it('reports a cell that holds the replacement character, as a problem that applies nothing', () => {
    const table = readTable(toCsv([HEADER, ...rows()]))
    table.find((r) => r.key === 'stage.run').de = 'J\uFFFDzda'
    const report = diffTable(table, CATALOGUES)
    expect(report.changed).toEqual([])
    expect(report.problems).toEqual([{ key: 'stage.run', lang: 'de', reason: expect.stringContaining('UTF-8') }])
  })
})

describe('texts table: rows from the catalogue', () => {
  it('has the columns key, where it shows, cs, en, de, pl, it, note', () => {
    expect(HEADER).toEqual(['key', 'where it shows', 'cs', 'en', 'de', 'pl', 'it', 'note'])
  })

  it('has one row for every key of the catalogue, with its five texts as the catalogue has them', () => {
    const table = rows()
    expect(table.map((r) => r[0])).toEqual(Object.keys(CATALOGUES.cs))
    for (const row of table) {
      for (const lang of LANGUAGES) {
        expect(parseCell(row[HEADER.indexOf(lang)]), `${row[0]} ${lang}`).toEqual(CATALOGUES[lang][row[0]])
      }
    }
  })

  it('says where every key shows, and has a meta entry for no key the catalogue lacks', () => {
    expect(Object.keys(CATALOGUES.cs).filter((k) => !meta[k]?.where)).toEqual([])
    expect(Object.keys(meta).filter((k) => !(k in CATALOGUES.cs))).toEqual([])
  })

  it('includes the words of the design system and the texts of the club filter', () => {
    // a design system text the client writes too has no row of its own: its client key says it is also the design system's
    expect(byKey('startlist.col.name')[HEADER.indexOf('note')]).toContain('results table')
    expect(byKey('ds.eventHeader.back')[HEADER.indexOf('en')]).toBe('Races')
    expect(byKey('club.empty.title')[HEADER.indexOf('de')]).toBe('Für den Verein {club} gibt es hier keine Starter')
    expect(byKey('filter.reset')).toBeDefined()
  })

  it('carries the notes on terms the proposal was not sure of', () => {
    expect(byKey('date.shortDay')[HEADER.indexOf('note')]).toContain('UNSURE (en)')
    expect(byKey('stage.time-trial')[HEADER.indexOf('note')]).toContain('Zeitfahren')
  })

  it('says on every row that Polish and Italian are not proof-read', () => {
    expect(rows().filter((r) => !r[HEADER.indexOf('note')].includes('pl, it: not proof-read'))).toEqual([])
  })

  it('notes the Polish terms the review questioned', () => {
    expect(byKey('calendar.races')[HEADER.indexOf('note')]).toContain('"zawody" is a plural-only noun')
    expect(byKey('startlist.col.order')[HEADER.indexOf('note')]).toContain('"Lp."')
  })

  it('lists the placeholders and the plural rule of a text in its note', () => {
    expect(byKey('club.empty.title')[HEADER.indexOf('note')]).toContain('Placeholders: {club}.')
    expect(byKey('calendar.races')[HEADER.indexOf('note')]).toContain('Plural forms by the rules of each language')
    // said once: the rule is written by the script, not repeated in the notes carried over
    expect(rows().filter((r) => r[HEADER.indexOf('note')].match(/Intl\.PluralRules/g)?.length > 1)).toEqual([])
  })
})

describe('texts table: reading a corrected file back', () => {
  const file = () => readTable(toCsv([HEADER, ...rows()]))

  it('reports no difference for the table as written', () => {
    expect(diffTable(file(), CATALOGUES)).toEqual({ changed: [], unknown: [], missing: [], problems: [], duplicates: [] })
  })

  it('reports a corrected cell by key and language, with both texts', () => {
    const table = file()
    table.find((r) => r.key === 'stage.run').de = 'Durchgang'
    expect(diffTable(table, CATALOGUES).changed).toEqual([{ key: 'stage.run', lang: 'de', was: 'Lauf', now: 'Durchgang' }])
  })

  it('reads a corrected plural form back', () => {
    const table = file()
    table.find((r) => r.key === 'calendar.races').pl = 'one: {count} zawody | few: {count} zawody | many: {count} zawodów | other: {count} zawodu'
    expect(diffTable(table, CATALOGUES).changed).toEqual([
      {
        key: 'calendar.races',
        lang: 'pl',
        was: { one: '{count} zawody', few: '{count} zawody', many: '{count} zawodów', other: '{count} zawodów' },
        now: { one: '{count} zawody', few: '{count} zawody', many: '{count} zawodów', other: '{count} zawodu' },
      },
    ])
  })

  it('does not take a note or a where-it-shows column for a correction', () => {
    const table = file()
    table[0].note = 'changed'
    table[0]['where it shows'] = 'changed'
    expect(diffTable(table, CATALOGUES).changed).toEqual([])
  })

  it('names a cell that loses or invents a placeholder, an empty cell, a key the catalogue lacks and a key that is gone', () => {
    const table = file()
    table.find((r) => r.key === 'list.shown').en = 'Showing {shown}'
    table.find((r) => r.key === 'stage.final').it = ''
    table.find((r) => r.key === 'search.label').cs = 'Hledat {who}'
    table.push({ key: 'no.such.key', cs: 'x', en: 'x', de: 'x', pl: 'x', it: 'x' })
    table.splice(table.findIndex((r) => r.key === 'run.first'), 1)
    const report = diffTable(table, CATALOGUES)
    expect(report.problems.map((p) => `${p.key} ${p.lang}`).sort()).toEqual(['list.shown en', 'search.label cs', 'stage.final it'])
    expect(report.unknown).toEqual(['no.such.key'])
    expect(report.missing).toEqual(['run.first'])
  })
})

describe('texts table: a cell that is not the shape of its catalogue text', () => {
  const file = () => readTable(toCsv([HEADER, ...rows()]))
  const cell = (table, key, lang, text) => {
    table.find((r) => r.key === key)[lang] = text
    return diffTable(table, CATALOGUES)
  }

  it('forgives spaces around the bars of a plural', () => {
    expect(cell(file(), 'calendar.races', 'de', 'one: {count} Rennen |other:{count} Rennen').problems).toEqual([])
  })

  it('reports a plural cell that no longer parses as forms, and applies nothing for it', () => {
    const report = cell(file(), 'calendar.races', 'de', 'one: {count} Rennen, other: {count} Rennen')
    expect(report.changed).toEqual([])
    expect(report.problems).toEqual([{ key: 'calendar.races', lang: 'de', reason: expect.stringContaining('plural') }])
  })

  it('reports a plain text written where the catalogue has a plural, and a plural where it has a text', () => {
    expect(cell(file(), 'calendar.races', 'en', '{count} races').problems.map((p) => p.key)).toEqual(['calendar.races'])
    expect(cell(file(), 'stage.run', 'en', 'one: Run | other: Runs').problems.map((p) => p.key)).toEqual(['stage.run'])
  })

  it('reports a plural that lacks a form its language needs or has one it never uses', () => {
    const noFew = cell(file(), 'calendar.races', 'pl', 'one: {count} zawody | many: {count} zawodów | other: {count} zawodów')
    expect(noFew.problems[0].reason).toContain('few')
    const extra = cell(file(), 'calendar.races', 'de', 'one: {count} Rennen | few: {count} Rennen | other: {count} Rennen')
    expect(extra.problems[0].reason).toContain('few')
  })

  it('reports a line break in a cell, which a one-line label never holds', () => {
    const report = cell(file(), 'stage.run', 'de', 'Lauf\nzwei')
    expect(report.problems).toEqual([{ key: 'stage.run', lang: 'de', reason: expect.stringContaining('line break') }])
    expect(report.changed).toEqual([])
  })

  it('refuses to write a line break into the source', () => {
    expect(() => applyCell("  'stage.run': 'Lauf',\n", 'stage.run', 'a\nb')).toThrow(/line break/)
  })

  it('refuses a key that stands twice, naming the key and both lines', () => {
    const text = toCsv([HEADER, ...rows()])
    const lines = text.split('\n')
    const again = text + lines[2] + '\n'
    const report = diffTable(readTable(again), CATALOGUES)
    const key = rows()[1][0]
    expect(report.duplicates).toEqual([{ key, lines: [3, lines.length] }])
  })
})

describe('texts table: leaves nothing behind', () => {
  it('loads the catalogue without a temporary folder', async () => {
    const before = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('texts-'))
    const loaded = await loadCatalogues()
    expect(Object.keys(loaded)).toEqual(LANGUAGES)
    expect(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('texts-'))).toEqual(before)
  })
})

describe('texts table: applying a correction to the catalogue source', () => {
  const source = [
    'export const de = {',
    "  'stage.run': 'Lauf',",
    "  'calendar.races': { one: '{count} Rennen', other: '{count} Rennen' },",
    '};',
    '',
  ].join('\n')

  it('replaces the text of one key and nothing else', () => {
    expect(applyCell(source, 'stage.run', 'Durchgang')).toBe(source.replace("'Lauf'", "'Durchgang'"))
  })

  it('writes a plural, a text with an apostrophe and a text with a backslash as valid source', () => {
    expect(applyCell(source, 'calendar.races', { one: '{count} Wettkampf', other: '{count} Wettkämpfe' })).toContain(
      "'calendar.races': { one: '{count} Wettkampf', other: '{count} Wettkämpfe' },",
    )
    expect(applyCell(source, 'stage.run', "l'Lauf")).toContain(`'stage.run': "l'Lauf",`)
    expect(applyCell(source, 'stage.run', 'a\\b')).toContain("'stage.run': 'a\\\\b',")
  })

  it('refuses a key the source does not have', () => {
    expect(() => applyCell(source, 'stage.final', 'Finale')).toThrow(/stage\.final/)
  })
})
