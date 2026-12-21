// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { expectedStartCell, readStartRows, shownStarts } from './start-cell.mjs'

// The start cell of the client's start list: one time for a single run, both runs for a linked pair, each as a label "1." / "2."
// and a time in its own element. The check compares what the client draws with what the on-site data says.

const table = (head, rows) => {
  document.body.innerHTML =
    '<table class="csk-table"><thead><tr>' + head.map((h) => `<th>${h}</th>`).join('') + '</tr></thead><tbody>' +
    rows.map((cells) => '<tr>' + cells.map((c) => `<td>${c}</td>`).join('') + '</tr>').join('') + '</tbody></table>'
}
const name = '<span class="csk-bib-badge">7</span><span class="csk-athlete-name__name">Novak</span>'
const single = '<span class="time">10:34</span>'
const pair =
  '<span class="runs"><span class="run"><span class="runLabel">1.</span><span class="time">08:37</span></span>' +
  '<span class="run"><span class="runLabel">2.</span><span class="time">10:34</span></span></span>'
const withStart = ['Poř.', 'St. č.', 'Závodník', 'Start']

describe('race-check: the start cell shown', () => {
  it('reads the one time of a single run', () => {
    table(withStart, [['1', '7', name, single]])
    expect(readStartRows()).toEqual([{ order: '1', bib: '7', name: 'Novak', start: '10:34' }])
  })
  it('reads both runs of a linked pair without gluing the labels to the times', () => {
    table(withStart, [['1', '7', name, pair]])
    expect(readStartRows()[0].start).toBe('08:37 10:34')
  })
  it('reads a cell with no time as its text', () => {
    table(withStart, [['1', '7', name, '<span class="time">—</span>']])
    expect(readStartRows()[0].start).toBe('—')
  })
  it('finds the start cell by its column, not by position', () => {
    table(['Poř.', 'Start', 'St. č.', 'Závodník'], [['1', single, '7', name]])
    expect(readStartRows()[0].start).toBe('10:34')
  })
  it('reports a list with no start column as having none, not as the name cell', () => {
    table(['Poř.', 'St. č.', 'Závodník'], [['1', '7', name]])
    expect(readStartRows()[0].start).toBeNull()
  })
})

describe('race-check: a list with no start column', () => {
  const shown = [{ order: '1', bib: '7', name: 'Novak', start: null }]
  it('equals an expected side with no start times', () => {
    expect(shownStarts(shown, [{ start: '— —' }])).toEqual([{ order: '1', bib: '7', name: 'Novak', start: '— —' }])
    expect(shownStarts(shown, [{ start: '—' }])[0].start).toBe('—')
  })
  it('differs from an expected side with a start time', () => {
    expect(shownStarts(shown, [{ start: '08:37 10:34' }])[0].start).toBe('no start column')
  })
  it('leaves a list with a start column as it is', () => {
    const rows = [{ order: '1', bib: '7', name: 'Novak', start: '10:34' }]
    expect(shownStarts(rows, [{ start: '10:34' }])).toEqual(rows)
  })
})

const at = (iso) => ({ state: 'known', value: iso })
const attempt = (phaseId, bib, iso) => ({ phaseId, bib, scheduledStart: iso ? at(iso) : { state: 'unknown' } })
const hhmm = (iso) => iso.slice(11, 16)

describe('race-check: the start cell expected', () => {
  const data = {
    phases: new Map([
      ['r-1', { phaseId: 'r-1', pair: { role: 'first', siblingPhaseId: 'r-2' } }],
      ['r-2', { phaseId: 'r-2', pair: { role: 'second', siblingPhaseId: 'r-1' } }],
      ['f', { phaseId: 'f', pair: null }],
    ]),
    attempts: new Map([
      ['r-1', [attempt('r-1', '7', '2026-04-18T08:37:00Z')]],
      ['r-2', [attempt('r-2', '7', '2026-04-18T10:34:00Z')]],
      ['f', [attempt('f', '7', '2026-04-18T12:05:00Z')]],
    ]),
  }
  const fmt = (iso) => hhmm(iso)

  it('is the time of a round without a pair', () => {
    expect(expectedStartCell(data, 'f', '7', fmt)).toBe('12:05')
  })
  it('is both runs, first then second, whichever run is listed', () => {
    expect(expectedStartCell(data, 'r-1', '7', fmt)).toBe('08:37 10:34')
    expect(expectedStartCell(data, 'r-2', '7', fmt)).toBe('08:37 10:34')
  })
  it('shows a dash for a run in which the rider has no start time', () => {
    expect(expectedStartCell(data, 'r-1', '9', fmt)).toBe('— —')
  })
})
