import { isDeepStrictEqual } from 'node:util'
import type {
  Attempt,
  AttemptStatus,
  ClassificationPut,
  LivePhase,
  Observed,
  Outcome,
  PublicStanding,
  StandingEntry,
  Timestamp,
} from '@opencanoetiming/c123-contract'

// Standing assembly on the live tier (CONTRACTS §5 steps 1–6). Standings relay upstream's order and
// rank: nothing here ranks, nothing runs step 4's check or step 7, and no standing carries
// `anomalies` (§2.7, §8.4). Pure functions; the ingest unit reads and writes the store.

export type StandingScope = PublicStanding['scope']

/** An Attempt with what the caller resolved of its Entry: the pointer's id and its age category. */
export interface StandingAttempt {
  attempt: Attempt
  /** The Entry the Attempt points to; an Attempt with none is not an entry. */
  entryId: string | undefined
  ageCategoryId: string | null
}

export interface StandingFacts {
  phase: LivePhase
  attempts: readonly StandingAttempt[]
  /** A classification Phase's stored rows (§8.3). */
  classification?: ClassificationPut
}

/** §2.6's declaration order, which orders unplaced entries (§5 step 3). */
const STATUS_ORDER: readonly AttemptStatus[] = [
  'not-started',
  'at-start',
  'on-course',
  'left-without-finish',
  'finished',
  'non-ranked',
  'dns',
  'dnf',
  'dsq',
  'dsq-r',
  'dqb',
  'cap',
  'ral',
  'other',
]
const LIFECYCLE = new Set<AttemptStatus>(['not-started', 'at-start', 'on-course', 'left-without-finish', 'finished'])

export function standingKey(scope: StandingScope, ageCategoryId: string | null): string {
  const category = ageCategoryId ?? 'all'
  switch (scope.kind) {
    case 'pair':
      return `pair:${scope.secondPhaseId}/${category}`
    case 'heat':
      return `heat:${scope.phaseId}:${scope.heat}/${category}`
    default:
      return `${scope.kind}:${scope.phaseId}/${category}`
  }
}

/** The Phase whose changes rebuild the standing: the second Phase for a pair (§5 step 1). */
export function ownerPhaseId(scope: StandingScope): string {
  return scope.kind === 'pair' ? scope.secondPhaseId : scope.phaseId
}

/** Whether the scope names the Phase (a Phase delete removes every such standing, §8.3). */
export function namesPhase(scope: StandingScope, phaseId: string): boolean {
  return scope.kind === 'pair' ? scope.firstPhaseId === phaseId || scope.secondPhaseId === phaseId : scope.phaseId === phaseId
}

function value<T>(o: Observed<T>): T | undefined {
  return o.state === 'known' ? o.value : undefined
}

function isProvisional(o: Observed<unknown>): boolean {
  return o.state === 'known' && o.provisional
}

function isUntimed(a: Attempt): boolean {
  return a.outcome.state === 'unavailable' && a.outcome.reason === 'not-applicable'
}

/**
 * `{ kind: 'pending' }` while pending, running or not yet known, the outcome when it is a result,
 * null only for an untimed row (outcome unavailable, §2.7, §5 step 2).
 */
function result(a: Attempt): Outcome | null {
  const outcome = value(a.outcome)
  if (outcome === undefined) return a.outcome.state === 'unavailable' ? null : { kind: 'pending' }
  return outcome.kind === 'pending' || outcome.kind === 'running' ? { kind: 'pending' } : outcome
}

/** §5 step 3: an outcome other than pending or running, or a mark, and no placement. */
function isUnplacedEntry(a: Attempt): boolean {
  const outcome = value(a.outcome)
  const status = value(a.status)
  return (outcome !== undefined && outcome.kind !== 'pending' && outcome.kind !== 'running') || (status !== undefined && !LIFECYCLE.has(status))
}

function compareBibs(a: string, b: string): number {
  const integer = /^-?\d+$/
  if (integer.test(a) && integer.test(b)) return Number(a) - Number(b)
  return a < b ? -1 : a > b ? 1 : 0
}

function statusIndex(a: Attempt): number {
  const status = value(a.status)
  return status === undefined ? STATUS_ORDER.length : STATUS_ORDER.indexOf(status)
}

interface Row {
  source: StandingAttempt
  entry: StandingEntry
  /** §5 step 6: the value the placement is based on. */
  ranked: number | null
}

function rankedValue(phase: LivePhase, a: Attempt): number | null {
  if (isUntimed(a)) return null
  if (phase.pair?.role === 'second') return value(a.pairTotal) ?? null
  const outcome = value(a.outcome)
  return outcome?.kind === 'duration' ? outcome.totalSeconds : null
}

