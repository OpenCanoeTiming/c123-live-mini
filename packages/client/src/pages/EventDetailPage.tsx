import { useState, useEffect, useCallback, useRef, useMemo, useDeferredValue } from 'react';
import {
  SkeletonCard,
  Card,
  EmptyState,
  Button,
  useClock,
} from '@czechcanoe/rvp-design-system';
import { useLocation } from 'wouter';
import styles from './EventDetailPage.module.css';
import {
  getEventDetails,
  getEventResults,
  getCategories,
  getStartlistMaybeBr,
  ApiError,
  type EventDetail,
  type RaceInfo,
  type ResultsResponse,
  type CategoryInfo,
  type StartlistDisplayRow,
} from '../services/api';
import { groupRaces, extractDays, getDisplayRaces, pickDefaultDay, type ClassGroup, type DayInfo } from '../utils/groupRaces';
import { isBestRunRace } from '../utils/raceTypeLabels';
import { autoDataView, isPerRaceView, resultsShown, type DataView } from '../utils/dataView';
import {
  classGroupsForDay,
  classTabItems,
  dayItems,
  isClassTabsStandalone,
  navVisibility,
  roundItems,
} from '../utils/eventNav';
import { startedOnCourse } from '../utils/onCourse';
import { liveConnection } from '../utils/eventHeader';
import { raceState, resultsProgress, resultsProgressCounts } from '../utils/mapToResultsTable';
import { AppShell } from '../components/AppShell';
import { EventHeader } from '../components/EventHeader';
import { EventNav } from '../components/EventNav';
import { ViewBottomBar } from '../components/ViewBottomBar';
import { ResultList, type ViewMode } from '../components/ResultList';
import { StartlistPanel } from '../components/StartlistPanel';
import { OnCoursePanel } from '../components/OnCoursePanel';
import { ScheduleView } from '../components/ScheduleView';
import {
  toCategoryOptions,
  toEventHeaderView,
  toOnCourseView,
  toResultsView,
  toScheduleView,
  toStartlistView,
} from '../legacy/toView';
import { useEventLiveState, type EventLiveStateAction } from '../hooks/useEventLiveState';
import { useFavorites } from '../hooks/useFavorites';
import { useEventWebSocket } from '../hooks/useEventWebSocket';
import { useCondensedOnScroll } from '../hooks/useCondensedOnScroll';
import { useReceivedAt } from '../hooks/useReceivedAt';
import { useHasConnected } from '../hooks/useHasConnected';
import { getOnCourse } from '../services/api';
import type { WsMessage } from '@c123-live-mini/shared';

type LoadingState = 'idle' | 'loading' | 'success' | 'error';

interface EventDetailPageProps {
  eventId: string;
  raceId?: string;
}

/** Bulk-cache the detail breakdown for every result row that has a bib in one reducer dispatch. */
function dispatchDetailedBulk(
  dispatch: React.Dispatch<EventLiveStateAction>,
  raceId: string,
  results: ResultsResponse['results']
): void {
  const entries = results
    .filter((r) => r.bib !== null)
    .map((r) => ({
      bib: r.bib as number,
      detail: {
        time: r.time ?? null,
        pen: r.pen ?? null,
        total: r.total ?? null,
        gates: r.gates ?? null,
        prevTime: r.prevTime ?? null,
        prevPen: r.prevPen ?? null,
        prevTotal: r.prevTotal ?? null,
        prevGates: r.prevGates ?? null,
      },
    }));
  if (entries.length > 0) {
    dispatch({ type: 'CACHE_DETAILED_BULK', payload: { raceId, entries } });
  }
}

