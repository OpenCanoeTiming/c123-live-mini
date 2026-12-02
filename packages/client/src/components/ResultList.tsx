import { useCallback, useMemo, type ReactNode } from 'react';
import {
  DataAge,
  EmptyState,
  FavoritesToggle,
  ResultsPanel,
  ResultsTable,
  RunDetail,
  SearchInput,
  Switch,
  type ResultRow,
  type ResultRowId,
  type StatusBadgeState,
} from '@czechcanoe/rvp-design-system';
import type { ResultsResponse, CategoryInfo, ResultEntry } from '../services/api';
import type { RunDetailData } from '../hooks/useEventLiveState';
import { toResultRows, toRunDetail } from '../utils/mapToResultsTable';
import { CategoryFilter } from './CategoryFilter';

/** "Detailní" off: rows expand one by one; on: every row is expanded. */
export type ViewMode = 'simple' | 'detailed';

const NO_ROWS = <EmptyState size="sm" title="Žádné výsledky" description="Zkuste upravit hledání nebo filtry." />;
const NO_ROWS_IN_CATEGORY = (
  <EmptyState
    size="sm"
    title="V této kategorii nejsou žádní závodníci v tomto závodě"
    description="Zkuste vybrat jinou kategorii nebo zrušte filtr."
  />
);

interface ResultListProps {
  data: ResultsResponse;
  isBestRun?: boolean;
  selectedCatId?: string | null;
  expandedRows?: Set<string>;
  onToggleExpand?: (key: string) => void;
  detailedCache?: Record<string, RunDetailData>;
  detailedLoading?: Set<string>;
  viewMode?: ViewMode;
  onViewModeChange?: (mode: ViewMode) => void;
  // Search (uncontrolled — no value prop, just onChange callback)
  onSearchChange?: (q: string) => void;
  /** Forces SearchInput to remount, resetting its uncontrolled internal value. Change this
   *  when the filter context changes (e.g. class/category switch) so a stale query can't
   *  stay in the DOM input while the parent state has moved on. See #149. */
  searchResetKey?: string;
  // Category
  categories?: CategoryInfo[];
  onCategoryChange?: (catId: string | null) => void;
  // Favorites
  isFavorite?: (bib: number, classId: string) => boolean;
  onToggleFavorite?: (bib: number, classId: string) => void;
  raceClassId?: string | null;
  showOnlyFavorites?: boolean;
  onShowOnlyFavoritesChange?: (showOnly: boolean) => void;
  favoritesCount?: number;
  // Status line (MIGRATION note d)
  /** State of the shown results (`raceState`). */
  state?: StatusBadgeState;
  /** Progress note, e.g. „po 2. jízdě · 8 z 24 v cíli“ (`resultsProgress`). */
  progress?: string;
  /** Data age in the status line; `undefined` = the page does not follow the event live. */
  receivedAt?: number | null;
}

const EMPTY_SET = new Set<string>();
const EMPTY_CACHE: Record<string, RunDetailData> = {};

/**
 * Results of a race: DS ResultsPanel (toolbar · status line) around a
 * ResultsTable whose expanded rows show a RunDetail. Presentational: rows and
 * details come from the mapping seam (utils/mapToResultsTable), all state from
 * the page.
 */
