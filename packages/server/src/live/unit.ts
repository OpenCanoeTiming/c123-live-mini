import type {
  AttemptPut,
  ClassificationPut,
  ClassPut,
  CoursePut,
  EntryPut,
  OnCoursePut,
  PhaseAttemptsPut,
  PhasePut,
  PublicStanding,
  Timestamp,
} from '@opencanoetiming/c123-contract'
import type { LiveBus, StampedMessage } from './bus.js'
import type { Clock } from './clock.js'
import { emptyAttempt, mergeAttempt, mergeEntity, mergeOnCourse, replaceAttempt } from './merge.js'
import { assembleStandings, emptied, namesPhase, ownerPhaseId, publishable, type StandingAttempt } from './standings.js'
import type { CourseBody, LiveStore, LiveStoreWriter } from './store.js'
import { wrapClass, wrapCourse, wrapEntry, wrapPhase } from './wrap.js'

// One ingest unit (CONTRACTS §1.6, §8.3): one change applied, its removals made, the standings it
// can affect assembled and compared with their last published form, and the resulting messages
// stamped from `seq`, all in one transaction; the bus gets them after the commit.

/** One validated §8.3 request. */
export type LiveChange =
  | { kind: 'class'; classId: string; body: ClassPut }
  | { kind: 'course'; courseId: string; body: CoursePut }
  | { kind: 'phase'; phaseId: string; body: PhasePut }
  | { kind: 'entry'; entryId: string; body: EntryPut }
  | { kind: 'attempt'; phaseId: string; bib: string; body: AttemptPut }
  | { kind: 'attempt-delete'; phaseId: string; bib: string }
  | { kind: 'phase-delete'; phaseId: string }
  | { kind: 'phase-replace'; phaseId: string; body: PhaseAttemptsPut }
  | { kind: 'classification'; phaseId: string; body: ClassificationPut }
  | { kind: 'oncourse'; body: OnCoursePut }

export interface UnitDeps {
  store: LiveStore
  bus: LiveBus
  clock: Clock
}

export interface UnitResult {
  /** In `seq` order: the change's own message first, then `standing.updated`. */
  messages: StampedMessage[]
}

type Unstamped = StampedMessage extends infer M ? (M extends StampedMessage ? Omit<M, 'seq'> : never) : never

export async function ingest(deps: UnitDeps, eventId: string, change: LiveChange): Promise<UnitResult> {
  const ingestTime = new Date(deps.clock.now()).toISOString()
  const messages = await deps.store.transaction(async (tx) => {
    await tx.recordPush(eventId, ingestTime)
    const own: Unstamped[] = []
    const phases = await apply(tx, eventId, change, ingestTime, own)
    const standings = await refresh(tx, eventId, phases, ingestTime)
    if (change.kind === 'phase-replace') {
      const scope = own.find((m) => m.type === 'scope.replaced')
      if (scope?.type === 'scope.replaced') scope.standings = await phaseStandings(tx, eventId, change.phaseId)
    }
    const stamped: StampedMessage[] = []
    for (const m of [...own, ...standings.map((standing): Unstamped => ({ type: 'standing.updated', standing }))]) {
      stamped.push({ ...m, seq: await tx.nextSeq() } as StampedMessage)
    }
    return stamped
  })
  for (const message of messages) deps.bus.publish(eventId, message)
  return { messages }
}