export function EventDetailPage({ eventId, raceId: urlRaceId }: EventDetailPageProps) {
  const [, navigate] = useLocation();
  const clock = useClock();

  // Live state reducer
  const [liveState, dispatch] = useEventLiveState();

  const eventDetail = liveState.event;
  const races = liveState.races;
  const categories = liveState.categories;

  // Set browser tab title to event name
  useEffect(() => {
    if (eventDetail) {
      document.title = `${eventDetail.mainTitle} — ${import.meta.env.VITE_APP_NAME || 'ČSK Live'}`;
    }
    return () => {
      document.title = import.meta.env.VITE_APP_NAME || 'ČSK Live';
    };
  }, [eventDetail?.mainTitle]);

  const [classGroups, setClassGroups] = useState<ClassGroup[]>([]);
  const [eventState, setEventState] = useState<LoadingState>('idle');
  const [eventError, setEventError] = useState<string | null>(null);

  // Selection state
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [selectedRaceId, setSelectedRaceId] = useState<string | null>(null);
  const [selectedCatId, setSelectedCatId] = useState<string | null>(null);

  // OnCourse panel state
  const [oncoursePanelOpen, setOncoursePanelOpen] = useState(true);

  // Expandable rows state
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [detailedLoading, setDetailedLoading] = useState<Set<string>>(new Set());

  // View mode state (simple/detailed)
  const [viewMode, setViewMode] = useState<ViewMode>('simple');

  // Results/startlist state
  const [startlist, setStartlist] = useState<StartlistDisplayRow[] | null>(null);
  const [resultsState, setResultsState] = useState<LoadingState>('idle');
  const [currentRaceInfo, setCurrentRaceInfo] = useState<ResultsResponse['race'] | null>(null);

  // Data view (fixed set: results, startlist, on course, programme)
  const [dataView, setDataView] = useState<DataView>('results');

  // Search — uncontrolled input with deferred filtering
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Favorites
  const selectedRaceResults = selectedRaceId ? (liveState.resultsByRace[selectedRaceId] ?? []) : [];
  const favorites = useFavorites(eventId, races, liveState.oncourse, selectedRaceResults);

  // Day selector state
  const [days, setDays] = useState<DayInfo[]>([]);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  // Guard: only auto-select day on first load, not on internal navigations
  const dayAutoSelectedRef = useRef(false);

  // Get results from reducer
  const raceResults = selectedRaceId ? liveState.resultsByRace[selectedRaceId] : undefined;
  const results: ResultsResponse | null = useMemo(
    () => (raceResults && currentRaceInfo ? { race: currentRaceInfo, results: raceResults } : null),
    [raceResults, currentRaceInfo]
  );

  // Data age of the header (see useReceivedAt: WS message or successful REST load/poll)
  const [receivedAt, markReceived] = useReceivedAt();
  const headerRef = useRef<HTMLElement>(null);
  const headerCondensed = useCondensedOnScroll(headerRef);

  // WebSocket message handler
  const handleWsMessage = useCallback((message: WsMessage) => {
    markReceived();
    // Re-fetch results for the active race after WS_FULL/WS_REFRESH. When detail is
    // currently shown for any row (manual expand or detailed view mode) request the
    // detailed=true flavour so the cache replaces stale entries in place — avoids the
    // blank "Detail není k dispozici" panel that the previous wipe-on-snapshot
    // strategy produced (#182).
    const refetchResultsAndMaybeDetailed = (logTag: string) => {
      if (!selectedRaceId || !eventId) return;
      const wantsDetailed = expandedRows.size > 0 || viewMode === 'detailed';
      getEventResults(eventId, selectedRaceId, {
        detailed: wantsDetailed,
        catId: selectedCatId ?? undefined,
      })
        .then((resultsData) => {
          markReceived();
          dispatch({
            type: 'SET_RESULTS',
            payload: { raceId: selectedRaceId, results: resultsData.results },
          });
          setCurrentRaceInfo(resultsData.race);
          if (wantsDetailed) {
            dispatchDetailedBulk(dispatch, selectedRaceId, resultsData.results);
          }
        })
        .catch((err) => {
          console.error(`[EventDetailPage] Failed to re-fetch results after ${logTag}:`, err);
        });
    };

    switch (message.type) {
      case 'full':
        dispatch({ type: 'WS_FULL', payload: message.data });
        refetchResultsAndMaybeDetailed('WS_FULL');
        if (eventId) {
          getOnCourse(eventId)
            .then((oncourseData) => {
              dispatch({ type: 'SET_ONCOURSE', payload: oncourseData, receivedAt: clock.now() });
            })
            .catch((err) => {
              console.error('[EventDetailPage] Failed to re-fetch oncourse after WS_FULL:', err);
            });
        }
        break;

      case 'diff':
        dispatch({ type: 'WS_DIFF', payload: message.data, receivedAt: clock.now() });
        break;

      case 'refresh':
        dispatch({ type: 'WS_REFRESH' });
        refetchResultsAndMaybeDetailed('WS_REFRESH');
        if (eventId) {
          getOnCourse(eventId)
            .then((oncourseData) => {
              dispatch({ type: 'SET_ONCOURSE', payload: oncourseData, receivedAt: clock.now() });
            })
            .catch((err) => {
              console.error('[EventDetailPage] Failed to re-fetch oncourse:', err);
            });
        }
        break;
    }
  }, [dispatch, eventId, selectedRaceId, selectedCatId, expandedRows, viewMode, markReceived, clock]);

  // Connect WebSocket for running/startlist events
  const shouldConnect = eventDetail && (eventDetail.status === 'running' || eventDetail.status === 'startlist');
  const { connectionState } = useEventWebSocket(
    shouldConnect ? eventId : null,
    handleWsMessage
  );
  const hasConnected = useHasConnected(connectionState);

  // REST polling fallback
  const pollingIntervalRef = useRef<number | null>(null);
  const pollingParamsRef = useRef({
    raceId: selectedRaceId,
    catId: selectedCatId,
    wantsDetailed: false,
  });

  useEffect(() => {
    pollingParamsRef.current = {
      raceId: selectedRaceId,
      catId: selectedCatId,
      wantsDetailed: expandedRows.size > 0 || viewMode === 'detailed',
    };
  }, [selectedRaceId, selectedCatId, expandedRows, viewMode]);

  useEffect(() => {
    if (connectionState === 'disconnected' && shouldConnect && selectedRaceId) {
      console.log('[EventDetailPage] Starting polling fallback (15s interval)');

      const poll = async () => {
        const currentRaceId = pollingParamsRef.current.raceId;
        const currentCatId = pollingParamsRef.current.catId;
        const wantsDetailed = pollingParamsRef.current.wantsDetailed;
        if (!currentRaceId) return;

        try {
          const resultsData = await getEventResults(eventId, currentRaceId, {
            detailed: wantsDetailed,
            catId: currentCatId ?? undefined,
          });
          markReceived();
          if (pollingParamsRef.current.raceId === currentRaceId && pollingParamsRef.current.catId === currentCatId) {
            dispatch({
              type: 'SET_RESULTS',
              payload: { raceId: currentRaceId, results: resultsData.results },
            });
            if (wantsDetailed) {
              dispatchDetailedBulk(dispatch, currentRaceId, resultsData.results);
            }
          }
          const oncourseData = await getOnCourse(eventId);
          dispatch({ type: 'SET_ONCOURSE', payload: oncourseData, receivedAt: clock.now() });
        } catch (err) {
          console.error('[EventDetailPage] Polling failed:', err);
        }
      };

      pollingIntervalRef.current = window.setInterval(poll, 15000);
    } else {
      if (pollingIntervalRef.current !== null) {
        console.log('[EventDetailPage] Stopping polling fallback');
        clearInterval(pollingIntervalRef.current);
        pollingIntervalRef.current = null;
      }
    }

    return () => {
      if (pollingIntervalRef.current !== null) {
        clearInterval(pollingIntervalRef.current);
        pollingIntervalRef.current = null;
      }
    };
  }, [connectionState, shouldConnect, eventId, selectedRaceId, dispatch, markReceived, clock]);

  // Fetch detailed data when view mode changes to 'detailed'
  useEffect(() => {
    if (viewMode === 'detailed' && selectedRaceId && results) {
      const needsDetail = results.results.some((result) => {
        if (result.bib === null) return false;
        const key = `${selectedRaceId}-${result.bib}`;
        return !liveState.detailedCache[key];
      });

      if (needsDetail) {
        getEventResults(eventId, selectedRaceId, {
          detailed: true,
          catId: selectedCatId ?? undefined,
        })
          .then((resultsData) => {
            dispatchDetailedBulk(dispatch, selectedRaceId, resultsData.results);
          })
          .catch((err) => {
            console.error('[EventDetailPage] Failed to fetch detailed data for view mode:', err);
          });
      }
    }
  }, [viewMode, selectedRaceId, results, liveState.detailedCache, eventId, selectedCatId, dispatch]);

  // Track which eventId has been loaded to avoid full re-fetch on internal navigate
  const loadedEventIdRef = useRef<string | null>(null);

  // Load event details + categories — only when eventId changes
  useEffect(() => {
    let cancelled = false;

    async function loadEvent() {
      setEventState('loading');
      setEventError(null);
      try {
        const [eventData, cats] = await Promise.all([
          getEventDetails(eventId),
          getCategories(eventId).catch(() => [] as CategoryInfo[]),
        ]);

        if (cancelled) return;
        markReceived();

        dispatch({
          type: 'SET_INITIAL',
          payload: {
            event: eventData.event,
            classes: eventData.classes,
            races: eventData.races,
            categories: cats,
          },
        });

        const groups = groupRaces(eventData.races);
        setClassGroups(groups);

        const dayInfos = extractDays(eventData.races);
        setDays(dayInfos);

        // Auto-select day on first load:
        //   1. Today (if today is one of the event days) — most common at the venue
        //   2. Day with a running or paused race (utils/raceStatus)
        //   3. First upcoming day (event hasn't started yet)
        //   4. First day (past event fallback)
        if (dayInfos.length > 1 && !dayAutoSelectedRef.current) {
          dayAutoSelectedRef.current = true;
          const defaultDay = pickDefaultDay(dayInfos, eventData.races, clock);
          if (defaultDay) setSelectedDay(defaultDay);
        }

        // Handle deep link with raceId from URL
        if (urlRaceId) {
          const targetRace = eventData.races.find((r) => r.raceId === urlRaceId);
          if (targetRace) {
            const targetClassId = targetRace.classId ?? groups[0]?.classId ?? null;
            setSelectedClassId(targetClassId);
            setSelectedRaceId(urlRaceId);
            // Set day to match deep-linked race
            if (dayInfos.length > 1) {
              const raceDay = dayInfos.find((d) => d.raceIds.has(urlRaceId));
              if (raceDay) setSelectedDay(raceDay.date);
            }
          } else {
            setEventState('error');
            setEventError('Závod nenalezen');
            return;
          }
        } else if (groups.length > 0) {
          setSelectedClassId(groups[0].classId);
          setSelectedRaceId(groups[0].displayRaces[0].raceId);
        }

        setEventState('success');
        loadedEventIdRef.current = eventId;

        if (eventData.event.status === 'running') {
          getOnCourse(eventId)
            .then((oncourseData) => {
              if (cancelled) return;
              dispatch({ type: 'SET_ONCOURSE', payload: oncourseData, receivedAt: clock.now() });
            })
            .catch((err) => {
              console.error('[EventDetailPage] Failed to load oncourse:', err);
            });
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          setEventError('Závod nenalezen');
        } else {
          setEventError(
            err instanceof ApiError
              ? `Chyba serveru (${err.status})`
              : 'Nepodařilo se načíst závod'
          );
        }
        setEventState('error');
      }
    }

    loadEvent();
    return () => { cancelled = true; };
  }, [eventId]); // eslint-disable-line react-hooks/exhaustive-deps -- urlRaceId handled below

  // Sync selection from URL changes (browser back/forward, deep link after initial load)
  // Skips internal navigates (where state is already set by handleClassChange/handleDayChange)
  useEffect(() => {
    // Skip during initial load (loadEvent handles it) or same event not loaded yet
    if (loadedEventIdRef.current !== eventId) return;
    if (!urlRaceId) return;

    // Only sync if URL race differs from current selection (browser back/forward)
    if (urlRaceId === selectedRaceId) return;

    const targetRace = races.find((r) => r.raceId === urlRaceId);
    if (!targetRace) return;

    const classId = targetRace.classId ?? selectedClassId;
    if (classId) setSelectedClassId(classId);
    setSelectedRaceId(urlRaceId);

    // Sync day
    if (days.length > 0) {
      const raceDay = days.find((d) => d.raceIds.has(urlRaceId));
      if (raceDay && raceDay.date !== selectedDay) setSelectedDay(raceDay.date);
    }
  }, [urlRaceId, eventId, races, days, selectedRaceId, selectedClassId, selectedDay]);

  // Load results/startlist when race changes
  useEffect(() => {
    if (!selectedRaceId || eventState !== 'success') return;

    const raceId = selectedRaceId;
    let cancelled = false;

    async function loadResults() {
      setResultsState('loading');
      setCurrentRaceInfo(null);
      setStartlist(null);

      try {
        const [resultsData, startlistData] = await Promise.all([
          getEventResults(eventId, raceId, {
            catId: selectedCatId ?? undefined,
          }),
          getStartlistMaybeBr(eventId, raceId).catch(() => [] as StartlistDisplayRow[]),
        ]);

        if (cancelled) return;
        markReceived();

        dispatch({
          type: 'SET_RESULTS',
          payload: { raceId, results: resultsData.results },
        });
        setCurrentRaceInfo(resultsData.race);
        setStartlist(startlistData.length > 0 ? startlistData : null);

        const view = autoDataView(resultsData.results.length, startlistData.length, eventDetail?.status);
        if (view) setDataView((prev) => (isPerRaceView(prev) ? view : prev));

        setResultsState('success');
      } catch {
        if (cancelled) return;
        try {
          const startlistData = await getStartlistMaybeBr(eventId, raceId);
          if (cancelled) return;
          markReceived();
          setStartlist(startlistData);
          setDataView((prev) => (isPerRaceView(prev) ? 'startlist' : prev));
          setResultsState('success');
        } catch {
          if (cancelled) return;
          setResultsState('error');
        }
      }
    }

    loadResults();
    return () => { cancelled = true; };
  }, [eventId, selectedRaceId, selectedCatId, eventState]);

  // Pick the best display race for a given class on a given day.
  // Applies getDisplayRaces on day-filtered races so BR1 is hidden when BR2 exists.
  const pickDayRaceId = useCallback(
    (group: ClassGroup, dayInfo: DayInfo): string | null => {
      const dayRaces = group.races.filter((r) => dayInfo.raceIds.has(r.raceId));
      const display = getDisplayRaces(dayRaces);
      return display[0]?.raceId ?? dayRaces[0]?.raceId ?? null;
    },
    []
  );

  // Handle class change
  const handleClassChange = useCallback(
    (classId: string) => {
      setSelectedClassId(classId);
      setExpandedRows(new Set());
      // Clear text filter so the search field stays in sync with the predicate (#149).
      // Without this, switching classes leaves a stale filter applied to results but
      // hides its value from the (uncontrolled) SearchInput, so the user can't clear it.
      setSearchQuery('');
      const group = classGroups.find((g) => g.classId === classId);
      if (!group) return;

      let newRaceId: string | null = null;
      if (selectedDay) {
        const dayInfo = days.find((d) => d.date === selectedDay);
        if (dayInfo) newRaceId = pickDayRaceId(group, dayInfo);
      }
      if (!newRaceId && group.displayRaces.length > 0) {
        newRaceId = group.displayRaces[0].raceId;
      }
      if (newRaceId) {
        setSelectedRaceId(newRaceId);
        navigate(`/events/${eventId}/race/${newRaceId}`);
      }
    },
    [classGroups, selectedDay, days, eventId, navigate, pickDayRaceId]
  );

  // Handle day change — keep same class, switch to that class's race on the new day
  const handleDayChange = useCallback(
    (dayDate: string) => {
      setSelectedDay(dayDate);
      const dayInfo = days.find((d) => d.date === dayDate);
      if (!dayInfo || !selectedClassId) return;
      const group = classGroups.find((g) => g.classId === selectedClassId);
      if (!group) return;
      const newRaceId = pickDayRaceId(group, dayInfo);
      if (newRaceId) {
        setSelectedRaceId(newRaceId);
        navigate(`/events/${eventId}/race/${newRaceId}`);
      }
    },
    [days, selectedClassId, classGroups, eventId, navigate, pickDayRaceId]
  );

  // Handle race/round change
  const handleRaceChange = useCallback(
    (raceId: string) => {
      setSelectedRaceId(raceId);
      setExpandedRows(new Set());
      navigate(`/events/${eventId}/race/${raceId}`);
    },
    [eventId, navigate]
  );

  // Handle category change
  const handleCategoryChange = useCallback((catId: string | null) => {
    setSelectedCatId(catId);
    setExpandedRows(new Set());
    // Clear text filter on category switch so it matches the visible input state (#149).
    setSearchQuery('');
  }, []);

  // Handle row expand/collapse
  const handleToggleExpand = useCallback(
    async (key: string) => {
      const newExpanded = new Set(expandedRows);

      if (newExpanded.has(key)) {
        newExpanded.delete(key);
        setExpandedRows(newExpanded);
      } else {
        newExpanded.add(key);
        setExpandedRows(newExpanded);

        if (!liveState.detailedCache[key] && selectedRaceId) {
          setDetailedLoading(prev => new Set([...prev, key]));

          try {
            const resultsData = await getEventResults(eventId, selectedRaceId, {
              detailed: true,
              catId: selectedCatId ?? undefined,
            });

            dispatchDetailedBulk(dispatch, selectedRaceId, resultsData.results);
          } catch (err) {
            console.error('[EventDetailPage] Failed to fetch detailed results:', err);
          } finally {
            setDetailedLoading(prev => {
              const newLoading = new Set(prev);
              newLoading.delete(key);
              return newLoading;
            });
          }
        }
      }
    },
    [expandedRows, liveState.detailedCache, selectedRaceId, eventId, selectedCatId, detailedLoading, dispatch]
  );

  // Build class name map
  const classNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const cls of liveState.classes) {
      map[cls.classId] = cls.name;
    }
    return map;
  }, [liveState.classes]);

  // Riders on course, labelled by their own race (never by the selected class)
  const onCourse = useMemo(
    () => toOnCourseView(liveState.oncourse, races, classNameMap),
    [liveState.oncourse, races, classNameMap]
  );

  // Search filter (uses deferred query for responsiveness)
  const filteredResults: ResultsResponse | null = useMemo(() => {
    if (!results) return null;
    let filtered = results.results;
    if (deferredSearchQuery.trim()) {
      const q = deferredSearchQuery.trim().toLowerCase();
      filtered = filtered.filter((r) =>
        r.name.toLowerCase().includes(q) ||
        (r.club && r.club.toLowerCase().includes(q)) ||
        (r.bib != null && String(r.bib).includes(q))
      );
    }
    if (favorites.showOnlyFavorites && selectedRaceId) {
      filtered = filtered.filter((r) =>
        r.bib != null && favorites.isMatchingFavorite(r.bib, selectedRaceId)
      );
    }
    return { ...results, results: filtered };
  }, [results, deferredSearchQuery, favorites.showOnlyFavorites, favorites.isMatchingFavorite, selectedRaceId]);

  const filteredStartlist = useMemo(() => {
    if (!startlist) return null;
    let filtered = startlist;
    if (deferredSearchQuery.trim()) {
      const q = deferredSearchQuery.trim().toLowerCase();
      filtered = filtered.filter((s) =>
        s.name.toLowerCase().includes(q) ||
        (s.club && s.club.toLowerCase().includes(q)) ||
        (s.bib != null && String(s.bib).includes(q))
      );
    }
    if (favorites.showOnlyFavorites && selectedRaceId) {
      filtered = filtered.filter((s) =>
        s.bib != null && favorites.isMatchingFavorite(s.bib, selectedRaceId)
      );
    }
    return filtered;
  }, [startlist, deferredSearchQuery, favorites.showOnlyFavorites, favorites.isMatchingFavorite, selectedRaceId]);

  // Filter categories to only those present in this race — use startlist (always unfiltered)
  // so the dropdown stays stable even when a category filter is active.
  const availableCategories = useMemo(() => {
    const source = startlist ?? results?.results ?? [];
    if (source.length === 0) return categories;
    const present = new Set(source.map((e) => e.catId).filter(Boolean));
    return categories.filter((c) => present.has(c.catId));
  }, [categories, startlist, results]);

  // Progress of the selected race for the programme; only without a category, whose
  // results and starters cover part of the race.
  const programProgress = useMemo(() => {
    if (!results || selectedCatId || !selectedRaceId || results.results.length === 0) return undefined;
    const raceType = races.find((r) => r.raceId === selectedRaceId)?.raceType ?? results.race.raceType;
    const { done, total } = resultsProgressCounts({
      raceType,
      results: results.results,
      starters: startlist?.length ?? 0,
    });
    return { raceId: selectedRaceId, done, total };
  }, [results, selectedCatId, selectedRaceId, races, startlist]);

  // Selected race (class, best-run) for the views below
  const selectedRace = races.find((r) => r.raceId === selectedRaceId);
  const selectedRaceClassId = selectedRace?.classId ?? null;
  const isBR = selectedRace ? isBestRunRace(selectedRace.raceType) : false;

  // View types of the components (legacy/toView)
  const resultsView = useMemo(
    () =>
      filteredResults
        ? toResultsView(filteredResults, {
            isBestRun: isBR,
            selectedCatId,
            classId: selectedRaceClassId,
            isFavorite: favorites.isFavorite,
            detailedCache: liveState.detailedCache,
          })
        : null,
    [filteredResults, isBR, selectedCatId, selectedRaceClassId, favorites.isFavorite, liveState.detailedCache]
  );
  const startlistView = useMemo(
    () =>
      toStartlistView(filteredStartlist ?? [], { classId: selectedRaceClassId, isFavorite: favorites.isFavorite }),
    [filteredStartlist, selectedRaceClassId, favorites.isFavorite]
  );
  const categoryOptions = useMemo(() => toCategoryOptions(availableCategories), [availableCategories]);
  const scheduleDays = useMemo(
    () =>
      toScheduleView(races, { eventId, classNameMap, currentRaceId: selectedRaceId, progress: programProgress }),
    [races, eventId, classNameMap, selectedRaceId, programProgress]
  );
  const headerView = useMemo(() => (eventDetail ? toEventHeaderView(eventDetail) : null), [eventDetail]);

  // Classes racing on the selected day
  const filteredClassGroups = useMemo(
    () => classGroupsForDay(classGroups, days, selectedDay),
    [classGroups, selectedDay, days]
  );

  // Safety net: when filteredClassGroups changes (day switch), ensure selected class/race
  // is valid. handleDayChange covers the common case but doesn't handle the edge case
  // where the selected class doesn't exist on the new day.
  useEffect(() => {
    if (filteredClassGroups.length === 0) return;

    const dayInfo = selectedDay ? days.find((d) => d.date === selectedDay) : null;
    const currentVisible = filteredClassGroups.some((g) => g.classId === selectedClassId);

    if (!currentVisible) {
      // Class not on this day — select first class on this day
      const firstGroup = filteredClassGroups[0];
      setSelectedClassId(firstGroup.classId);
      const newRaceId = dayInfo
        ? pickDayRaceId(firstGroup, dayInfo)
        : firstGroup.displayRaces[0]?.raceId ?? null;
      setSelectedRaceId(newRaceId);
    } else if (dayInfo && selectedRaceId && !dayInfo.raceIds.has(selectedRaceId)) {
      // Class is visible but selected race is from another day — find race for this day
      const group = filteredClassGroups.find((g) => g.classId === selectedClassId);
      if (group) {
        const newRaceId = pickDayRaceId(group, dayInfo);
        if (newRaceId) setSelectedRaceId(newRaceId);
      }
    }
  }, [filteredClassGroups, selectedDay, selectedClassId, selectedRaceId, days, pickDayRaceId]);

  // Clear search when switching data view; the on-course view opens the panel
  const handleDataViewChange = useCallback((view: DataView) => {
    setDataView(view);
    setSearchQuery('');
    if (view === 'oncourse') setOncoursePanelOpen(true);
  }, []);

  // 404 / error
  if (eventState === 'error') {
    return (
      <AppShell>
        <section>
          <Card>
            <EmptyState
              title={eventError ?? 'Chyba'}
              description={
                eventError === 'Závod nenalezen'
                  ? 'Požadovaný závod nebyl nalezen.'
                  : (eventError ?? 'Neznámá chyba')
              }
              action={<Button onClick={() => navigate('/')}>Zpět na přehled závodů</Button>}
            />
          </Card>
        </section>
      </AppShell>
    );
  }

  if (eventState === 'loading' || eventState === 'idle') {
    return (
      <AppShell>
        <section>
          <SkeletonCard />
        </section>
      </AppShell>
    );
  }

  // Find races for selected class
  const selectedGroup = filteredClassGroups.find((g) => g.classId === selectedClassId);
  const displayRaces = selectedGroup?.displayRaces ?? [];
  const hasMergedBR = selectedGroup
    ? selectedGroup.races.length !== selectedGroup.displayRaces.length
    : false;

  const nav = navVisibility(dataView, {
    days: days.length,
    classes: filteredClassGroups.length,
    rounds: displayRaces.length,
  });
  const startedCount = startedOnCourse(liveState.oncourse).length;
  // Without live data the on-course riders stay and the panel says since when (as the header does).
  const onCourseStale = Boolean(shouldConnect) && liveConnection(connectionState, hasConnected).stale;
  // Results of a start-list event are start entries: the results view shows its empty state.
  const showResults = resultsShown(results?.results.length ?? 0, eventDetail?.status);
  // With a category selected the panel stays even without rows, so the filter can be cleared in place.
  const showResultList =
    showResults || (Boolean(selectedCatId) && Boolean(results) && eventDetail?.status !== 'startlist');
  // Boats on the start list (of the selected category): the "z M" of the status line.
  const starters = startlist ? startlist.filter((s) => !selectedCatId || s.catId === selectedCatId).length : 0;
  const perRaceView = isPerRaceView(dataView);

  return (
    <AppShell
      stickyHeader={
        headerView && (
          <EventHeader
            event={headerView}
            live={Boolean(shouldConnect)}
            connectionState={connectionState}
            hasConnected={hasConnected}
            receivedAt={receivedAt}
            condensed={headerCondensed}
            headerRef={headerRef}
          />
        )
      }
      banner={
        <EventNav
          days={nav.days ? dayItems(days) : []}
          selectedDay={selectedDay}
          onDayChange={handleDayChange}
          classes={nav.classes ? classTabItems(filteredClassGroups, classNameMap) : []}
          selectedClassId={selectedClassId}
          onClassChange={handleClassChange}
          classesStandalone={isClassTabsStandalone(filteredClassGroups, classNameMap)}
          rounds={nav.rounds ? roundItems(displayRaces, hasMergedBR) : []}
          selectedRaceId={selectedRaceId}
          onRoundChange={handleRaceChange}
          view={dataView}
          onViewChange={handleDataViewChange}
        />
      }
      bottomBar={<ViewBottomBar view={dataView} onViewChange={handleDataViewChange} />}
    >
      <section className={styles.pageWrapper}>
        <OnCoursePanel
          riders={onCourse.riders}
          phaseLabel={onCourse.phaseLabel}
          isOpen={oncoursePanelOpen}
          onToggle={() => setOncoursePanelOpen((open) => !open)}
          receivedAt={liveState.oncourseReceivedAt}
          stale={onCourseStale}
        />

        {dataView === 'oncourse' && startedCount === 0 && (
          <Card>
            <EmptyState
              title="Na trati nikdo není"
              description="Jakmile závodník vyjede, objeví se tady."
            />
          </Card>
        )}

        {perRaceView && resultsState === 'loading' && <SkeletonCard />}

        {perRaceView && resultsState === 'error' && (
          <Card>
            <EmptyState
              title="Chyba načítání"
              description="Nepodařilo se načíst výsledky ani startovní listinu."
            />
          </Card>
        )}

        {resultsState === 'success' && dataView === 'results' && showResultList && filteredResults && resultsView && (
          <ResultList
            view={resultsView}
            selectedCatId={selectedCatId}
            expandedRows={expandedRows}
            onToggleExpand={handleToggleExpand}
            detailedLoading={detailedLoading}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            onSearchChange={setSearchQuery}
            searchResetKey={`${selectedClassId ?? ''}|${selectedCatId ?? ''}`}
            categories={categoryOptions}
            onCategoryChange={handleCategoryChange}
            onToggleFavorite={favorites.toggleFavorite}
            raceClassId={selectedRaceClassId}
            showOnlyFavorites={favorites.showOnlyFavorites}
            onShowOnlyFavoritesChange={favorites.setShowOnlyFavorites}
            favoritesCount={favorites.favoritesCount}
            state={raceState(selectedRace?.raceStatus ?? filteredResults.race.raceStatus)}
            progress={resultsProgress({
              raceType: selectedRace?.raceType ?? filteredResults.race.raceType,
              results: results?.results ?? [],
              starters: starters,
            })}
            receivedAt={shouldConnect ? receivedAt : undefined}
          />
        )}

        {resultsState === 'success' && dataView === 'results' && !showResultList && selectedCatId && eventDetail?.status !== 'startlist' && (
          <Card>
            <EmptyState
              title="V této kategorii nejsou žádní závodníci v tomto závodě"
              description="Zkuste vybrat jinou kategorii nebo zrušte filtr."
            />
          </Card>
        )}

        {resultsState === 'success' && dataView === 'results' && !showResultList && (!selectedCatId || eventDetail?.status === 'startlist') && (
          <Card>
            <EmptyState
              title="Zatím žádné výsledky"
              description="Výsledky se zobrazí po zahájení závodu."
            />
          </Card>
        )}

        {resultsState === 'success' && dataView === 'startlist' && startlist && startlist.length > 0 && (
          <StartlistPanel
            view={startlistView}
            total={startlist.length}
            filtered={Boolean(deferredSearchQuery.trim()) || favorites.showOnlyFavorites}
            onSearchChange={setSearchQuery}
            searchResetKey={`startlist|${selectedClassId ?? ''}|${selectedCatId ?? ''}`}
            onToggleFavorite={favorites.toggleFavorite}
            raceClassId={selectedRaceClassId}
            showOnlyFavorites={favorites.showOnlyFavorites}
            onShowOnlyFavoritesChange={favorites.setShowOnlyFavorites}
            favoritesCount={favorites.favoritesCount}
          />
        )}

        {resultsState === 'success' && dataView === 'startlist' && (!startlist || startlist.length === 0) && (
          <Card>
            <EmptyState
              title="Startovní listina není k dispozici"
              description="Startovní listina pro tento závod zatím nebyla zveřejněna."
            />
          </Card>
        )}

        {dataView === 'schedule' && (
          <ScheduleView
            days={scheduleDays}
            onRaceClick={(raceId) => {
              const race = races.find((r) => r.raceId === raceId);
              if (race) {
                const classId = race.classId || selectedClassId;
                if (classId && classId !== selectedClassId) {
                  setSelectedClassId(classId);
                }
                setSelectedRaceId(raceId);
                setDataView('results');
                navigate(`/events/${eventId}/race/${raceId}`);
              }
            }}
          />
        )}

        {races.length === 0 && resultsState !== 'loading' && (
          <Card>
            <EmptyState
              title="Žádné závody"
              description="Pro tuto akci nebyly naplánovány žádné závody."
            />
          </Card>
        )}
      </section>
    </AppShell>
  );
}
