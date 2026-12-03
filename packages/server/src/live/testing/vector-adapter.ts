import type {
  AttemptPut,
  AttemptStatus,
  ClassificationPut,
  Entry,
  LivePhase,
  Observed,
  OnCoursePut,
  Outcome,
  PairRole,
  PhasePut,
  PublicStanding,
} from '@opencanoetiming/c123-contract'
import { emptyAttempt, mergeAttempt, mergeEntity, mergeOnCourse, type LiveAttemptRecord } from '../merge.js'
import {
  assembleStandings,
  emptied,
  ownerPhaseId,
  publishable,
  standingKey,
  type StandingAttempt,
  type StandingScope,
} from '../standings.js'
import type { OnCourseState } from '../store.js'
import { wrapEntry, wrapPhase } from '../wrap.js'

// The thin adapter from a tier-1 conformance vector to the live merge (CONFORMANCE-VECTORS §1,
// TEST-ARCHITECTURE §3.1). It holds the harness's own state and reads ids by the file's
// convention, which no deployable does.

export interface VectorElement {
  ingestSeq: number
  observedAt: string
  field?: string
  source?: string
  kind?: string
  value?: unknown
  confidence?: 'authoritative' | 'inferred'
  eventTime?: string
  state?: 'not-yet' | 'unavailable'
  reason?: 'not-configured' | 'source-unreachable' | 'not-applicable'
  attemptId?: string
  scope?: string
  provisionalOverride?: boolean
  push?: string
  body?: unknown
  event?: string
  [key: string]: unknown
}

export interface Vector {
  id: string
  invariant: string
  given: VectorElement[]
  then?: VectorElement[]
  /** A field's scope (§1 "Scope of a field"); a standing-assembly vector's Standing scope. */
  scope?: string | StandingScope
  /** A standing-assembly vector's age category. */
  ageCategoryId?: string
  context?: { attemptId?: string; phase?: string; [key: string]: unknown }
  expect: Record<string, unknown>
  expectSequence?: { afterGivenIndex: number; expect: Record<string, unknown> }[]
}

export interface Unit {
  elements: VectorElement[]
  firstIndex: number
  lastIndex: number
}

export interface Notification {
  type: string
  firstIndex: number
  attemptId?: string
}

const DEFAULT_ATTEMPT = 'K1M_BR1_6:9'
const ENTRY_ID = 'vector-entry'
const ENTRY_ONLY = new Set(['displayName', 'members', 'club', 'nation', 'ageCategoryId', 'eventBib', 'isTeam'])
const PHASE_ONLY = new Set([
  'classId',
  'format',
  'kind',
  'scoringKind',
  'pair',
  'heats',
  'stage',
  'date',
  'courseId',
  'programmeOrder',
  'title',
])
const ON_BOTH = new Set(['status', 'scheduledStart'])

function split(attemptId: string): { phaseId: string; bib: string } {
  const at = attemptId.lastIndexOf(':')
  return { phaseId: attemptId.slice(0, at), bib: attemptId.slice(at + 1) }
}

function isObservation(e: VectorElement): boolean {
  return e.field !== undefined
}

/** §1: `classId` is the part of the id before the format token, which is the next-to-last part. */
function idParts(phaseId: string): { classId: string; token: string } {
  const parts = phaseId.split('_')
  return { classId: parts.slice(0, -2).join('_'), token: parts[parts.length - 2] ?? '' }
}

/** DERIVATIONS §11.3–§11.5 for the tokens the live vectors use; an unknown token is a duration race. */
const FIRST_OF: Record<string, string> = { BR2: 'BR1', HT2: 'HT1', EL2: 'EL1', TR2: 'TR1', SR2: 'SR1', TS2: 'TS1' }
const BEST = new Set(['BR', 'HT', 'EL', 'TR'])

/**
 * What the adapter states for a Phase in its first unit (§1, "Scope of a field"): `classId` and
 * `pair`, and, since the live wire carries no `format`, the structural fields that follow from it.
 */
function statedPhase(phaseId: string): Partial<PhasePut> {
  const { classId, token } = idParts(phaseId)
  if (token.endsWith('ER')) {
    return { classId, kind: 'classification', scoringKind: 'ordinal', stage: 'classification', heats: false, pair: null }
  }
  const combination = BEST.has(token.slice(0, 2)) ? 'best' : 'sum'
  let pair: PairRole | null = null
  if (FIRST_OF[token] !== undefined) {
    const parts = phaseId.split('_')
    parts[parts.length - 2] = FIRST_OF[token]
    pair = { role: 'second', siblingPhaseId: parts.join('_'), combination }
  } else if (Object.values(FIRST_OF).includes(token)) {
    pair = { role: 'first', siblingPhaseId: null, combination }
  }
  return { classId, kind: 'race', scoringKind: 'duration', stage: 'run', heats: false, pair }
}

