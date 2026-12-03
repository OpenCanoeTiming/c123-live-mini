import type { AttemptPut, Entry, LivePhase, Observed, OnCoursePut } from '@opencanoetiming/c123-contract'
import { emptyAttempt, mergeAttempt, mergeEntity, mergeOnCourse, type LiveAttemptRecord } from '../merge.js'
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
  scope?: string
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

export class LiveVectorHarness {
  readonly notifications: Notification[] = []
  private readonly attempts = new Map<string, LiveAttemptRecord>()
  private readonly phases = new Map<string, LivePhase>()
  private entry: Entry | undefined
  private onCourse: OnCourseState | undefined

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
    for (const element of unit.elements) {
      if (element.push !== undefined) this.applyPush(element, unit, note)
      else if (isObservation(element)) this.applyObservation(element, unit, note)
      else throw new Error(`${this.vector.id}: unsupported element ${JSON.stringify(element)}`)
    }
    this.notifications.push(...changed.values())
  }

  /** The presented value an `expect` key names (§1 "Scope of a field"). */
  read(key: string): unknown {
    if (key === 'oncourse') return this.onCourse?.attemptIds ?? []
    if (key === 'featuredByUpstream') return this.onCourse?.featuredByUpstream ?? null
    if (key === 'attempts') return [...this.attempts.keys()]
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

  private target(field: string, scope: string | undefined): 'attempt' | 'entry' | 'phase' {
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
      default:
        throw new Error(`${this.vector.id}: unsupported push ${e.push}`)
    }
  }
}
