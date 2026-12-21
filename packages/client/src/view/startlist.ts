/**
 * The start list of the open race (CO L50, L52, L57, L322; #277 choice 10):
 * the Phase's Attempts in start order with bib, competitor (through the
 * Attempt's current entry pointer), club, category tag and scheduled start.
 * No birth data: the site shows none. For a pair it is the list of the run
 * that is open or next.
 */
import type { LivePhase } from '@opencanoetiming/c123-contract';
import type { EventState } from '../store/eventStore';
import type { EventDetailViewModel } from '../shell/EventDetailView';
import type { StartlistRowView } from './types';
import { attemptsOf, clubsOf, entryOf, matches, type TableChoices } from './results';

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

const known = <T,>(o: { state: string; value?: T }): T | null => (o.state === 'known' ? (o.value as T) : null);

/** The scheduled start of the rider's Attempt in `phaseId`, matched by bib, as a time of day. */
function startIn(state: EventState, phaseId: string | null, bib: string): string {
  if (phaseId === null) return '—';
  const a = attemptsOf(state, phaseId).find((x) => x.bib === bib);
  const start = a ? known<string>(a.scheduledStart) : null;
  return start !== null ? timeOfDay(start) : '—';
}

/** The two runs of the pair a Phase belongs to, first then second; `null` for a Phase outside a linked pair. */
function runsOf(state: EventState, phaseId: string): [string, string] | null {
  const p = state.phases.get(phaseId);
  if (!p?.pair || p.pair.siblingPhaseId === null || !state.phases.has(p.pair.siblingPhaseId)) return null;
  return p.pair.role === 'first' ? [p.phaseId, p.pair.siblingPhaseId] : [p.pair.siblingPhaseId, p.phaseId];
}

export function selectStartlist(state: EventState, phaseId: string, choices: TableChoices): EventDetailViewModel['startlist'] {
  const listed = startlistPhase(state, phaseId);
  if (listed === null) return null;
  const attempts = attemptsOf(state, listed)
    .map((a, i) => ({ a, i, order: known<number>(a.startOrder) }))
    .sort((x, y) => (x.order ?? Infinity) - (y.order ?? Infinity) || x.i - y.i)
    .map(({ a }) => a);
  if (attempts.length === 0) return null;

  const runs = runsOf(state, listed);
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
      starts: runs ? runs.map((r) => startIn(state, r, a.bib)) : [start !== null ? timeOfDay(start) : '—'],
      ...(choices.isFavorite && e ? { favorite: choices.isFavorite(e.entryId) } : {}),
    };
    return { row, entryId: e?.entryId ?? null, bib: a.bib, timed: row.starts.some((t) => t !== '—') };
  });
  const rows = all
    .filter((r) => matches(choices, r.entryId ?? '', { name: r.row.name, club: r.row.club, bib: r.bib }))
    .map((r) => r.row);
  const hasStart = all.some((r) => r.timed);

  return {
    view: { rows, start: !hasStart ? 'none' : runs ? 'pair' : 'single' },
    total: all.length,
    filtered: choices.query.trim() !== '' || choices.showOnlyFavorites || !!choices.club,
    clubs: clubsOf(all.map((r) => r.row.club)),
  };
}
