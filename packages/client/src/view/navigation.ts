/**
 * The navigation of an event page, pure (CO L27, L28, L47, L73, L93, L111,
 * L312, L321): the rounds listed, the days from each
 * Phase's own `date`, the classes in programme order, and which race is open.
 *
 * Structure comes only from the Phase's own fields; no id is parsed.
 */
import type { LivePhase, PublicStanding } from '@opencanoetiming/c123-contract';
import type { I18n } from '../i18n';
import type { EventState } from '../store/eventStore';
import { phaseLabel } from './labels';

/** One round of a class as the page lists it: a Phase, or the two runs of a pair as its second. */
export type Round = {
  phaseId: string;
  classId: string;
  date: string;
  label: string;
  phase: LivePhase;
};

type Structure = Pick<EventState, 'classes' | 'phases'>;

function order(p: LivePhase): number {
  return p.programmeOrder.state === 'known' ? p.programmeOrder.value : Number.POSITIVE_INFINITY;
}

/** The second run that names `phaseId` as its first, if any. */
function namingSecond(state: Structure, phaseId: string): LivePhase | undefined {
  for (const p of state.phases.values()) {
    if (p.pair?.role === 'second' && p.pair.siblingPhaseId === phaseId) return p;
  }
  return undefined;
}

function shown(state: Structure, p: LivePhase): boolean {
  if (p.kind === 'classification') return false;
  // Kayak Cross races are not listed: Kayak Cross on live is not built yet.
  if (state.classes.get(p.classId)?.discipline === 'cross') return false;
  // As today: the first run is one round with its second once a second run names it.
  if (p.pair?.role === 'first' && namingSecond(state, p.phaseId)) return false;
  return true;
}

/** The Phases listed as rounds, in programme order (a round without one last). */
export function listedPhases(state: Structure): LivePhase[] {
  return [...state.phases.values()]
    .filter((p) => shown(state, p))
    .map((p, i) => ({ p, i }))
    .sort((a, b) => order(a.p) - order(b.p) || a.i - b.i)
    .map(({ p }) => p);
}

/** Every listed round of the event, in programme order (a round without one last). */
export function listedRounds(state: Structure, i18n: I18n): Round[] {
  return listedPhases(state).map((p) => ({ phaseId: p.phaseId, classId: p.classId, date: p.date, label: phaseLabel(p, i18n), phase: p }));
}

/** The listed round a Phase belongs to: itself, or the second run naming it; `null` if none. */
export function roundOf(state: Structure, phaseId: string): string | null {
  const p = state.phases.get(phaseId);
  if (!p) return null;
  if (shown(state, p)) return p.phaseId;
  if (p.pair?.role === 'first') {
    const second = namingSecond(state, phaseId);
    if (second && shown(state, second)) return second.phaseId;
  }
  return null;
}

/** The days of the rounds, from each Phase's own `date`, ascending. */
export function eventDays(rounds: Round[]): string[] {
  return [...new Set(rounds.map((r) => r.date))].sort();
}

/** The classes of the rounds, in programme order: by the first of all their Phases, as today. */
export function classIds(state: Structure, rounds: Round[]): string[] {
  const first = new Map<string, number>();
  for (const p of state.phases.values()) first.set(p.classId, Math.min(first.get(p.classId) ?? Infinity, order(p)));
  const ids = [...new Set(rounds.map((r) => r.classId))];
  return ids
    .map((id, i) => ({ id, i }))
    .sort((a, b) => (first.get(a.id) ?? Infinity) - (first.get(b.id) ?? Infinity) || a.i - b.i)
    .map(({ id }) => id);
}

/** The Phase a Standing belongs to; a pair's is its second run. */
function scopePhaseId(scope: PublicStanding['scope']): string {
  return scope.kind === 'pair' ? scope.secondPhaseId : scope.phaseId;
}

/**
 * The race the address names, else the round of the first on-course Attempt the store holds; `null`
 * when neither says (then the Standings do, which a page may not have read yet).
 */
export function openWithoutStandings(state: EventState, addressPhaseId: string | null): string | null {
  if (addressPhaseId !== null) {
    const chosen = roundOf(state, addressPhaseId);
    if (chosen) return chosen;
  }
  for (const attemptId of state.onCourse.attemptIds) {
    const attempt = state.attempts.get(attemptId);
    const round = attempt ? roundOf(state, attempt.phaseId) : null;
    if (round) return round;
  }
  return null;
}

/**
 * Which race is open (CO L73, L111): the race of the address (the spectator's
 * choice); else the round of the first on-course Attempt; else the round whose
 * Standing changed last (`asOf`); else the first round. A race of the address
 * that does not exist, or no longer does, falls back to that default.
 */
export function openPhase(state: EventState, addressPhaseId: string | null): string | null {
  const named = openWithoutStandings(state, addressPhaseId);
  if (named !== null) return named;
  const latest = [...state.standings.values()].sort((a, b) => Date.parse(b.asOf) - Date.parse(a.asOf));
  for (const s of latest) {
    const round = roundOf(state, scopePhaseId(s.scope));
    if (round) return round;
  }
  return listedPhases(state)[0]?.phaseId ?? null;
}

/** The round a day switch opens: the class's first round that day, else the day's first round. */
export function roundForDay(rounds: Round[], day: string, classId: string | null): string | null {
  const ofDay = rounds.filter((r) => r.date === day);
  return (ofDay.find((r) => r.classId === classId) ?? ofDay[0])?.phaseId ?? null;
}

/** The round a class tab opens: the class's first round on the day, else its first round. */
export function roundForClass(rounds: Round[], classId: string, day: string | null): string | null {
  const ofClass = rounds.filter((r) => r.classId === classId);
  return (ofClass.find((r) => r.date === day) ?? ofClass[0])?.phaseId ?? null;
}
