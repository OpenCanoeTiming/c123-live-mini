/**
 * What takes data away from the store (CONTRACTS §7.2, §8.4): a replace of a
 * Phase's scope and the two deletes. Phases, Entries, Classes and Courses are
 * removed only by a `phase.deleted`, and then only the Phase.
 */
import type { Attempt, PublicStanding, PublicStreamMessage } from '@opencanoetiming/c123-contract';
import type { EventState } from './eventStore';

type ScopeReplaced = Extract<PublicStreamMessage, { type: 'scope.replaced' }>;
type AttemptDeleted = Extract<PublicStreamMessage, { type: 'attempt.deleted' }>;
type PhaseDeleted = Extract<PublicStreamMessage, { type: 'phase.deleted' }>;

/** A Standing's scope names the Phase: `phase`, `heat`, `classification`, a `pair` on either side. */
function namesPhase(s: PublicStanding, phaseId: string): boolean {
  const scope = s.scope;
  return scope.kind === 'pair'
    ? scope.firstPhaseId === phaseId || scope.secondPhaseId === phaseId
    : scope.phaseId === phaseId;
}

function filtered<T>(map: ReadonlyMap<string, T>, keep: (value: T) => boolean): Map<string, T> {
  return new Map([...map].filter(([, v]) => keep(v)));
}

/** A replace, never a merge: the scope's Attempts and Standings absent from the message are removed. */
export function replaceScope(state: EventState, m: ScopeReplaced): EventState {
  const { phaseId } = m.scope;
  const attempts = filtered(state.attempts, (a) => a.phaseId !== phaseId);
  for (const a of m.attempts) attempts.set(a.attemptId, a);
  const standings = filtered(state.standings, (s) => !namesPhase(s, phaseId));
  for (const s of m.standings) standings.set(s.standingKey, s);
  return { ...state, attempts, standings };
}

/** The Attempt, its entries in every Standing its Phase feeds, and its on-course id go; its Entry stays. */
export function deleteAttempt(state: EventState, m: AttemptDeleted): EventState {
  const held: Attempt | undefined = state.attempts.get(m.attemptId);
  if (!held) return state;
  const attempts = new Map(state.attempts);
  attempts.delete(m.attemptId);
  const entryId = held.entry.state === 'known' ? held.entry.value.entryId : null;
  const isIts = (e: PublicStanding['entries'][number]) => (entryId !== null ? e.entryId === entryId : e.bib === held.bib);
  const standings = new Map(
    [...state.standings].map(([key, s]): [string, PublicStanding] =>
      namesPhase(s, held.phaseId) && s.entries.some(isIts) ? [key, { ...s, entries: s.entries.filter((e) => !isIts(e)) }] : [key, s],
    ),
  );
  const onCourse = state.onCourse.attemptIds.includes(m.attemptId)
    ? { ...state.onCourse, attemptIds: state.onCourse.attemptIds.filter((id) => id !== m.attemptId) }
    : state.onCourse;
  return { ...state, attempts, standings, onCourse };
}

/** The Phase, every Attempt of it and every Standing whose scope names it go. */
export function deletePhase(state: EventState, m: PhaseDeleted): EventState {
  const phases = new Map(state.phases);
  phases.delete(m.phaseId);
  return {
    ...state,
    phases,
    attempts: filtered(state.attempts, (a) => a.phaseId !== m.phaseId),
    standings: filtered(state.standings, (s) => !namesPhase(s, m.phaseId)),
  };
}
