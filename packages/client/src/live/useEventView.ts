/**
 * The event page of the new path: opens the event on the transport, follows
 * the store and the transport's state, and maps them to the shell's view
 * (view/selectEventView). Choices of the spectator are the address: a round,
 * a class or a day navigates to its race. The running values are stamped with
 * the Clock at their receipt, and the view is re-evaluated every `TICK_MS`
 * while anyone is on the on-course list (CO L121).
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'wouter';
import { useClock } from '@czechcanoe/rvp-design-system';
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import type { EventStore } from '../store/eventStore';
import type { Transport } from '../transport/handshake';
import type { EventDetailViewModel } from '../shell/EventDetailView';
import type { DataView } from '../utils/dataView';
import type { ViewMode } from '../components/ResultList';
import { selectEventView, type TableInput } from '../view/selectEventView';
import { listedRounds, roundForClass, roundForDay } from '../view/navigation';
import { racePath } from '../view/programme';
import { createReceiptBook } from '../view/runningTime';
import { favouriteEntry } from '../view/favourites';
import { TICK_MS } from '../view/livePolicy';
import { useFavourites } from './useFavourites';

export type EventViewDeps = {
  store: EventStore;
  transport: Transport;
  /** The `status` of the event's calendar entry; `null` or absent = not known. */
  calendarStatus?: PublicEventSummary['status'] | null;
};

export type EventViewHandlers = {
  onBack: () => void;
  onDayChange: (day: string) => void;
  onClassChange: (classId: string) => void;
  onRoundChange: (phaseId: string) => void;
  onViewChange: (view: DataView) => void;
  onToggleOnCourse: () => void;
  onProgrammeRaceClick: (phaseId: string) => void;
  onCategoryChange: (catId: string | null) => void;
  onSearchChange: (query: string) => void;
  onToggleExpand: (key: string) => void;
  onViewModeChange: (mode: ViewMode) => void;
  onToggleFavorite: (bib: number, classId: string) => void;
  onShowOnlyFavoritesChange: (showOnly: boolean) => void;
};

export function useEventView(
  eventId: string,
  raceId: string | undefined,
  { store, transport, calendarStatus = null }: EventViewDeps,
): { view: EventDetailViewModel; handlers: EventViewHandlers } {
  const [, navigate] = useLocation();
  const clock = useClock();
  // Every running value is stamped at its receipt, store change by store change.
  const book = useMemo(() => createReceiptBook(clock), [clock]);
  useEffect(() => {
    book.observe(store.getState());
    return store.subscribe(() => book.observe(store.getState()));
  }, [book, store]);
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const receipts = book.observe(state);
  const favourites = useFavourites(eventId, state);

  // The display-lifetime rules are re-evaluated on a Clock tick while anyone is listed.
  const [, setTick] = useState(0);
  const listed = state.onCourse.attemptIds.length > 0;
  useEffect(() => {
    if (!listed) return;
    let handle = clock.setTimeout(function tick() {
      setTick((t) => t + 1);
      handle = clock.setTimeout(tick, TICK_MS);
    }, TICK_MS);
    return () => clock.clearTimeout(handle);
  }, [clock, listed]);
  // Every render (a store change, a tick, a choice) reads the Clock once.
  const viewNow = clock.now();
  const connection = useSyncExternalStore(transport.subscribe, transport.getState);
  const [dataView, setDataView] = useState<DataView>('results');
  const [onCourseOpen, setOnCourseOpen] = useState(true);
  const [catId, setCatId] = useState<string | null>(null);
  const [search, setSearch] = useState({ key: '', query: '' });
  const [viewMode, setViewMode] = useState<ViewMode>('simple');
  const [expandedRows, setExpandedRows] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    transport.open(eventId);
    return () => transport.close();
  }, [eventId, transport]);

  // A query belongs to the class, category and data view it was typed in, as today (#149).
  const [searchKey, setSearchKey] = useState('');
  const query = search.key === searchKey ? search.query : '';
  const table = useMemo<TableInput>(
    () => ({ catId, query, showOnlyFavorites: favourites.showOnly, viewMode, expandedRows }),
    [catId, query, favourites.showOnly, viewMode, expandedRows],
  );

  const view = useMemo(
    () =>
      selectEventView({
        eventId,
        addressPhaseId: raceId ?? null,
        state,
        connection,
        dataView,
        onCourseOpen,
        table,
        live: { receipts, now: viewNow },
        favourites: { isFavorite: favourites.isFavorite, count: favourites.count },
        calendarStatus,
      }),
    [
      eventId,
      raceId,
      state,
      connection,
      dataView,
      onCourseOpen,
      table,
      receipts,
      viewNow,
      favourites.isFavorite,
      favourites.count,
      calendarStatus,
    ],
  );

  const currentKey = `${dataView}|${view.selection.classId ?? ''}|${view.selection.catId ?? ''}`;
  useEffect(() => setSearchKey(currentKey), [currentKey]);

  const go = useCallback((phaseId: string | null) => {
    if (phaseId !== null) navigate(racePath(eventId, phaseId));
  }, [eventId, navigate]);

  const { day, classId, raceId: openRace } = view.selection;
  const { toggle: toggleFavourite, setShowOnly } = favourites;
  const handlers = useMemo<EventViewHandlers>(
    () => ({
      onBack: () => navigate('/'),
      onDayChange: (next) => go(roundForDay(listedRounds(store.getState()), next, classId)),
      onClassChange: (next) => go(roundForClass(listedRounds(store.getState()), next, day)),
      onRoundChange: (phaseId) => go(phaseId),
      onViewChange: (next) => {
        setDataView(next);
        if (next === 'oncourse') setOnCourseOpen(true);
      },
      onToggleOnCourse: () => setOnCourseOpen((open) => !open),
      onProgrammeRaceClick: (phaseId) => {
        setDataView('results');
        go(phaseId);
      },
      onCategoryChange: setCatId,
      onSearchChange: (next) => setSearch({ key: currentKey, query: next }),
      onToggleExpand: (key) =>
        setExpandedRows((rows) => {
          const next = new Set(rows);
          if (!next.delete(key)) next.add(key);
          return next;
        }),
      onViewModeChange: setViewMode,
      onToggleFavorite: (bib) => {
        const entryId = openRace !== null ? favouriteEntry(store.getState(), openRace, bib) : null;
        if (entryId !== null) toggleFavourite(entryId);
      },
      onShowOnlyFavoritesChange: setShowOnly,
    }),
    [navigate, go, store, day, classId, currentKey, openRace, toggleFavourite, setShowOnly],
  );

  return { view, handlers };
}