/** Applies the change, pushes its own message and returns the Phases whose standings it can affect. */
async function apply(
  tx: LiveStoreWriter,
  eventId: string,
  change: LiveChange,
  ingestTime: Timestamp,
  own: Unstamped[],
): Promise<string[]> {
  switch (change.kind) {
    case 'class': {
      const stored = await tx.getClass(eventId, change.classId)
      const { next, changed } = mergeEntity(stored, { classId: change.classId, eventId, ...wrapClass(change.body, ingestTime) })
      if (stored !== undefined && changed.length === 0) return []
      await tx.putClass(eventId, next)
      own.push({ type: 'class.updated', classId: next.classId, fields: pick(next, stored ? changed : keysOf(next, 'classId')) })
      return (await tx.listPhases(eventId, next.classId)).map((p) => p.phaseId)
    }
    case 'course': {
      const stored = await tx.getCourse(eventId, change.courseId)
      const base: CourseBody | undefined = stored && { courseId: stored.courseId, eventId: stored.eventId, gates: stored.gates, sectorEndsAfterGate: stored.sectorEndsAfterGate, splitsAfterGate: stored.splitsAfterGate }
      const { next, changed } = mergeEntity(base, { courseId: change.courseId, eventId, ...wrapCourse(change.body, ingestTime) })
      if (stored !== undefined && changed.length === 0) return []
      await tx.putCourse(eventId, next)
      const course = await tx.getCourse(eventId, change.courseId)
      if (course) own.push({ type: 'course.updated', course })
      return []
    }
    case 'phase': {
      const stored = await tx.getPhase(eventId, change.phaseId)
      const { next, changed } = mergeEntity(stored, { phaseId: change.phaseId, ...wrapPhase(change.body, ingestTime) })
      if (stored !== undefined && changed.length === 0) return []
      await tx.putPhase(eventId, next)
      own.push({ type: 'phase.updated', phaseId: next.phaseId, fields: pick(next, stored ? changed : keysOf(next, 'phaseId')) })
      return [next.phaseId]
    }
    case 'entry': {
      const stored = await tx.getEntry(eventId, change.entryId)
      const { next, changed } = mergeEntity(stored, { entryId: change.entryId, ...wrapEntry(change.body, ingestTime) })
      if (stored !== undefined && changed.length === 0) return []
      await tx.putEntry(eventId, next)
      own.push({ type: 'entry.updated', entryId: next.entryId, fields: pick(next, stored ? changed : keysOf(next, 'entryId')) })
      return (await tx.listPhases(eventId, next.classId)).map((p) => p.phaseId)
    }
    case 'attempt': {
      const stored = await tx.getAttemptRecord(eventId, change.phaseId, change.bib)
      const { next, changed } = mergeAttempt(stored ?? emptyAttempt(change.phaseId, change.bib), change.body)
      if (stored !== undefined && changed.length === 0) return []
      await tx.putAttempt(eventId, next.attempt, next.bridgeHeld)
      const fields = stored ? changed : keysOf(next.attempt, 'attemptId')
      own.push({ type: 'attempt.updated', attemptId: next.attempt.attemptId, fields: pick(next.attempt, fields) })
      return [change.phaseId]
    }
    case 'attempt-delete': {
      const stored = await tx.getAttempt(eventId, change.phaseId, change.bib)
      if (stored === undefined) return []
      await tx.deleteAttempt(eventId, change.phaseId, change.bib)
      own.push({ type: 'attempt.deleted', attemptId: stored.attemptId })
      return [change.phaseId]
    }
    case 'phase-delete': {
      // §8.3: the Phase, its Attempts, its classification rows and every standing naming it, with
      // no standing.updated for what is removed.
      let removed = false
      if (await tx.getPhase(eventId, change.phaseId)) {
        await tx.deletePhase(eventId, change.phaseId)
        removed = true
      }
      for (const a of await tx.listAttempts(eventId, change.phaseId)) {
        await tx.deleteAttempt(eventId, a.phaseId, a.bib)
        removed = true
      }
      if (await tx.getClassification(eventId, change.phaseId)) {
        await tx.deleteClassification(eventId, change.phaseId)
        removed = true
      }
      for (const s of await tx.listStandings(eventId)) {
        if (!namesPhase(s.scope, change.phaseId)) continue
        await tx.deleteStanding(eventId, s.standingKey)
        removed = true
      }
      if (removed) own.push({ type: 'phase.deleted', phaseId: change.phaseId })
      return []
    }
    case 'phase-replace': {
      const kept = new Set<string>()
      for (const { bib, ...body } of change.body.attempts) {
        kept.add(bib)
        const stored = await tx.getAttemptRecord(eventId, change.phaseId, bib)
        const { next, changed } = replaceAttempt(stored, change.phaseId, bib, body)
        if (stored === undefined || changed.length > 0) await tx.putAttempt(eventId, next.attempt, next.bridgeHeld)
      }
      for (const a of await tx.listAttempts(eventId, change.phaseId)) {
        if (!kept.has(a.bib)) await tx.deleteAttempt(eventId, a.phaseId, a.bib)
      }
      const attempts = await tx.listAttempts(eventId, change.phaseId)
      own.push({ type: 'scope.replaced', scope: { kind: 'phase', phaseId: change.phaseId }, attempts, standings: [] })
      return [change.phaseId]
    }
    case 'classification': {
      const stored = await tx.getClassification(eventId, change.phaseId)
      if (stored !== undefined && JSON.stringify(stored) === JSON.stringify(change.body)) return []
      await tx.putClassification(eventId, change.phaseId, change.body)
      return [change.phaseId]
    }
    case 'oncourse': {
      const stored = await tx.getOnCourse(eventId)
      const { next, changed } = mergeOnCourse(stored, change.body, ingestTime)
      if (changed.length === 0) return []
      await tx.putOnCourse(eventId, next)
      own.push({ type: 'oncourse.updated', ...next })
      return []
    }
  }
}

