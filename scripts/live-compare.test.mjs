import { describe, expect, it } from 'vitest'
import { compareEntries, onCourseOrderSample } from './live-compare.mjs'

// check:live compares the whole Entry (c123-live-mini#348, M5 exit review claim 2): the reviewer changed an Entry's displayName,
// club, nation and eventBib on live and the check still passed, since it compared members only.
const known = (value, source = 'xml') => ({ state: 'known', value, source, observedAt: '2026-04-19T09:00:00.000Z' })
const onsiteEntry = (over = {}) => ({
  entryId: 'K1M:12',
  classId: 'K1M',
  displayName: known('NOVÁK Jan'),
  club: known('USK Praha'),
  nation: { state: 'unavailable', reason: 'not-provided', observedAt: '2026-04-19T09:00:00.000Z' },
  eventBib: known('12'),
  isTeam: known(false),
  members: known([{ givenName: 'Jan', familyName: 'NOVÁK', birthYear: 2001, externalId: '10234' }]),
  ...over,
})
// What live serves for it: the bridge's own envelopes, a null field as unavailable/not-applicable (CONTRACTS 8.3).
const liveEntry = (over = {}) => ({
  entryId: 'K1M:12',
  classId: 'K1M',
  displayName: known('NOVÁK Jan', 'bridge'),
  club: known('USK Praha', 'bridge'),
  nation: { state: 'unavailable', reason: 'not-applicable' },
  eventBib: known('12', 'bridge'),
  isTeam: known(false, 'bridge'),
  members: known([{ givenName: 'Jan', familyName: 'NOVÁK', birthYear: 2001, externalId: '10234' }], 'bridge'),
  ...over,
})

describe('live-check: the whole Entry', () => {
  it('finds no difference where only source and observedAt differ and a null field is not-applicable on live', () => {
    expect(compareEntries('K1M', [onsiteEntry()], [liveEntry()])).toEqual([])
  })

  it.each([
    ['displayName', { displayName: known('NOVÁK Petr', 'bridge') }],
    ['club', { club: known('Dukla Praha', 'bridge') }],
    ['nation', { nation: known('CZE', 'bridge') }],
    ['eventBib', { eventBib: known('99', 'bridge') }],
  ])('names %s when it differs on live', (field, over) => {
    const d = compareEntries('K1M', [onsiteEntry()], [liveEntry(over)])
    expect(d.length).toBeGreaterThan(0)
    for (const line of d) expect(line).toMatch(new RegExp(`K1M:12: ${field}\\b`))
  })

  it('names every changed field of the reviewer negative', () => {
    const d = compareEntries('K1M', [onsiteEntry()], [
      liveEntry({ displayName: known('X', 'bridge'), club: known('Y', 'bridge'), nation: known('SVK', 'bridge'), eventBib: known('7', 'bridge') }),
    ])
    expect(d.join('\n')).toMatch(/displayName/)
    expect(d.join('\n')).toMatch(/club/)
    expect(d.join('\n')).toMatch(/nation/)
    expect(d.join('\n')).toMatch(/eventBib/)
  })

  it('still names a member that differs', () => {
    const d = compareEntries('K1M', [onsiteEntry()], [
      liveEntry({ members: known([{ givenName: 'Jan', familyName: 'NOVAK', birthYear: 2001, externalId: '10234' }], 'bridge') }),
    ])
    expect(d.join('\n')).toMatch(/members.*familyName/)
  })

  it('tells a missing and an extra Entry', () => {
    expect(compareEntries('K1M', [onsiteEntry()], [])).toEqual(['entries K1M: entry K1M:12: missing from live'])
    expect(compareEntries('K1M', [], [liveEntry()])).toEqual(['entries K1M: entry K1M:12: extra in live'])
  })
})

// The order of the on-course set while riders are on course (claim 3): compared at a sample where the on-site set did not change
// between the reads around the live read and the bridge had nothing pending, so live must hold the same list.
const set = (ids, asOf = '2026-04-19T09:10:00.000Z') => ({ attempts: ids.map((attemptId) => ({ attemptId })), asOf })

describe('live-check: on-course order at a sample during the replay', () => {
  it('compares an equal list and finds no difference', () => {
    const s = set(['K1M_BR1_19:57', 'K1M_BR1_19:58'])
    expect(onCourseOrderSample({ before: s, pending: 0, live: set(['K1M_BR1_19:57', 'K1M_BR1_19:58'], null), after: s })).toEqual({
      riders: 2,
      difference: null,
    })
  })

  it('reports the order when live holds the same riders reordered', () => {
    const s = set(['K1M_BR1_19:57', 'K1M_BR1_19:58', 'K1M_BR1_19:59'])
    const r = onCourseOrderSample({ before: s, pending: 0, live: set(['K1M_BR1_19:59', 'K1M_BR1_19:58', 'K1M_BR1_19:57']), after: s })
    expect(r.riders).toBe(3)
    expect(r.difference).toContain('K1M_BR1_19:57,K1M_BR1_19:58,K1M_BR1_19:59')
    expect(r.difference).toContain('K1M_BR1_19:59,K1M_BR1_19:58,K1M_BR1_19:57')
  })

  it('does not compare while the bridge has something pending', () => {
    const s = set(['K1M_BR1_19:57', 'K1M_BR1_19:58'])
    expect(onCourseOrderSample({ before: s, pending: 2, live: set(['K1M_BR1_19:58', 'K1M_BR1_19:57']), after: s })).toBeNull()
  })

  it('does not compare when the on-site set changed around the live read', () => {
    const before = set(['K1M_BR1_19:57', 'K1M_BR1_19:58'], '2026-04-19T09:10:00.000Z')
    const after = set(['K1M_BR1_19:58', 'K1M_BR1_19:57'], '2026-04-19T09:10:01.000Z')
    expect(onCourseOrderSample({ before, pending: 0, live: set(['K1M_BR1_19:58', 'K1M_BR1_19:57']), after })).toBeNull()
  })

  it('does not count a set of fewer than two riders as an order', () => {
    const s = set(['K1M_BR1_19:57'])
    expect(onCourseOrderSample({ before: s, pending: 0, live: set(['K1M_BR1_19:57']), after: s })).toBeNull()
  })
})
