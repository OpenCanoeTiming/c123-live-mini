/**
 * The event page of the new path: opens the event on the transport, follows
 * the store and the transport's state, and maps them to the shell's view
 * (view/selectEventView). Choices of the spectator are the address: a round,
 * a class or a day navigates to its race.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'wouter';
import type { EventStore } from '../store/eventStore';
import type { Transport } from '../transport/handshake';
import type { EventDetailViewModel } from '../shell/EventDetailView';
import type { DataView } from '../utils/dataView';
import type { ViewMode } from '../components/ResultList';
import { selectEventView, type TableInput } from '../view/selectEventView';
import { listedRounds, roundForClass, roundForDay } from '../view/navigation';
import { racePath } from '../view/programme';

export type EventViewDeps = { store: EventStore; transport: Transport };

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
};

export function useEventView(
  eventId: string,
  raceId: string | undefined,
  { store, transport }: EventViewDeps,
): { view: EventDetailViewModel; handlers: EventViewHandlers } {
  const [, navigate] = useLocation();
  const state = useSyncExternalStore(store.subscribe, store.getState);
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
    () => ({ catId, query, showOnlyFavorites: false, viewMode, expandedRows }),
    [catId, query, viewMode, expandedRows],
  );

  const view = useMemo(
    () =>
      selectEventView({ eventId, addressPhaseId: raceId ?? null, state, connection, dataView, onCourseOpen, table }),
    [eventId, raceId, state, connection, dataView, onCourseOpen, table],
  );

  const currentKey = `${dataView}|${view.selection.classId ?? ''}|${view.selection.catId ?? ''}`;
  useEffect(() => setSearchKey(currentKey), [currentKey]);

  const go = useCallback((phaseId: string | null) => {
    if (phaseId !== null) navigate(racePath(eventId, phaseId));
  }, [eventId, navigate]);

  const { day, classId } = view.selection;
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
    }),
    [navigate, go, store, day, classId, currentKey],
  );

  return { view, handlers };
}
