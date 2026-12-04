import { isDeepStrictEqual } from 'node:util'
import type { Attempt, AttemptPut, Observed, OnCoursePut, Timestamp } from '@opencanoetiming/c123-contract'
import type { OnCourseState } from './store.js'

// The live tier's merge (CONTRACTS §8.3 "Merge on the live tier", §8.5): pure functions from the
// stored resource and one push to the new resource and the names of the fields that changed.
// No I/O and no clock read; the order of calls is the ingest order (INV-6).

export type AttemptField = keyof AttemptPut
type Envelope = Observed<unknown>

/** Every Observed field of an Attempt (CONTRACTS §2.6). */
export const ATTEMPT_FIELDS = [
  'entry',
  'run',
  'startOrder',
  'scheduledStart',
  'heat',
  'startLane',
  'status',
  'outcome',
  'gates',
  'splits',
  'faults',
  'courseOrder',
  'timeToBeat',
  'placement',
  'pairTotal',
  'countingRun',
  'underReview',
  'qualified',
] as const satisfies readonly AttemptField[]

const NOT_YET = { state: 'not-yet' } as const

/**
 * A stored Attempt and, for each field an `operator-write` presents, the bridge's envelope held
 * when the write arrived: only a bridge observation that changes it displaces the write
 * (CONTRACTS §4 INV-2 rule 4, §8.5).
 */
export interface LiveAttemptRecord {
  attempt: Attempt
  bridgeHeld: Partial<Record<AttemptField, Envelope>>
}

export interface Merged<T> {
  next: T
  changed: string[]
}

/** Equal for INV-5: the same envelope, whenever it was observed. */
function sameContent(a: unknown, b: unknown): boolean {
  if (isEnvelope(a) && isEnvelope(b)) {
    const { observedAt: _a, ...restA } = a as Record<string, unknown>
    const { observedAt: _b, ...restB } = b as Record<string, unknown>
    return isDeepStrictEqual(restA, restB)
  }
  return isDeepStrictEqual(a, b)
}

/**
 * The same value for INV-2 rule 4: `state`, a known `value` and an `unavailable` reason. A
 * re-delivery of the value the bridge held never displaces an assertion, whatever its envelope.
 */
function sameValue(a: Envelope, b: Envelope): boolean {
  if (a.state !== b.state) return false
  if (a.state === 'known' && b.state === 'known') return isDeepStrictEqual(a.value, b.value)
  if (a.state === 'unavailable' && b.state === 'unavailable') return a.reason === b.reason
  return true
}

function isEnvelope(x: unknown): boolean {
  return typeof x === 'object' && x !== null && typeof (x as { state?: unknown }).state === 'string'
}

function isOperatorWrite(e: Envelope): boolean {
  return e.state === 'known' && e.source === 'operator-write'
}

function lowersRun(current: Envelope, incoming: Envelope): boolean {
  return (
    current.state === 'known' && incoming.state === 'known' && (incoming.value as number) < (current.value as number)
  )
}

export function emptyAttempt(phaseId: string, bib: string): LiveAttemptRecord {
  const attempt: Record<string, unknown> = { attemptId: `${phaseId}:${bib}`, phaseId, bib }
  for (const field of ATTEMPT_FIELDS) attempt[field] = NOT_YET
  return { attempt: attempt as Attempt, bridgeHeld: {} }
}

function present(
  field: AttemptField,
  current: Envelope,
  incoming: Envelope,
  held: Partial<Record<AttemptField, Envelope>>,
): Envelope {
  if (field === 'run' && lowersRun(current, incoming)) return current
  if (isOperatorWrite(incoming)) {
    if (!isOperatorWrite(current)) held[field] = current
    return incoming
  }
  const bridge = held[field]
  if (bridge !== undefined) {
    if (sameValue(bridge, incoming)) return current
    delete held[field]
  }
  return incoming
}

/** A partial Attempt push: an omitted field is untouched, an explicit `not-yet` resets it. */
export function mergeAttempt(stored: LiveAttemptRecord, push: AttemptPut): Merged<LiveAttemptRecord> {
  const attempt: Record<string, unknown> = { ...stored.attempt }
  const held = { ...stored.bridgeHeld }
  const changed: string[] = []
  for (const field of ATTEMPT_FIELDS) {
    const incoming = push[field] as Envelope | undefined
    if (incoming === undefined) continue
    const current = (stored.attempt[field] ?? NOT_YET) as Envelope
    const next = present(field, current, incoming, held)
    if (!sameContent(current, next)) {
      attempt[field] = next
      changed.push(field)
    }
  }
  return { next: { attempt: attempt as Attempt, bridgeHeld: held }, changed }
}

/** One Attempt of a Phase replace: the body states the whole Attempt, a field it omits is `not-yet`. */
export function replaceAttempt(
  stored: LiveAttemptRecord | undefined,
  phaseId: string,
  bib: string,
  push: AttemptPut,
): Merged<LiveAttemptRecord> {
  const whole: Record<string, unknown> = {}
  for (const field of ATTEMPT_FIELDS) whole[field] = push[field] ?? NOT_YET
  return mergeAttempt(stored ?? emptyAttempt(phaseId, bib), whole as AttemptPut)
}

/**
 * A wrapped Class, Phase, Entry or Course body (`wrap.ts`) over the stored resource. Validation
 * hands the store whole bodies, so a resource created here is complete.
 */
export function mergeEntity<T extends object>(stored: T | undefined, incoming: Partial<T>): Merged<T> {
  const defined = Object.entries(incoming).filter(([, v]) => v !== undefined)
  if (stored === undefined) return { next: Object.fromEntries(defined) as T, changed: defined.map(([k]) => k) }
  const next: Record<string, unknown> = { ...(stored as Record<string, unknown>) }
  const changed: string[] = []
  for (const [key, value] of defined) {
    if (!sameContent(next[key], value)) {
      next[key] = value
      changed.push(key)
    }
  }
  return { next: next as T, changed }
}

/** The on-course set, replaced whole; `asOf` is the ingest time of the push that changed it. */
export function mergeOnCourse(
  stored: OnCourseState | undefined,
  body: OnCoursePut,
  ingestTime: Timestamp,
): Merged<OnCourseState> {
  const changed: string[] = []
  if (!isDeepStrictEqual(stored?.attemptIds, body.attemptIds)) changed.push('attemptIds')
  if (stored?.featuredByUpstream !== body.featuredByUpstream) changed.push('featuredByUpstream')
  if (stored !== undefined && changed.length === 0) return { next: stored, changed }
  return { next: { attemptIds: [...body.attemptIds], featuredByUpstream: body.featuredByUpstream, asOf: ingestTime }, changed }
}