interface EntryFact {
  entryId: string
  bib: string
  status: AttemptStatus
  placement: { rank: number; order: number } | null
  result?: Outcome
  pairTotal?: number
  ageCategoryId?: string
  provisional: boolean
  underReview: boolean
}

const VECTOR_TIME = '2026-09-15T10:00:00.000Z'

function fact<T>(value: T, provisional: boolean): Observed<T> {
  return { state: 'known', value, observedAt: VECTOR_TIME, source: 'tcp', confidence: 'authoritative', provisional }
}

/**
 * A standing-assembly vector (§1): its resolved Attempt facts on the Phase its scope names, the
 * class's age categories being those the entries carry. Returns the standing as published.
 */
export function assembleVectorStanding(vector: Vector): PublicStanding | undefined {
  const scope = vector.scope as StandingScope
  const phaseId = ownerPhaseId(scope)
  const phase = { phaseId, ...wrapPhase(statedPhase(phaseId), VECTOR_TIME) } as LivePhase
  const facts = (vector.given as unknown as { entries: EntryFact[] }).entries
  const attempts = facts.map((f): StandingAttempt => {
    const { attempt } = emptyAttempt(phaseId, f.bib)
    attempt.status = fact(f.status, false)
    if (f.placement !== null) attempt.placement = fact(f.placement, f.provisional)
    if (f.result !== undefined) attempt.outcome = fact(f.result, f.provisional)
    if (f.pairTotal !== undefined) attempt.pairTotal = fact(f.pairTotal, f.provisional)
    attempt.underReview = fact(f.underReview, false)
    return { attempt, entryId: f.entryId, ageCategoryId: f.ageCategoryId ?? null }
  })
  const categories = [...new Set(facts.flatMap((f) => (f.ageCategoryId === undefined ? [] : [f.ageCategoryId])))]
  const key = standingKey(scope, vector.ageCategoryId ?? null)
  const assembled = assembleStandings({ phase, ageCategories: categories, attempts }, VECTOR_TIME).find((s) => s.standingKey === key)
  return assembled && publishable(undefined, assembled)
}

export class LiveVectorHarness {
  readonly notifications: Notification[] = []
  private readonly attempts = new Map<string, LiveAttemptRecord>()
  private readonly phases = new Map<string, LivePhase>()
  private entry: Entry | undefined
  private onCourse: OnCourseState | undefined
  private readonly classifications = new Map<string, ClassificationPut>()
  private readonly standings = new Map<string, PublicStanding>()

  constructor(private readonly vector: Vector) {}

  /** §1 "Ingest units": consecutive observations with one source and one observedAt are one unit. */
  units(elements: VectorElement[], offset = 0): Unit[] {
    const units: Unit[] = []
    elements.forEach((element, i) => {
      const last = units[units.length - 1]
      const prev = last?.elements[last.elements.length - 1]
      const joins =
        prev !== undefined &&
        isObservation(prev) &&
        isObservation(element) &&
        element.source !== undefined &&
        prev.source === element.source &&
        prev.observedAt === element.observedAt
      if (joins) {
        last.elements.push(element)
        last.lastIndex = offset + i
      } else {
        units.push({ elements: [element], firstIndex: offset + i, lastIndex: offset + i })
      }
    })
    return units
  }

  applyUnit(unit: Unit): void {
    const changed = new Map<string, Notification>()
    const note = (key: string, n: Notification) => changed.set(key, n)
    this.statePhases(unit, note)
    for (const element of unit.elements) {
      if (element.push !== undefined) this.applyPush(element, unit, note)
      else if (element.event === 'delete') this.applyDelete(element, unit, note)
      else if (isObservation(element)) this.applyObservation(element, unit, note)
      else throw new Error(`${this.vector.id}: unsupported element ${JSON.stringify(element)}`)
    }
    this.refreshStandings(unit, note)
    this.notifications.push(...changed.values())
  }

