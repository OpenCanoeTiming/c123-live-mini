import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { CATALOGUES, LANGUAGES } from '../packages/client/src/i18n/language'
import {
  HEADER,
  applyCell,
  buildRows,
  cellOf,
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
    expect(diffTable(file(), CATALOGUES)).toEqual({ changed: [], unknown: [], missing: [], problems: [] })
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
