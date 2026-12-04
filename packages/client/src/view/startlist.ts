/**
 * The start list of the open race (CO L50, L52, L57, L322; #277 choice 10):
 * the Phase's Attempts in start order with bib, competitor (through the
 * Attempt's current entry pointer), club, category tag and scheduled start.
 * Birth data only as served: `birthDate`, `birthYear` or neither. For a pair
 * it is the list of the run that is open or next.
 */
import type { LivePhase, PublicEntry } from '@opencanoetiming/c123-contract';
import type { EventState } from '../store/eventStore';
import type { EventDetailViewModel } from '../shell/EventDetailView';
import type { StartlistRowView } from './types';
import { attemptsOf, entryOf, matches, type TableChoices } from './results';

/** A first run is open or next while it has not ended and its second has not begun. */
const FIRST_STILL_ON = new Set(['scheduled', 'running', 'paused', 'postponed']);

/** The Phase whose list a round shows: itself, or for a linked pair the run open or next. */
export function startlistPhase(state: EventState, phaseId: string): string | null {
  const open = state.phases.get(phaseId);
  if (!open) return null;
  const firstId = open.pair?.role === 'second' ? open.pair.siblingPhaseId : null;
  const first = firstId !== null ? state.phases.get(firstId) : undefined;
  if (!first) return open.phaseId;
  const begun = (p: LivePhase) => p.status.state === 'known' && p.status.value !== 'scheduled';
  if (begun(open)) return open.phaseId;
  const firstOn = first.status.state !== 'known' || FIRST_STILL_ON.has(first.status.value);
  return firstOn ? first.phaseId : open.phaseId;
}

function timeOfDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Birth data as served: each member's date or year, never one made from the other. */
function birth(e: PublicEntry | undefined): string | null {
  if (e?.members.state !== 'known') return null;
  const parts = e.members.value
    .map((m) => m.birthDate ?? (m.birthYear != null ? String(m.birthYear) : null))
    .filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(' / ') : null;
}

const known = <T,>(o: { state: string; value?: T }): T | null => (o.state === 'known' ? (o.value as T) : null);

export function selectStartlist(state: EventState, phaseId: string, choices: TableChoices): EventDetailViewModel['startlist'] {
  const listed = startlistPhase(state, phaseId);
  if (listed === null) return null;
  const attempts = attemptsOf(state, listed)
    .map((a, i) => ({ a, i, order: known<number>(a.startOrder) }))
    .sort((x, y) => (x.order ?? Infinity) - (y.order ?? Infinity) || x.i - y.i)
    .map(({ a }) => a);
  if (attempts.length === 0) return null;

  const all = attempts.map((a, i) => {
    const e = entryOf(state, a);
    const start = known<string>(a.scheduledStart);
    const row: StartlistRowView = {
      id: a.attemptId,
      order: known<number>(a.startOrder) ?? i + 1,
      bib: /^\d+$/.test(a.bib) ? Number(a.bib) : null,
      name: e ? (known<string>(e.displayName) ?? '—') : '—',
      club: e ? known<string>(e.club) : null,
      categoryTag: e ? known<string>(e.ageCategoryId) : null,
      starts: [start !== null ? timeOfDay(start) : '—'],
      birth: birth(e),
      ...(choices.isFavorite && e ? { favorite: choices.isFavorite(e.entryId) } : {}),
    };
    return { row, entryId: e?.entryId ?? null, bib: a.bib, timed: start !== null };
  });
  const rows = all
    .filter((r) => matches(choices, r.entryId ?? '', { name: r.row.name, club: r.row.club, bib: r.bib }))
    .map((r) => r.row);
  const hasStart = all.some((r) => r.timed);

  return {
    view: { rows, start: hasStart ? 'single' : 'none' },
    total: all.length,
    filtered: choices.query.trim() !== '' || choices.showOnlyFavorites,
  };
}
