/**
 * Favourites (CO L53): kept per event in local storage and
 * keyed by `entryId`, which identifies a competitor within one event only, so
 * a favourite survives a second run under another bib. Favourites saved by
 * the old site (bib and class) are not carried over. The highlight of a
 * favourite going on course or finishing, the finish taken from `status`
 * only, lets one highlight per tag through in `FAVOURITE_COOLDOWN_MS` on the
 * Clock, as today.
 */
import type { Clock } from '@czechcanoe/rvp-design-system';
import type { AttemptStatus } from '@opencanoetiming/c123-contract';
import type { I18n } from '../i18n';
import type { EventState } from '../store/eventStore';
import { FAVOURITE_COOLDOWN_MS } from './livePolicy';
import { attemptsOf, entryOf } from './results';
import { onCourseAttempts } from './needs';
import { startlistPhase } from './startlist';

export type Favourites = { entryIds: ReadonlySet<string>; showOnly: boolean };

const EMPTY: Favourites = { entryIds: new Set(), showOnly: false };

/** A new key: the old site's `favorites-<eventId>` is left alone. */
export const favouritesKey = (eventId: string) => `live-favourites:${eventId}`;

export function loadFavourites(storage: Pick<Storage, 'getItem'> | null, eventId: string): Favourites {
  try {
    const raw = storage?.getItem(favouritesKey(eventId));
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as { entryIds?: unknown; showOnly?: unknown };
    const ids = Array.isArray(parsed.entryIds) ? parsed.entryIds.filter((x): x is string => typeof x === 'string') : [];
    return { entryIds: new Set(ids), showOnly: parsed.showOnly === true };
  } catch {
    return EMPTY;
  }
}

export function saveFavourites(storage: Pick<Storage, 'setItem'> | null, eventId: string, f: Favourites): void {
  try {
    storage?.setItem(favouritesKey(eventId), JSON.stringify({ entryIds: [...f.entryIds], showOnly: f.showOnly }));
  } catch {
    // storage full or disabled (private browsing)
  }
}

export function toggleFavourite(f: Favourites, entryId: string): Favourites {
  const entryIds = new Set(f.entryIds);
  if (!entryIds.delete(entryId)) entryIds.add(entryId);
  return { ...f, entryIds };
}

/**
 * The competitor behind a bib of the open race: in the open Phase, its first
 * run, or the Phase whose start list it shows; `null` = none.
 */
export function favouriteEntry(state: EventState, phaseId: string, bib: number | string): string | null {
  const open = state.phases.get(phaseId);
  const first = open?.pair?.role === 'second' ? open.pair.siblingPhaseId : null;
  const listed = startlistPhase(state, phaseId);
  for (const id of [phaseId, first, listed]) {
    if (id === null) continue;
    const a = attemptsOf(state, id).find((x) => x.bib === String(bib));
    const e = a ? entryOf(state, a) : undefined;
    if (e) return e.entryId;
  }
  return null;
}

/** What `courseSnapshot` reads of the store, one value each: the snapshot is the same while these are. */
export function courseInputs(state: EventState): unknown[] {
  return onCourseAttempts(state).flatMap((a) => [a.attemptId, a.status.state === 'known' ? a.status.value : null, entryOf(state, a)]);
}

export type CourseRider = { status: AttemptStatus | null; entryId: string | null; name: string; club: string | null };

/** The Attempts of the on-course set by `attemptId`, with what a highlight says. */
export function courseSnapshot(state: EventState): Map<string, CourseRider> {
  const out = new Map<string, CourseRider>();
  for (const a of onCourseAttempts(state)) {
    const id = a.attemptId;
    const e = entryOf(state, a);
    out.set(id, {
      status: a.status.state === 'known' ? a.status.value : null,
      entryId: e?.entryId ?? null,
      name: e?.displayName.state === 'known' ? e.displayName.value : a.bib,
      club: e?.club.state === 'known' ? e.club.value : null,
    });
  }
  return out;
}

export type FavouriteAlert = { kind: 'start' | 'finish'; tag: string; title: string; body: string };

/** A favourite whose `status` turned `on-course` or `finished` between two snapshots. */
export function favouriteAlerts(
  prev: ReadonlyMap<string, CourseRider>,
  next: ReadonlyMap<string, CourseRider>,
  isFavourite: (entryId: string) => boolean,
  { t }: I18n,
): FavouriteAlert[] {
  const alerts: FavouriteAlert[] = [];
  for (const [attemptId, r] of next) {
    if (r.entryId === null || !isFavourite(r.entryId)) continue;
    const before = prev.get(attemptId)?.status ?? null;
    if (r.status === before) continue;
    if (r.status === 'on-course') alerts.push({ kind: 'start', tag: `start-${attemptId}`, title: t('favourite.alert.start', { name: r.name }), body: r.club ?? '' });
    else if (r.status === 'finished') alerts.push({ kind: 'finish', tag: `finish-${attemptId}`, title: t('favourite.alert.finish', { name: r.name }), body: '' });
  }
  return alerts;
}

/** One highlight per tag in `ms`, on the Clock. */
export function createCooldown(clock: Pick<Clock, 'now'>, ms = FAVOURITE_COOLDOWN_MS): { allow(tag: string): boolean } {
  const last = new Map<string, number>();
  return {
    allow(tag) {
      const now = clock.now();
      const at = last.get(tag);
      if (at !== undefined && now - at < ms) return false;
      last.set(tag, now);
      return true;
    },
  };
}
