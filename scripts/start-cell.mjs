// The start cell of the client's start list, as the real-race check reads and expects it. A round without a linked pair shows one
// time; a linked pair shows both runs, each as a label ("1.", "2.") and a time in elements of their own. Both sides are reduced to
// the times alone, joined by a space.

/** The texts of the innermost elements of a start cell, in document order (runs inside a page: no import is available there). */
export const startCellLeaves = (td) => [...td.querySelectorAll('*')].filter((el) => el.children.length === 0).map((el) => el.textContent.trim())

/** The text a start cell shows, from its leaves: the one time, or the times of the runs of a pair (labels left out). */
export function startCellText(leaves, whole) {
  return leaves.length < 2 ? whole : leaves.filter((_, i) => i % 2 === 1).join(' ')
}

export const readStartCell = (td) => startCellText(startCellLeaves(td), td.textContent.trim())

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
