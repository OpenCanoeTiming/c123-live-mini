/**
 * The favourites of one event on the new path (view/favourites): starring by
 * competitor, "favourites only", kept in local storage per event, and the
 * browser notification of a favourite going on course or finishing, once per
 * tag within the cooldown on the Clock, as today. The athletes already on
 * course when the page opens raise none.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useClock } from '@czechcanoe/rvp-design-system';
import { useI18n } from '../i18n';
import type { EventState } from '../store/eventStore';
import {
  courseSnapshot,
  createCooldown,
  favouriteAlerts,
  loadFavourites,
  saveFavourites,
  toggleFavourite,
  type CourseRider,
  type Favourites,
} from '../view/favourites';

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export type FavouritesHandle = {
  isFavorite: (entryId: string) => boolean;
  count: number;
  showOnly: boolean;
  toggle: (entryId: string) => void;
  setShowOnly: (showOnly: boolean) => void;
};

/**
 * `settled`: the page has what it first shows, riders on course included; those on course by then
 * raise no highlight, and a rider whose class is read later does, as one who went on course.
 */
export function useFavourites(eventId: string, state: EventState, settled: boolean): FavouritesHandle {
  const clock = useClock();
  const i18n = useI18n();
  const [held, setHeld] = useState<{ eventId: string; favourites: Favourites }>(() => ({
    eventId,
    favourites: loadFavourites(storage(), eventId),
  }));
  const favourites = held.eventId === eventId ? held.favourites : loadFavourites(storage(), eventId);
  if (held.eventId !== eventId) setHeld({ eventId, favourites });

  const update = useCallback(
    (change: (f: Favourites) => Favourites) =>
      setHeld((h) => {
        const next = change(h.favourites);
        saveFavourites(storage(), h.eventId, next);
        return { ...h, favourites: next };
      }),
    [],
  );

  const toggle = useCallback(
    (entryId: string) =>
      update((f) => {
        const next = toggleFavourite(f, entryId);
        if (next.entryIds.size > f.entryIds.size && typeof Notification !== 'undefined' && Notification.permission === 'default') {
          void Notification.requestPermission();
        }
        return next;
      }),
    [update],
  );
  const setShowOnly = useCallback((showOnly: boolean) => update((f) => ({ ...f, showOnly })), [update]);
  const isFavorite = useCallback((entryId: string) => favourites.entryIds.has(entryId), [favourites]);

  const cooldown = useMemo(() => createCooldown(clock), [clock]);
  const previous = useRef<{ eventId: string; hydrated: boolean; riders: ReadonlyMap<string, CourseRider> } | null>(null);
  useEffect(() => {
    const riders = courseSnapshot(state);
    const prev = previous.current;
    const hydrated = state.eventId === eventId && state.event !== null && settled;
    previous.current = { eventId, hydrated, riders };
    if (!prev || !prev.hydrated || prev.eventId !== eventId || !hydrated) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    for (const alert of favouriteAlerts(prev.riders, riders, isFavorite, i18n)) {
      if (!cooldown.allow(alert.tag)) continue;
      try {
        new Notification(alert.title, { body: alert.body, tag: alert.tag });
      } catch {
        // Some mobile browsers grant permission but reject the Notification constructor.
      }
    }
  }, [eventId, state, isFavorite, cooldown, i18n]);

  return { isFavorite, count: favourites.entryIds.size, showOnly: favourites.showOnly, toggle, setShowOnly };
}
