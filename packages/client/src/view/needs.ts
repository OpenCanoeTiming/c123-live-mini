/**
 * What the open view needs of the event, pure: the page reads the event, the programme and the
 * on-course set when it opens, and the rest only when the spectator opens it. The open view is the
 * open round (its class's entries and standings, the Attempts of its runs) and the entries of the
 * classes of whoever is on course; the programme, the header and the navigation come from the event
 * itself. Favourites need nothing more: a favourite is noticed on course, and the on-course set
 * carries its Attempt and its class is among the entries read.
 */
import type { Attempt } from '@opencanoetiming/c123-contract';
import type { EventState } from '../store/eventStore';
import { isLoaded } from '../store/eventStore';
import { listedPhases, openPhase, openWithoutStandings } from './navigation';

export type Needs = {
  /**
   * The open round cannot be told until the Standings of every class are read: with no race in the
   * address and nobody on course, the round whose Standing changed last opens.
   */
  deciding: boolean;
  /** An Attempt of the on-course set is not held: the set is read again. */
  onCourse: boolean;
  /** The class of the open race; `null` while it is undecided. */
  openClass: string | null;
  /** Classes whose entries are needed. */
  entries: string[];
  /** Classes whose standings are needed. */
  standings: string[];
  /** Phases whose Attempts are needed. */
  attempts: string[];
};

export const NO_NEEDS: Needs = { deciding: false, onCourse: false, openClass: null, entries: [], standings: [], attempts: [] };

/** The class of a Phase the event lists; `undefined` for a Phase not created yet (an Attempt can name one first). */
function classOf(state: EventState, phaseId: string): string | undefined {
  return state.phases.get(phaseId)?.classId;
}

/** What `address` (the race of the page's address, `null` = none) shows, given what the store holds. */
export function neededScopes(state: EventState, address: string | null): Needs {
  if (state.event === null) return NO_NEEDS;
  const entries = new Set<string>();
  const standings = new Set<string>();
  const attempts = new Set<string>();
  let onCourse = false;
  for (const id of state.onCourse.attemptIds) {
    const a = state.attempts.get(id);
    if (!a) {
      onCourse = true;
      continue;
    }
    const classId = classOf(state, a.phaseId);
    if (classId !== undefined) entries.add(classId);
  }

  let open = openWithoutStandings(state, address);
  let deciding = false;
  if (open === null) {
    const classes = [...new Set(listedPhases(state).map((p) => p.classId))];
    for (const c of classes) standings.add(c);
    deciding = classes.some((c) => !isLoaded(state, 'standings', c));
    if (!deciding) open = openPhase(state, address);
  }
  const phase = open === null ? undefined : state.phases.get(open);
  if (phase) {
    entries.add(phase.classId);
    standings.add(phase.classId);
    attempts.add(phase.phaseId);
    if (phase.pair?.role === 'second' && phase.pair.siblingPhaseId !== null) attempts.add(phase.pair.siblingPhaseId);
  }
  return { deciding, onCourse, openClass: phase?.classId ?? null, entries: [...entries], standings: [...standings], attempts: [...attempts] };
}

/**
 * Whether everything the open view shows is read. `table`: only what the table of the open race
 * draws from, not the entries of the other classes on course, whose riders appear when they are
 * read and take nothing from the table the spectator has.
 */
export function satisfied(state: EventState, needs: Needs, only: 'all' | 'table' = 'all'): boolean {
  return (
    !needs.deciding &&
    needs.entries.every((id) => (only === 'table' && id !== needs.openClass) || isLoaded(state, 'entries', id)) &&
    needs.standings.every((id) => isLoaded(state, 'standings', id)) &&
    needs.attempts.every((id) => isLoaded(state, 'attempts', id))
  );
}

/**
 * The Attempts of the on-course set the page can show whole: held, with the entries of their class
 * read, so that a rider never shows without a name and a favourite is never missed for want of its
 * entry. A rider whose class is read for the first time appears when its entries are in.
 */
export function onCourseAttempts(state: EventState): Attempt[] {
  const out: Attempt[] = [];
  for (const id of state.onCourse.attemptIds) {
    const a = state.attempts.get(id);
    if (!a) continue;
    const classId = classOf(state, a.phaseId);
    if (classId !== undefined && !isLoaded(state, 'entries', classId)) continue;
    out.push(a);
  }
  return out;
}