export function ResultList({
  data,
  isBestRun = false,
  selectedCatId = null,
  expandedRows = EMPTY_SET,
  onToggleExpand,
  detailedCache = EMPTY_CACHE,
  detailedLoading = EMPTY_SET,
  viewMode = 'simple',
  onViewModeChange,
  onSearchChange,
  searchResetKey,
  categories = [],
  onCategoryChange,
  isFavorite,
  onToggleFavorite,
  raceClassId = null,
  showOnlyFavorites = false,
  onShowOnlyFavoritesChange,
  favoritesCount = 0,
  state,
  progress,
  receivedAt,
}: ResultListProps) {
  const { results, race } = data;

  const mapped = useMemo(
    () =>
      toResultRows(results, {
        raceId: race.raceId,
        isBestRun,
        selectedCatId,
        classId: raceClassId,
        isFavorite,
      }),
    [results, race.raceId, isBestRun, selectedCatId, raceClassId, isFavorite]
  );
  const rows = useMemo(() => mapped.map((m) => m.row), [mapped]);
  const sourceById = useMemo(() => {
    const map = new Map<ResultRowId, ResultEntry>();
    for (const m of mapped) map.set(m.row.id, m.source);
    return map;
  }, [mapped]);

  const expandedId = useMemo(
    () => (viewMode === 'detailed' ? rows.map((r) => r.id) : [...expandedRows]),
    [viewMode, rows, expandedRows]
  );

  const handleFavoriteChange = useCallback(
    (row: ResultRow) => {
      const bib = sourceById.get(row.id)?.bib;
      // A row without a bib cannot be a favourite. Interim until the DS ResultsTable can leave
      // the star out of a single row (see #270): its star column is all-or-nothing, so such a
      // row shows a star that does nothing.
      if (bib != null && raceClassId) onToggleFavorite?.(bib, raceClassId);
    },
    [sourceById, raceClassId, onToggleFavorite]
  );

  const renderDetail = useCallback(
    (row: ResultRow) => {
      const source = sourceById.get(row.id);
      if (!source) return null;
      const key = String(row.id);
      return (
        <RunDetail
          {...toRunDetail(source, detailedCache[key] ?? null, isBestRun)}
          loading={detailedLoading.has(key)}
        />
      );
    },
    [sourceById, detailedCache, detailedLoading, isBestRun]
  );

  const showCategories = Boolean(onCategoryChange) && categories.length > 0;
  const showFavorites = Boolean(onShowOnlyFavoritesChange) && (favoritesCount > 0 || showOnlyFavorites);
  const hasToolbar = Boolean(onViewModeChange || onSearchChange || showCategories || showFavorites);

  if (rows.length === 0 && !hasToolbar) {
    return (
      <EmptyState
        variant="card"
        title="Zatím žádné výsledky"
        description="Výsledky se zobrazí po zahájení závodu."
      />
    );
  }

  const status =
    progress || receivedAt !== undefined ? (
      <>
        {receivedAt !== undefined && <DataAge receivedAt={receivedAt} />}
        {receivedAt !== undefined && progress && ' · '}
        {progress}
      </>
    ) : undefined;

  return (
    <ResultsPanel
      state={state}
      status={status}
      search={
        onSearchChange && (
          <SearchInput
            key={searchResetKey}
            size="sm"
            fullWidth
            aria-label="Hledat závodníka"
            placeholder="Hledat závodníka..."
            onChange={onSearchChange}
            debounceMs={200}
          />
        )
      }
      filters={
        showCategories && onCategoryChange ? (
          <CategoryFilter
            categories={categories}
            selectedCatId={selectedCatId}
            onCategoryChange={onCategoryChange}
          />
        ) : undefined
      }
      favorites={
        showFavorites ? (
          <FavoritesToggle
            pressed={showOnlyFavorites}
            count={favoritesCount}
            label="Jen oblíbení"
            onPressedChange={onShowOnlyFavoritesChange}
          />
        ) : undefined
      }
      detail={
        onViewModeChange && (
          <Switch
            size="sm"
            label="Detailní"
            labelPosition="left"
            checked={viewMode === 'detailed'}
            onChange={(e) => onViewModeChange(e.target.checked ? 'detailed' : 'simple')}
          />
        )
      }
    >
      <ResultsTable
        rows={rows}
        columns={isBestRun ? 'pair' : 'single'}
        caption="Výsledky"
        expandedId={expandedId}
        onToggle={onToggleExpand ? (id) => onToggleExpand(String(id)) : undefined}
        renderDetail={renderDetail}
        onFavoriteChange={onToggleFavorite && raceClassId ? handleFavoriteChange : undefined}
        emptyState={selectedCatId ? NO_ROWS_IN_CATEGORY : NO_ROWS}
      />
    </ResultsPanel>
  );
}
