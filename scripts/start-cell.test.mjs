// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { expectedStartCell, readStartCell } from './start-cell.mjs'

// The start cell of the client's start list: one time for a single run, both runs for a linked pair, each as a label "1." / "2."
// and a time in its own element. The check compares what the client draws with what the on-site data says.

const td = (html) => {
  const el = document.createElement('td')
  el.innerHTML = html
  return el
}
const single = '<span class="time">10:34</span>'
const pair =
  '<span class="runs"><span class="run"><span class="runLabel">1.</span><span class="time">08:37</span></span>' +
  '<span class="run"><span class="runLabel">2.</span><span class="time">10:34</span></span></span>'

describe('race-check: the start cell shown', () => {
  it('reads the one time of a single run', () => {
    expect(readStartCell(td(single))).toBe('10:34')
  })
  it('reads both runs of a linked pair without gluing the labels to the times', () => {
    expect(readStartCell(td(pair))).toBe('08:37 10:34')
  })
  it('reads a cell with no time as its text', () => {
    expect(readStartCell(td('<span class="time">—</span>'))).toBe('—')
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
