import type { LivePhase, PhaseStatus, Timestamp } from '@opencanoetiming/c123-contract'
import type { LiveStoreWriter } from './store.js'
import type { LiveChange } from './unit.js'

// The event's state (CONTRACTS §8.3; RULINGS R-35). Without a person only three rules move it,
// each applied in the ingest unit, in the transaction of the push:
//  - first data: an accepted results push makes an `upcoming` event `live`;
//  - races over: a push that changes the `status` of a race Phase the store already held, or
//    removes one, makes a `live` event `finished` once it has a race Phase and none is held;
//  - racing again: a push that makes a race Phase `running` makes a `finished` event `live`.
// Creating a Phase is no change of a held Phase, so a first burst never finishes an event.
// Nothing moves `official`.

/** The Phase statuses that keep a race open. */
const HELD: ReadonlySet<PhaseStatus> = new Set(['scheduled', 'running', 'paused'])

/** What a push did to the race Phases, as far as the rules read it. */
export interface RaceEffect {
  /** The status of a race Phase already held changed, or a race Phase was removed. */
  heldPhaseChanged: boolean
  /** A race Phase became `running`. */
  raceRunning: boolean
}

const statusOf = (phase: LivePhase): PhaseStatus | undefined => (phase.status.state === 'known' ? phase.status.value : undefined)

/** The race effect of a push, from the touched Phase before and after it. */
export function raceEffect(before: LivePhase | undefined, after: LivePhase | undefined): RaceEffect {
  const was = before?.kind === 'race' ? statusOf(before) : undefined
  const is = after?.kind === 'race' ? statusOf(after) : undefined
  const removed = before?.kind === 'race' && after === undefined
  return {
    heldPhaseChanged: removed || (before?.kind === 'race' && after?.kind === 'race' && was !== is),
    raceRunning: is === 'running' && was !== 'running',
  }
}

/** Whether the races are over: at least one race Phase, and none of them held. */
export function racesOver(raceStatuses: (PhaseStatus | undefined)[]): boolean {
  return raceStatuses.length > 0 && raceStatuses.every((s) => s === undefined || !HELD.has(s))
}

/** Runs the push's change and moves the event's state by the rules, in the same transaction. */
export async function withEventStatus<T>(
  tx: LiveStoreWriter,
  eventId: string,
  change: LiveChange,
  at: Timestamp,
  run: () => Promise<T>,
): Promise<T> {
  const phaseId = change.kind === 'phase' || change.kind === 'phase-delete' ? change.phaseId : undefined
  const before = phaseId === undefined ? undefined : await tx.getPhase(eventId, phaseId)
  const result = await run()
  const after = phaseId === undefined ? undefined : await tx.getPhase(eventId, phaseId)
  const state = await tx.getEventState(eventId)
  if (state === undefined) return result
  const effect = raceEffect(before, after)
  let next = state.status
  if (state.status === 'upcoming') next = 'live'
  else if (state.status === 'live' && effect.heldPhaseChanged) {
    const races = (await tx.listPhases(eventId)).filter((p) => p.kind === 'race').map(statusOf)
    if (racesOver(races)) next = 'finished'
  } else if (state.status === 'finished' && effect.raceRunning) next = 'live'
  if (next !== state.status) await tx.setEventStatus(eventId, next, at)
  return result
}
