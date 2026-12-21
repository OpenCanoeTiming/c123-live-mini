// The start cell of the client's start list, as the real-race check reads and expects it. A round without a linked pair shows one
// time; a linked pair shows both runs, each as a label ("1.", "2.") and a time in elements of their own. Both sides are reduced to
// the times alone, joined by a space.

/**
 * The rows of the start list on the page. It runs inside the page (Playwright sends its source), so it uses nothing but the
 * document and is the one implementation the tests exercise. The start cell is found by the header of its column; a list that
 * has no start column (no rider has a start time) gives `start: null`. In a cell a pair shows a label ("1.", "2.") and a time in
 * elements of their own: only the times are kept, joined by a space.
 */
export function readStartRows() {
  const table = document.querySelector('table.csk-table')
  const headers = table ? [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim()) : []
  const column = headers.indexOf('Start')
  return [...document.querySelectorAll('table.csk-table tbody > tr')].map((tr) => {
    const tds = tr.querySelectorAll('td')
    let start = null
    if (column >= 0 && tds[column]) {
      const leaves = [...tds[column].querySelectorAll('*')].filter((el) => el.children.length === 0).map((el) => el.textContent.trim())
      start = leaves.length < 2 ? tds[column].textContent.trim() : leaves.filter((_, i) => i % 2 === 1).join(' ')
    }
    return {
      order: tds[0]?.textContent.trim() ?? '',
      bib: tr.querySelector('.csk-bib-badge')?.textContent.trim() ?? '',
      name: tr.querySelector('.csk-athlete-name__name')?.textContent.trim() ?? '',
      start,
    }
  })
}

/**
 * A list with no start column shows no start time at all: it equals an expected side that has none (every cell only dashes), and
 * differs from one that has some.
 */
export function shownStarts(rows, expected) {
  return rows.map((row, i) => {
    if (row.start !== null) return row
    const want = expected[i]?.start ?? ''
    return { ...row, start: /^[— ]*$/.test(want) ? want : 'no start column' }
  })
}

const known = (o) => (o && o.state === 'known' ? o.value : null)

/** The start cell the on-site data says for rider `bib` in the list of phase `listedId`; `format` turns an instant into a time of day. */
export function expectedStartCell(data, listedId, bib, format) {
  const listed = data.phases.get(listedId)
  const sibling = listed?.pair?.siblingPhaseId
  const runs = sibling && data.phases.has(sibling) ? (listed.pair.role === 'first' ? [listedId, sibling] : [sibling, listedId]) : [listedId]
  return runs
    .map((id) => {
      const start = known((data.attempts.get(id) ?? []).find((a) => a.bib === bib)?.scheduledStart)
      return start !== null && !Number.isNaN(new Date(start).getTime()) ? format(start) : '—'
    })
    .join(' ')
}