/** §5 steps 2, 3, 5: the whole-class entries of the Attempts, in order; behindSeconds after. */
function classRows(phase: LivePhase, attempts: readonly StandingAttempt[], scope: StandingScope): Row[] {
  const placed: { row: Row; heat: number; order: number }[] = []
  const unplaced: Row[] = []
  for (const source of attempts) {
    const a = source.attempt
    if (source.entryId === undefined) continue
    const placement = value(a.placement)
    if (placement === undefined && !isUnplacedEntry(a)) continue
    const entry: StandingEntry = {
      entryId: source.entryId,
      bib: a.bib,
      rank: placement?.rank ?? null,
      order: placement?.order ?? null,
      result: result(a),
      ...(scope.kind === 'pair' && { pairTotalSeconds: value(a.pairTotal) ?? null }),
      behindSeconds: null,
      provisional: isProvisional(a.outcome) || isProvisional(a.placement) || isProvisional(a.pairTotal),
      underReview: value(a.underReview) === true,
    }
    const row = { source, entry, ranked: placement === undefined ? null : rankedValue(phase, a) }
    if (placement === undefined) unplaced.push(row)
    else placed.push({ row, heat: scope.kind === 'phase' && phase.heats ? (value(a.heat) ?? Infinity) : 0, order: placement.order })
  }
  placed.sort((x, y) => x.heat - y.heat || x.order - y.order)
  unplaced.sort((x, y) => statusIndex(x.source.attempt) - statusIndex(y.source.attempt) || compareBibs(x.entry.bib, y.entry.bib))
  return [...placed.map((p) => p.row), ...unplaced]
}

/** §5 step 6: against the first-ordered entry, duration scopes only, never negative. */
function withBehind(rows: Row[], duration: boolean): StandingEntry[] {
  const leader = rows[0]?.ranked ?? null
  return rows.map(({ entry, ranked }) => {
    if (!duration || leader === null || ranked === null || ranked < leader) return entry
    return { ...entry, behindSeconds: Math.round((ranked - leader) * 1000) / 1000 }
  })
}

/** §5 step 4: the category's entries in class order; placed ones numbered by position. */
function categoryRows(rows: Row[], ageCategoryId: string): Row[] {
  let position = 0
  return rows
    .filter((r) => r.source.ageCategoryId === ageCategoryId)
    .map((r) => (r.entry.order === null ? r : { ...r, entry: { ...r.entry, rank: ++position, order: position } }))
}

function standing(
  phase: LivePhase,
  scope: StandingScope,
  ageCategoryId: string | null,
  entries: StandingEntry[],
  asOf: Timestamp,
): PublicStanding {
  return { standingKey: standingKey(scope, ageCategoryId), classId: phase.classId, scope, ageCategoryId, asOf, entries }
}

/**
 * Every standing of the Phase's scopes (§5 step 1), dated `ingestTime`; a classification is dated
 * by its rows' `asOf`. A standing with no entry is returned too: `publishable` decides.
 */
export function assembleStandings(facts: StandingFacts, ingestTime: Timestamp): PublicStanding[] {
  const { phase } = facts
  if (phase.kind === 'classification') {
    if (facts.classification === undefined) return []
    const entries = facts.classification.rows.map(
      (r): StandingEntry => ({
        entryId: r.entryId,
        bib: r.bib,
        rank: r.rank,
        order: r.order,
        result: null,
        behindSeconds: null,
        provisional: false,
        underReview: false,
        decidedIn: r.decidedIn,
      }),
    )
    return [standing(phase, { kind: 'classification', phaseId: phase.phaseId }, null, entries, facts.classification.asOf)]
  }

  const duration = phase.scoringKind === 'duration'
  const out: PublicStanding[] = []
  const withCategories = (scope: StandingScope, rows: Row[]) => {
    out.push(standing(phase, scope, null, withBehind(rows, duration), ingestTime))
    if (!duration) return
    // The categories the standing's entries carry, never Class.ageCategories (§5 step 1).
    const categories = new Set(rows.flatMap((r) => (r.source.ageCategoryId === null ? [] : [r.source.ageCategoryId])))
    for (const category of categories) {
      out.push(standing(phase, scope, category, withBehind(categoryRows(rows, category), duration), ingestTime))
    }
  }

  const phaseScope: StandingScope = { kind: 'phase', phaseId: phase.phaseId }
  withCategories(phaseScope, classRows(phase, facts.attempts, phaseScope))

  const sibling = phase.pair?.role === 'second' ? phase.pair.siblingPhaseId : null
  if (sibling !== null) {
    const pairScope: StandingScope = { kind: 'pair', firstPhaseId: sibling, secondPhaseId: phase.phaseId }
    withCategories(pairScope, classRows(phase, facts.attempts, pairScope))
  }

  if (phase.heats) {
    const heats = [...new Set(facts.attempts.flatMap((s) => (s.attempt.heat.state === 'known' ? [s.attempt.heat.value] : [])))]
    for (const heat of heats.sort((a, b) => a - b)) {
      const scope: StandingScope = { kind: 'heat', phaseId: phase.phaseId, heat }
      const inHeat = facts.attempts.filter((s) => value(s.attempt.heat) === heat)
      out.push(standing(phase, scope, null, withBehind(classRows(phase, inHeat, scope), duration), ingestTime))
    }
  }
  return out
}

/** A published standing with its entries removed: it stays published, empty (§5 step 1). */
export function emptied(previous: PublicStanding, ingestTime: Timestamp): PublicStanding {
  return { ...previous, entries: [], asOf: ingestTime }
}

function form(s: PublicStanding): unknown {
  const { asOf: _asOf, ...rest } = s
  return JSON.parse(JSON.stringify(rest))
}

/**
 * The standing to publish, or undefined when nothing is sent: before its first entry, and when
 * its serialised form is the one last published (§5 step 1, §2.7).
 */
export function publishable(previous: PublicStanding | undefined, assembled: PublicStanding): PublicStanding | undefined {
  if (previous === undefined) return assembled.entries.length > 0 ? assembled : undefined
  return isDeepStrictEqual(form(previous), form(assembled)) ? undefined : assembled
}