  /** The Phase an element names, by the file's id convention (§1). */
  private namedPhase(e: VectorElement): string | undefined {
    if (e.push === 'classification') return e.phaseId as string
    if (e.push === 'phase') return this.phaseId(this.attemptId())
    if (e.event === 'delete') return this.phaseId(this.attemptId(e))
    if (isObservation(e) && this.target(e.field as string, e.scope ?? this.vector.scope) !== 'entry') {
      return this.phaseId(this.attemptId(e))
    }
    return undefined
  }

  /** §1: a Phase's first unit has `classId` and `pair` stated where no element of it states them. */
  private statePhases(unit: Unit, note: (key: string, n: Notification) => void): void {
    const named = new Set(unit.elements.map((e) => this.namedPhase(e)).filter((id): id is string => id !== undefined))
    for (const phaseId of named) {
      if (this.phases.has(phaseId)) continue
      const own = new Set(
        unit.elements.flatMap((e) =>
          e.push === 'phase' ? Object.keys(e.body as object) : isObservation(e) ? [e.field as string] : [],
        ),
      )
      const stated = Object.fromEntries(Object.entries(statedPhase(phaseId)).filter(([k]) => !own.has(k)))
      this.pushPhase(phaseId, stated, unit.elements[0].observedAt, unit, note)
    }
  }

  /** CONTRACTS §5 through the same assembly and publication as the ingest unit. */
  private refreshStandings(unit: Unit, note: (key: string, n: Notification) => void): void {
    const at = unit.elements[0].observedAt
    for (const [phaseId, phase] of this.phases) {
      const attempts = [...this.attempts.values()]
        .filter((r) => r.attempt.phaseId === phaseId)
        .map(({ attempt }): StandingAttempt => {
          // §1: where no element sets the Attempt's entry pointer, the vector's one Entry is it.
          const entryId = attempt.entry.state === 'known' ? attempt.entry.value.entryId : ENTRY_ID
          const category = entryId === ENTRY_ID ? this.entry?.ageCategoryId : undefined
          return { attempt, entryId, ageCategoryId: category?.state === 'known' ? category.value : null }
        })
      const assembled = new Map(
        assembleStandings({ phase, ageCategories: [], attempts, classification: this.classifications.get(phaseId) }, at).map((s) => [
          s.standingKey,
          s,
        ]),
      )
      const published = [...this.standings.values()].filter((s) => ownerPhaseId(s.scope) === phaseId)
      const keys = new Set([...published.map((s) => s.standingKey), ...assembled.keys()])
      for (const key of keys) {
        const previous = this.standings.get(key)
        const next = publishable(previous, assembled.get(key) ?? emptied(previous as PublicStanding, at))
        if (next === undefined) continue
        this.standings.set(key, next)
        note(`standing:${key}`, { type: 'standing.updated', firstIndex: unit.firstIndex })
      }
    }
  }

  private applyDelete(e: VectorElement, unit: Unit, note: (key: string, n: Notification) => void): void {
    const attemptId = this.attemptId(e)
    if (!this.attempts.delete(attemptId)) return
    note(`deleted:${attemptId}`, { type: 'attempt.deleted', firstIndex: unit.firstIndex, attemptId })
  }

  /** The presented value an `expect` key names (§1 "Scope of a field"). */
  read(key: string): unknown {
    if (key === 'oncourse') return this.onCourse?.attemptIds ?? []
    if (key === 'featuredByUpstream') return this.onCourse?.featuredByUpstream ?? null
    if (key === 'attempts') return [...this.attempts.keys()]
    if (key === 'standing') return Object.fromEntries([...this.standings].map(([k, v]) => [k, v.entries]))
    const dot = key.lastIndexOf('.')
    const attemptId = dot < 0 ? this.attemptId() : key.slice(0, dot)
    const field = dot < 0 ? key : key.slice(dot + 1)
    const target = this.target(field, this.vector.scope)
    if (target === 'entry') return (this.entry as Record<string, unknown> | undefined)?.[field]
    if (target === 'phase') return (this.phases.get(this.phaseId(attemptId)) as Record<string, unknown> | undefined)?.[field]
    return (this.attempts.get(attemptId)?.attempt as Record<string, unknown> | undefined)?.[field]
  }

  private attemptId(element?: VectorElement): string {
    return element?.attemptId ?? this.vector.context?.attemptId ?? DEFAULT_ATTEMPT
  }

  private phaseId(attemptId: string): string {
    return this.vector.context?.phase ?? split(attemptId).phaseId
  }

