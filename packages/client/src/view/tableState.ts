/**
 * What of the store the tables of the event page read: the results, the start list, the
 * programme and the navigation. A rider on course gives a new running time every few hundred
 * milliseconds, and none of them shows it (the on-course panel does, and reads the store itself),
 * so a state in which only that moved is, for the tables, the state of a moment ago, and the
 * page does not select them again for it.
 */
import type { Attempt } from '@opencanoetiming/c123-contract';
import type { EventState } from '../store/eventStore';

/** What the tables read of a state, by reference. */
const READ = ['eventId', 'event', 'classes', 'phases', 'courses', 'entries', 'standings', 'loaded'] as const;

const isRunning = (a: Attempt) => a.outcome.state === 'known' && a.outcome.value.kind === 'running';

/** Equal in everything but the time of a run that is still running. */
function sameForTables(before: Attempt, after: Attempt): boolean {
  if (before === after) return true;
  const keys = Object.keys(after) as (keyof Attempt)[];
  if (keys.length !== Object.keys(before).length) return false;
  for (const key of keys) {
    if (before[key] === after[key]) continue;
    if (key === 'outcome' && isRunning(before) && isRunning(after)) continue;
    return false;
  }
  return true;
}

/** `previous` when `next` differs from it only in what no table shows; otherwise `next`. */
export function stateForTables(previous: EventState, next: EventState): EventState {
  if (previous === next) return previous;
  if (READ.some((key) => previous[key] !== next[key])) return next;
  const before = previous.onCourse.attemptIds;
  const after = next.onCourse.attemptIds;
  if (before.length !== after.length || before.some((id, i) => id !== after[i])) return next;
  if (previous.attempts === next.attempts) return previous;
  if (previous.attempts.size !== next.attempts.size) return next;
  for (const [id, attempt] of next.attempts) {
    const held = previous.attempts.get(id);
    if (!held || !sameForTables(held, attempt)) return next;
  }
  return previous;
}
