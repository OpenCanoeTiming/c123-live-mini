/**
 * The event page of the new path: opens the event on the transport, follows
 * the store and the transport's state, and maps them to the shell's view
 * (view/selectEventView). Choices of the spectator are the address: a round,
 * a class or a day navigates to its race. The running values are stamped with
 * the Clock at their receipt, and the view is re-evaluated every `TICK_MS`
 * while anyone is on the on-course list (CO L121).
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'wouter';
import { useClock } from '@czechcanoe/rvp-design-system';
import type { EventStore } from '../store/eventStore';
import type { ConnectionState, Transport } from '../transport/handshake';
import type { EventDetailViewModel } from '../shell/EventDetailView';
import { isPerRaceView, type DataView } from '../utils/dataView';
import type { ViewMode } from '../components/ResultList';
import { onCourseInputs } from '../view/onCourse';
import { onCourseArea, selectEventView, type CalendarEntry, type TableInput } from '../view/selectEventView';
import { stateForTables } from '../view/tableState';
import { listedRounds, roundForClass, roundForDay } from '../view/navigation';
import { racePath } from '../view/programme';
import { createReceiptBook } from '../view/runningTime';
import { keepIdentity } from '../view/keepIdentity';
import { useI18n } from '../i18n';
import { brandingOf } from '../config/branding';
import { favouriteEntry } from '../view/favourites';
import { neededScopes, satisfied } from '../view/needs';
import { TICK_MS } from '../view/livePolicy';
import { useFavourites } from './useFavourites';
import { createFrameAgeSource } from './frameAge';
import { useShallowStable } from './useShallowStable';
import type { FrameAgeSource } from '../components/FrameAge';

export type EventViewDeps = {
  store: EventStore;
  transport: Transport;
  /** The `status` and `receiving` of the event's calendar entry; `null` or absent = not known. */
  calendarEntry?: CalendarEntry | null;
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
  onClubChange: (club: string | null) => void;
  onSearchChange: (query: string) => void;
  onToggleExpand: (key: string) => void;
  onViewModeChange: (mode: ViewMode) => void;
  onToggleFavorite: (bib: number, classId: string) => void;
  onShowOnlyFavoritesChange: (showOnly: boolean) => void;
};

const eventOf = (c: ConnectionState) => ('eventId' in c ? c.eventId : null);