/** Assembles the Phases' standings and stores those whose form changed; returns them in key order. */
async function refresh(tx: LiveStoreWriter, eventId: string, phaseIds: string[], ingestTime: Timestamp): Promise<PublicStanding[]> {
  const out: PublicStanding[] = []
  for (const phaseId of phaseIds) {
    // A standing is published no earlier than its Phase (§5 step 1).
    const phase = await tx.getPhase(eventId, phaseId)
    if (phase === undefined) continue
    const cls = await tx.getClass(eventId, phase.classId)
    const categories = cls?.ageCategories.state === 'known' ? cls.ageCategories.value.map((c) => c.ageCategoryId) : []
    const entries = new Map((await tx.listEntries(eventId, phase.classId)).map((e) => [e.entryId, e]))
    const attempts = (await tx.listAttempts(eventId, phaseId)).map((attempt): StandingAttempt => {
      const entryId = attempt.entry.state === 'known' ? attempt.entry.value.entryId : undefined
      const category = entryId === undefined ? undefined : entries.get(entryId)?.ageCategoryId
      return { attempt, entryId, ageCategoryId: category?.state === 'known' ? category.value : null }
    })
    const classification = phase.kind === 'classification' ? await tx.getClassification(eventId, phaseId) : undefined
    const assembled = new Map(
      assembleStandings({ phase, ageCategories: categories, attempts, classification }, ingestTime).map((s) => [s.standingKey, s]),
    )
    const published = new Map((await phaseStandings(tx, eventId, phaseId)).map((s) => [s.standingKey, s]))
    const keys = [...new Set([...published.keys(), ...assembled.keys()])].sort()
    for (const key of keys) {
      const previous = published.get(key)
      const next = publishable(previous, assembled.get(key) ?? emptied(previous as PublicStanding, ingestTime))
      if (next === undefined) continue
      await tx.putStanding(eventId, next)
      out.push(next)
    }
  }
  return out
}

/** The published standings the Phase's changes rebuild. */
async function phaseStandings(tx: LiveStoreWriter, eventId: string, phaseId: string): Promise<PublicStanding[]> {
  return (await tx.listStandings(eventId)).filter((s) => ownerPhaseId(s.scope) === phaseId)
}

function keysOf<T extends object>(value: T, ...omit: string[]): string[] {
  return Object.keys(value).filter((k) => !omit.includes(k))
}

function pick<T extends object>(value: T, keys: string[]): Partial<T> {
  return Object.fromEntries(keys.map((k) => [k, (value as Record<string, unknown>)[k]])) as Partial<T>
}

