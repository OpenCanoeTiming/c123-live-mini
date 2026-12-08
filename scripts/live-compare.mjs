// Comparison rules of check:live (scripts/live-check.mjs), kept apart so that tier-1 tests hold them.
// ---- comparison (imported by live-check.mjs) -----------------------------------------------------------------------------------------------------------------

// An observation envelope is compared by `state`, `value` and `reason`; `source`, `observedAt`, `confidence` and `provisional`
// differ by rule for fields the bridge wraps itself.
const isEnvelope = (o) =>
  o !== null && typeof o === 'object' && !Array.isArray(o) && typeof o.state === 'string' &&
  ('observedAt' in o || 'value' in o || 'reason' in o || o.state === 'not-yet')

export function normalise(v) {
  if (Array.isArray(v)) return v.map(normalise)
  if (v === null || typeof v !== 'object') return v
  if (isEnvelope(v)) {
    const out = { state: v.state }
    if ('value' in v) out.value = normalise(v.value)
    if ('reason' in v) out.reason = v.reason
    return out
  }
  const out = {}
  for (const k of Object.keys(v)) out[k] = normalise(v[k])
  return out
}

const show = (v) => (v === undefined ? '<absent>' : JSON.stringify(v))

// Differences between two JSON values as `path: onsite != live` lines.
export function diff(a, b, path = '') {
  if (Object.is(a, b)) return []
  const aObj = a !== null && typeof a === 'object'
  const bObj = b !== null && typeof b === 'object'
  if (!aObj || !bObj || Array.isArray(a) !== Array.isArray(b)) return [`${path || '.'}: ${show(a)} != ${show(b)}`]
  if (Array.isArray(a)) {
    const out = []
    if (a.length !== b.length) out.push(`${path || '.'}: ${a.length} items != ${b.length} items`)
    for (let i = 0; i < Math.min(a.length, b.length); i++) out.push(...diff(a[i], b[i], `${path}[${i}]`))
    return out
  }
  const out = []
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const p = path ? `${path}.${k}` : k
    if (!(k in a)) out.push(`${p}: <absent> != ${show(b[k])}`)
    else if (!(k in b)) out.push(`${p}: ${show(a[k])} != <absent>`)
    else out.push(...diff(a[k], b[k], p))
  }
  return out
}

// CONTRACTS 8.3, bare values are wrapped by the store: the bridge sends null for every on-site state that is not `known`, and live
// serves it as unavailable/not-applicable. In these nullable body fields both sides count as "none" then; `known` must be equal.
export const NULLABLE_PHASE_FIELDS = ['courseId', 'scheduledStart', 'programmeOrder', 'title']
const NONE = { state: 'none' }
export const onsiteNullable = (o, keys) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, keys.includes(k) && v?.state !== 'known' ? NONE : v]))
export const liveNullable = (o, keys) => Object.fromEntries(Object.entries(o).map(([k, v]) =>
  [k, keys.includes(k) && v?.state === 'unavailable' && v.reason === 'not-applicable' ? NONE : v]))

export const COURSE_FIELDS = ['courseId', 'gates', 'sectorEndsAfterGate', 'splitsAfterGate', 'layout', 'slots', 'captions']
const COURSE_LAYOUT_FIELDS = ['layout', 'slots', 'captions']
export const onsiteLayout = (o) => Object.fromEntries(COURSE_FIELDS.map((k) =>
  [k, COURSE_LAYOUT_FIELDS.includes(k) && o[k]?.state !== 'known' ? NONE : o[k]]))
export const liveLayout = (o) => Object.fromEntries(COURSE_FIELDS.map((k) =>
  [k, COURSE_LAYOUT_FIELDS.includes(k) && o[k]?.state === 'not-yet' ? NONE : o[k]]))

export const omit = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)))
export const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]))
const byId = (list, key) => new Map(list.map((x) => [x[key], x]))

// Compare two id-keyed collections: a missing item, an extra one or a different one is a difference.
export function compareSets(label, onsite, live, key, view = (x) => x, liveView = view) {
  const out = []
  const a = byId(onsite, key)
  const b = byId(live, key)
  for (const id of a.keys()) if (!b.has(id)) out.push(`${label} ${id}: missing from live`)
  for (const id of b.keys()) if (!a.has(id)) out.push(`${label} ${id}: extra in live`)
  for (const [id, x] of a) if (b.has(id)) for (const d of diff(normalise(view(x)), normalise(liveView(b.get(id))))) out.push(`${label} ${id}: ${d}`)
  return out
}

// CONTRACTS 8.3: an Entry's club, nation and eventBib are nullable bare fields of the bridge's push, wrapped like a Phase's.
const NULLABLE_ENTRY_FIELDS = ['club', 'nation', 'eventBib']
const ENTRY_FIELDS = ['displayName', 'club', 'nation', 'eventBib', 'members']
const entryMembers = (e) => (e.members?.value ?? []).map((m) => pick(m, ['givenName', 'familyName', 'birthYear', 'externalId']))

/** The Entries of one class, each whole: name, club, nation, bib and members; a line names the field that differs. */
export function compareEntries(classId, onsite, live) {
  return compareSets(`entries ${classId}: entry`, onsite, live, 'entryId',
    (e) => ({ ...onsiteNullable(pick(e, ENTRY_FIELDS), NULLABLE_ENTRY_FIELDS), members: entryMembers(e) }),
    (e) => ({ ...liveNullable(pick(e, ENTRY_FIELDS), NULLABLE_ENTRY_FIELDS), members: entryMembers(e) }))
}

/**
 * One sample of the on-course order while riders are on course: the on-site set read before and after the live read, and the
 * bridge's pendingResources read in between. Compared only when the on-site set (its attempts and asOf) did not change around the
 * live read and nothing was pending, so live must hold the same list; a set of fewer than two riders has no order. null: not
 * compared; else the riders and the difference (null when the lists are equal).
 */
export function onCourseOrderSample({ before, pending, live, after }) {
  const ids = (r) => r.attempts.map((x) => x.attemptId)
  if (pending !== 0 || before.asOf !== after.asOf || ids(before).join(',') !== ids(after).join(',')) return null
  if (ids(before).length < 2) return null
  const a = ids(before).join(',')
  const b = ids(live).join(',')
  return { riders: ids(before).length, difference: a === b ? null : `order: on-site [${a}] != live [${b}]` }
}