  private target(field: string, scope: Vector['scope']): 'attempt' | 'entry' | 'phase' {
    if (ENTRY_ONLY.has(field)) return 'entry'
    if (PHASE_ONLY.has(field)) return 'phase'
    if (ON_BOTH.has(field) && scope === 'phase') return 'phase'
    return 'attempt'
  }

  private attemptRecord(attemptId: string): LiveAttemptRecord {
    const { phaseId, bib } = split(attemptId)
    return this.attempts.get(attemptId) ?? emptyAttempt(phaseId, bib)
  }

  private applyObservation(e: VectorElement, unit: Unit, note: (key: string, n: Notification) => void): void {
    const field = e.field as string
    const attemptId = this.attemptId(e)
    const target = this.target(field, e.scope ?? this.vector.scope)
    if (target === 'attempt') {
      const stored = this.attemptRecord(attemptId)
      const { next, changed } = mergeAttempt(stored, { [field]: this.envelope(e) } as AttemptPut)
      const created = !this.attempts.has(attemptId)
      this.attempts.set(attemptId, next)
      if (created || changed.length > 0) {
        note(`attempt:${attemptId}`, { type: 'attempt.updated', firstIndex: unit.firstIndex, attemptId })
      }
      return
    }
    if (e.state !== undefined) throw new Error(`${this.vector.id}: ${e.state} on a ${target} field`)
    // The bridge pushes Entry and Phase fields as bare bodies (§1: "a live adapter feeds the two
    // Phase.status vectors as two Phase pushes").
    if (target === 'entry') this.pushEntry({ [field]: e.value }, e.observedAt, unit, note)
    else this.pushPhase(this.phaseId(attemptId), { [field]: e.value }, e.observedAt, unit, note)
  }

  /** The envelope the bridge states, `provisional` and `confidence` resolved (§1, live list). */
  private envelope(e: VectorElement): Observed<unknown> {
    if (e.state === 'not-yet') return { state: 'not-yet' }
    if (e.state === 'unavailable') return { state: 'unavailable', reason: e.reason ?? 'not-configured' }
    // CONTRACTS §1.2 condition 1: an on-course inference may still move; `status` never does.
    const provisional = e.provisionalOverride ?? (e.kind === 'inference' && e.field !== 'status')
    return {
      state: 'known',
      value: e.value,
      observedAt: e.observedAt,
      ...(e.eventTime !== undefined && { eventTime: e.eventTime }),
      source: e.source as 'tcp' | 'xml' | 'operator-write' | 'bridge',
      confidence: e.confidence ?? 'authoritative',
      provisional,
    }
  }

  private pushEntry(body: object, at: string, unit: Unit, note: (key: string, n: Notification) => void): void {
    const { next, changed } = mergeEntity(this.entry, { entryId: ENTRY_ID, ...wrapEntry(body, at) })
    const created = this.entry === undefined
    this.entry = next
    if (created || changed.length > 0) note('entry', { type: 'entry.updated', firstIndex: unit.firstIndex })
  }

  private pushPhase(phaseId: string, body: object, at: string, unit: Unit, note: (key: string, n: Notification) => void): void {
    const stored = this.phases.get(phaseId)
    const { next, changed } = mergeEntity(stored, { phaseId, ...wrapPhase(body, at) })
    this.phases.set(phaseId, next)
    if (stored === undefined || changed.length > 0) note(`phase:${phaseId}`, { type: 'phase.updated', firstIndex: unit.firstIndex })
  }

  private applyPush(e: VectorElement, unit: Unit, note: (key: string, n: Notification) => void): void {
    const body = e.body as object
    switch (e.push) {
      case 'entry':
        return this.pushEntry(body, e.observedAt, unit, note)
      case 'phase':
        return this.pushPhase(this.phaseId(this.attemptId()), body, e.observedAt, unit, note)
      case 'oncourse': {
        const { next, changed } = mergeOnCourse(this.onCourse, body as OnCoursePut, e.observedAt)
        this.onCourse = next
        // CONTRACTS §8.3: an attemptId not yet pushed is stubbed.
        for (const id of next.attemptIds) if (!this.attempts.has(id)) this.attempts.set(id, this.attemptRecord(id))
        if (changed.length > 0) note('oncourse', { type: 'oncourse.updated', firstIndex: unit.firstIndex })
        return
      }
      case 'classification':
        this.classifications.set(e.phaseId as string, body as ClassificationPut)
        return
      default:
        throw new Error(`${this.vector.id}: unsupported push ${e.push}`)
    }
  }
}
