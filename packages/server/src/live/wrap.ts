import type {
  Class,
  ClassPut,
  CoursePut,
  Entry,
  EntryPut,
  LivePhase,
  Observed,
  PhasePut,
  Timestamp,
} from '@opencanoetiming/c123-contract'
import type { CourseBody } from './store.js'

// Bare Class, Phase, Entry and Course bodies wrapped by the store (CONTRACTS §8.3 "Bare values are
// wrapped by the store"). A nested value (a member's externalId, pair.siblingPhaseId) is never
// wrapped again (§1.2).

export function bridgeKnown<T>(value: T, ingestTime: Timestamp): Observed<T> {
  return { state: 'known', value, observedAt: ingestTime, source: 'bridge', confidence: 'authoritative', provisional: false }
}

const NOT_APPLICABLE = { state: 'unavailable', reason: 'not-applicable' } as const

interface Shape {
  structural: readonly string[]
  observed: readonly string[]
  nullable: readonly string[]
}

function wrapBody(body: object, shape: Shape, ingestTime: Timestamp): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined) continue
    if (shape.structural.includes(key)) out[key] = value
    else if (shape.observed.includes(key)) {
      out[key] = value === null && shape.nullable.includes(key) ? NOT_APPLICABLE : bridgeKnown(value, ingestTime)
    }
  }
  return out
}

const CLASS: Shape = { structural: ['code', 'discipline'], observed: ['name', 'ageCategories'], nullable: [] }
const PHASE: Shape = {
  structural: ['classId', 'kind', 'stage', 'scoringKind', 'pair', 'heats', 'date'],
  observed: ['courseId', 'scheduledStart', 'programmeOrder', 'title', 'status'],
  nullable: ['courseId', 'scheduledStart', 'programmeOrder', 'title'],
}
const ENTRY: Shape = {
  structural: ['classId'],
  observed: ['displayName', 'members', 'club', 'nation', 'ageCategoryId', 'eventBib', 'isTeam'],
  nullable: ['club', 'nation', 'ageCategoryId', 'eventBib'],
}
const COURSE: Shape = { structural: [], observed: ['gates', 'sectorEndsAfterGate', 'splitsAfterGate'], nullable: [] }

export function wrapClass(body: Partial<ClassPut>, ingestTime: Timestamp): Partial<Omit<Class, 'classId' | 'eventId'>> {
  return wrapBody(body, CLASS, ingestTime)
}

export function wrapPhase(body: Partial<PhasePut>, ingestTime: Timestamp): Partial<Omit<LivePhase, 'phaseId'>> {
  return wrapBody(body, PHASE, ingestTime)
}

export function wrapEntry(body: Partial<EntryPut>, ingestTime: Timestamp): Partial<Omit<Entry, 'entryId'>> {
  return wrapBody(body, ENTRY, ingestTime)
}

export function wrapCourse(
  body: Partial<CoursePut>,
  ingestTime: Timestamp,
): Partial<Omit<CourseBody, 'courseId' | 'eventId'>> {
  return wrapBody(body, COURSE, ingestTime)
}