export function useEventView(
  eventId: string,
  raceId: string | undefined,
  { store, transport, calendarEntry = null }: EventViewDeps,
): { view: EventDetailViewModel; handlers: EventViewHandlers; frameAge: FrameAgeSource } {
  const [, navigate] = useLocation();
  const clock = useClock();
  const i18n = useI18n();
  // Every running value is stamped at its receipt, store change by store change.
  const book = useMemo(() => createReceiptBook(clock), [clock]);
  useEffect(() => {
    book.observe(store.getState());
    return store.subscribe(() => book.observe(store.getState()));
  }, [book, store]);
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const receipts = book.observe(state);
  // The tables read the store without the running times (view/tableState): a frame that moves
  // only those leaves them the state they had, and selects nothing again.
  const tableStateRef = useRef(state);
  const tableState = stateForTables(tableStateRef.current, state);
  tableStateRef.current = tableState;

  // What the open view needs is read when it is missing: the first view before the page is drawn
  // (the page's loading state), a race opened later behind its own loading state.
  const needs = useMemo(() => neededScopes(tableState, raceId ?? null), [tableState, raceId]);
  const read = satisfied(tableState, needs);
  const [drawn, setDrawn] = useState<string | null>(null);
  if (read && tableState.eventId === eventId && tableState.event !== null && drawn !== eventId) setDrawn(eventId);
  const firstView = drawn !== eventId;
  useEffect(() => transport.want(needs), [transport, needs]);
  const loading = read ? undefined : firstView ? 'page' : satisfied(tableState, needs, 'table') ? undefined : 'race';
  const favourites = useFavourites(eventId, state, !firstView);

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
  // The time of the last frame moves with every frame and is shown by the data age from its own
  // source (frameAge); what the selectors read of the connection is its state, so they get the same
  // object until that changes. A stale connection is a new state, with the exact time of its last frame.
  const connectionRef = useRef(connection);
  const sameState = connectionRef.current.status === connection.status && eventOf(connectionRef.current) === eventOf(connection);
  const selected = sameState ? connectionRef.current : connection;
  connectionRef.current = selected;
  const frameAge = useMemo(() => createFrameAgeSource(transport), [transport]);
  const [dataView, setDataView] = useState<DataView>('results');
  const [onCourseOpen, setOnCourseOpen] = useState(true);
  const [catId, setCatId] = useState<string | null>(null);
  // The club filter is a choice of the spectator for the whole event, kept over a class or race change.
  // It belongs to the event it was chosen in: another event in the same tab starts without it.
  const [chosenClub, setClub] = useState<{ eventId: string; club: string | null }>({ eventId, club: null });
  const club = chosenClub.eventId === eventId ? chosenClub.club : null;
  const [search, setSearch] = useState({ key: '', query: '' });
  const [viewMode, setViewMode] = useState<ViewMode>('simple');
  const [expandedRows, setExpandedRows] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    transport.open(eventId);
    return () => transport.close();
  }, [eventId, transport]);

  // A query belongs to the class, category and data view it was typed in, as today, so that a stale query cannot stay in the search box.
  const [searchKey, setSearchKey] = useState('');
  const query = search.key === searchKey ? search.query : '';
  const table = useMemo<TableInput>(
    () => ({ catId, club, query, showOnlyFavorites: favourites.showOnly, viewMode, expandedRows }),
    [catId, club, query, favourites.showOnly, viewMode, expandedRows],
  );

  // A race of the address that is not there when the event is first read is "not found"; one that
  // disappears later falls back silently (view/navigation).
  const addressKey = `${eventId}/${raceId ?? ''}`;
  const [checked, setChecked] = useState<{ key: string; missing: boolean } | null>(null);
  const hasEvent = tableState.eventId === eventId && tableState.event !== null && connection.status !== 'idle';
  if (hasEvent && raceId !== undefined && checked?.key !== addressKey) {
    setChecked({ key: addressKey, missing: !tableState.phases.has(raceId) });
  }
  const raceMissing = checked?.key === addressKey && checked.missing;

  // Everything but the on-course list is computed without the Clock, so a tick does not touch it.
  const base = useMemo(
    () =>
      selectEventView({
        eventId,
        addressPhaseId: raceId ?? null,
        raceMissing,
        state: tableState,
        connection: selected,
        dataView,
        onCourseOpen,
        table,
        favourites: { isFavorite: favourites.isFavorite, count: favourites.count },
        calendarEntry,
        loading,
        i18n,
      }),
    [eventId, raceId, raceMissing, tableState, selected, dataView, onCourseOpen, table, favourites.isFavorite, favourites.count, calendarEntry, loading, i18n],
  );
  // The on-course view is selected again only when what it reads changed, or the Clock moved: the
  // rest of the view (the table side, which a frame of another class does change) is not its input.
  const courseKey = useShallowStable(onCourseInputs(state));
  const stateRef = useRef(state);
  stateRef.current = state;
  // The Clock is an input only while a running value that was received can still change with it.
  const clockInput = [...receipts.values()].some((r) => r.receivedAt !== null) ? viewNow : 0;
  const ready = base.page === 'ready';
  const receivedAt = base.receivedAt;
  const onCourseView = useMemo(
    () =>
      ready
        ? onCourseArea(
            stateRef.current,
            {
              live: { receipts, now: viewNow },
              favourites: { isFavorite: favourites.isFavorite, count: favourites.count },
              connection: selected,
              calendarEntry,
              i18n,
            },
            receivedAt,
          )
        : null,
    // `courseKey` stands for the parts of the store the on-course view reads; stateRef holds that state.
    [ready, courseKey, receipts, clockInput, favourites.isFavorite, favourites.count, selected, calendarEntry, i18n, receivedAt],
  );
  const built = useMemo<EventDetailViewModel>(
    () => (onCourseView ? { ...base, onCourse: { ...onCourseView, isOpen: onCourseOpen } } : base),
    [base, onCourseView, onCourseOpen],
  );
  // Every frame builds the view anew; the parts that did not change keep the objects of the last
  // view, so the rows of the table that a frame did not touch are not rendered again.
  const lastView = useMemo(() => ({ current: null as EventDetailViewModel | null }), []);
  const view = keepIdentity(lastView.current, built);
  lastView.current = view;

  // The tab names the event.
  const title = view.header?.title;
  useEffect(() => {
    if (!title) return;
    const { appName } = brandingOf(i18n);
    document.title = i18n.t('app.documentTitle', { event: title, app: appName });
    return () => {
      document.title = appName;
    };
  }, [title, i18n]);

  // A freshly opened race with a start list and no result opens on the start list (as before).
  const shownRace = view.selection.raceId;
  const autoView: DataView | null = view.page !== 'ready' ? null : view.results.kind === 'list' ? 'results' : view.startlist ? 'startlist' : null;
  const autoRef = useRef(autoView);
  autoRef.current = autoView;
  useEffect(() => {
    const next = autoRef.current;
    if (next !== null) setDataView((prev) => (isPerRaceView(prev) ? next : prev));
  }, [shownRace]);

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
      onDayChange: (next) => go(roundForDay(listedRounds(store.getState(), i18n), next, classId)),
      onClassChange: (next) => go(roundForClass(listedRounds(store.getState(), i18n), next, day)),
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
      onClubChange: (next) => setClub({ eventId, club: next }),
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
    [navigate, go, store, i18n, day, classId, currentKey, openRace, toggleFavourite, setShowOnly],
  );

  return { view, handlers, frameAge };
}
