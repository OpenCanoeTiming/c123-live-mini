/**
 * The expanded row (run detail) of the new path (CO L57, L75, L77, L84, L85;
 * #277 choice 16): each run's time, penalty and total from its Attempt's
 * `outcome`, and its gates from `Attempt.gates` against the Phase's Course.
 * `penalty: null` stays "not judged"; team sums are shown as delivered;
 * `gates: unavailable{not-configured}` leaves the penalty sum alone.
 */
import type { GateGridGate, Mark, RunDetailRun } from '@czechcanoe/rvp-design-system';
import type { Attempt, Outcome } from '@opencanoetiming/c123-contract';
import type { EventState } from '../store/eventStore';

const MARKS: Record<Extract<Outcome, { kind: 'no-result' }>['status'], Mark | undefined> = {
  dns: 'DNS',
  dnf: 'DNF',
  dsq: 'DSQ',
  'dsq-r': 'DSQ-R',
  dqb: 'DQB',
  cap: 'CAP',
  ral: 'RAL',
  other: undefined,
};

/** The known outcome of an Attempt; `null` = not known. */
export function outcomeOf(a: Attempt | undefined): Outcome | null {
  return a && a.outcome.state === 'known' ? a.outcome.value : null;
}

/** The mark of a `no-result` outcome; `other` has none in the DS. */
export function markOf(o: Outcome | null): Mark | undefined {
  return o?.kind === 'no-result' ? MARKS[o.status] : undefined;
}

export function gatesOf(state: EventState, a: Attempt): RunDetailRun['gates'] {
  if (a.gates.state === 'unavailable') return a.gates.reason === 'not-configured' ? 'unavailable' : undefined;
  if (a.gates.state !== 'known' || a.gates.value.length === 0) return undefined;
  const judged = a.gates.value;
  const phase = state.phases.get(a.phaseId);
  const course = phase?.courseId.state === 'known' ? state.courses.get(phase.courseId.value) : undefined;
  if (course?.gates.state === 'known') {
    return course.gates.value.map(
      (g): GateGridGate => ({
        gate: g.number,
        penalty: judged.find((j) => j.number === g.number)?.penalty ?? null,
        upstream: g.kind === 'upstream',
      }),
    );
  }
  return judged.map((g): GateGridGate => ({ gate: g.number, penalty: g.penalty, upstream: false }));
}

/** One run block of the detail; an absent Attempt is a run not known. */
export function runBlock(state: EventState, label: string, a: Attempt | undefined, counts: boolean): RunDetailRun {
  const o = outcomeOf(a);
  const timed = o?.kind === 'duration' ? o : null;
  return {
    label,
    time: timed?.runSeconds ?? null,
    penalty: timed?.penaltySeconds ?? null,
    total: timed?.totalSeconds ?? null,
    gates: a ? gatesOf(state, a) : undefined,
    counts: counts && timed !== null,
    mark: markOf(o),
  };
}
